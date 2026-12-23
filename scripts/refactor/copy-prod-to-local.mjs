// Copies production's public tables into the refactor's local Supabase, ONCE.
//
// The owner's rule for the #69 refactor is to send production as few
// requests as possible. E2E and the dev server read live data, and on
// 2026-12-22 that came to 3.71 GB in a day against the Free plan's 5 GB a
// month. So production is read one time, here, and every refactor worktree
// reads the local copy (scripts/refactor/local-supabase.sh).
//
//   node scripts/refactor/copy-prod-to-local.mjs --env-file <repo>/.env [--force]
//
// - Production URL and service-role key come from the env file, and are
//   never printed. The local database is the one local-supabase.sh runs.
// - Every public table except PostGIS's spatial_ref_sys and the *_backup_*
//   tables. Rows are read through PostgREST by primary key in pages of 1000
//   (gzip) and written with psql in ONE transaction, with triggers and
//   foreign keys off (session_replication_role = replica), after a TRUNCATE
//   of every table copied.
// - Writes copied-from-prod.json next to the local project once every read is
//   done, before the import, and refuses to run again without --force. So the
//   copy stays a one-time read, also when the import fails.
// - Prints any column production has and the local schema lacks. That data
//   would otherwise be dropped in silence.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** KEY=VALUE lines; # comments and blank lines skipped; one level of quotes removed. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

/**
 * Columns to copy: present on both sides and not generated. The lists of
 * one-sided columns are for the report.
 */
export function planTable(localColumns, prodKeys) {
  const prod = new Set(prodKeys);
  const localNames = new Set(localColumns.map((c) => c.column));
  return {
    columns: localColumns.filter((c) => !c.generated && prod.has(c.column)).map((c) => c.column),
    prodOnly: prodKeys.filter((k) => !localNames.has(k)),
    localOnly: localColumns.map((c) => c.column).filter((c) => !prod.has(c)),
  };
}

const ident = (s) => `"${s.replace(/"/g, '""')}"`;

/** One INSERT for a page of rows, the JSON inside a dollar tag the data does not contain. */
export function insertSql(table, columns, rows) {
  const json = JSON.stringify(rows);
  let tag = "$copy$";
  for (let i = 0; json.includes(tag); i++) tag = `$copy${i}$`;
  const cols = columns.map(ident).join(", ");
  return (
    `insert into public.${ident(table)} (${cols}) overriding system value ` +
    `select ${cols} from json_populate_recordset(null::public.${ident(table)}, ${tag}${json}${tag}::json);`
  );
}

/** Every row of one PostgREST read, paged by Range; bytes = decoded body size. */
export async function fetchAllRows({ url, key, pageSize = 1000, fetchImpl = fetch }) {
  const rows = [];
  let bytes = 0;
  for (let from = 0; ; from += pageSize) {
    const res = await fetchImpl(url, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Range-Unit": "items",
        Range: `${from}-${from + pageSize - 1}`,
      },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}: ${text.slice(0, 200)}`);
    bytes += text.length;
    const page = JSON.parse(text);
    rows.push(...page);
    if (page.length < pageSize) return { rows, bytes };
  }
}

function runPsql(dbUrl, sql) {
  const r = spawnSync(
    "psql",
    [dbUrl, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t", "-F", "\t"],
    {
      input: sql,
      encoding: "utf8",
      maxBuffer: 1 << 30,
    },
  );
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr.slice(0, 2000)}`);
  return r.stdout;
}

/** Reads production into the local database, unless the marker in `dir` says it was read before. */
export async function copyOnce({
  dir,
  envFile,
  force = false,
  psql,
  fetchImpl = fetch,
  log = console.log,
}) {
  const marker = join(dir, "copied-from-prod.json");
  if (existsSync(marker) && !force) {
    log(`Production was already read (${marker}):\n${readFileSync(marker, "utf8")}`);
    log("Not reading it again. Pass --force to copy anew.");
    return;
  }
  const env = parseEnv(readFileSync(envFile, "utf8"));
  const prodUrl = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(prodUrl) || !key) {
    throw new Error(
      `${envFile} must hold the production NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY`,
    );
  }
  const colRows = psql(
    `select c.table_name, c.column_name, c.is_generated <> 'NEVER'
       from information_schema.columns c join information_schema.tables t
         on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      order by c.table_name, c.ordinal_position;`,
  );
  const pkRows = psql(
    `select tc.table_name, kcu.column_name
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
      where tc.table_schema = 'public' and tc.constraint_type = 'PRIMARY KEY'
      order by tc.table_name, kcu.ordinal_position;`,
  );
  const columns = new Map();
  for (const line of colRows.trim().split("\n").filter(Boolean)) {
    const [t, c, g] = line.split("\t");
    if (!columns.has(t)) columns.set(t, []);
    columns.get(t).push({ column: c, generated: g === "t" });
  }
  const pks = new Map();
  for (const line of pkRows.trim().split("\n").filter(Boolean)) {
    const [t, c] = line.split("\t");
    if (!pks.has(t)) pks.set(t, []);
    pks.get(t).push(c);
  }
  const tables = [...columns.keys()].filter((t) => t !== "spatial_ref_sys" && !/_backup_/.test(t));

  let totalBytes = 0;
  const report = {};
  const statements = [];
  for (const t of tables) {
    const order = (
      pks.get(t) ??
      columns
        .get(t)
        .map((c) => c.column)
        .slice(0, 1)
    )
      .map((c) => `${c}.asc`)
      .join(",");
    const { rows, bytes } = await fetchAllRows({
      url: `${prodUrl}/rest/v1/${t}?select=*&order=${order}`,
      key,
      fetchImpl,
    });
    totalBytes += bytes;
    const plan = planTable(
      columns.get(t),
      rows.length ? Object.keys(rows[0]) : columns.get(t).map((c) => c.column),
    );
    report[t] = { rows: rows.length, bytes, prodOnly: plan.prodOnly, localOnly: plan.localOnly };
    log(
      `${t}: ${rows.length} rows, ${(bytes / 1e6).toFixed(2)} MB` +
        (plan.prodOnly.length
          ? `  ⚠ production-only columns NOT copied: ${plan.prodOnly.join(", ")}`
          : ""),
    );
    for (let i = 0; i < rows.length; i += 1000) {
      statements.push(insertSql(t, plan.columns, rows.slice(i, i + 1000)));
    }
  }

  const summary = {
    copiedAt: new Date().toISOString(),
    from: new URL(prodUrl).host,
    totalBytes,
    tables: report,
  };
  writeFileSync(marker, JSON.stringify(summary, null, 2));

  psql(
    [
      "begin;",
      "set local session_replication_role = replica;",
      `truncate table ${tables.map((t) => `public.${ident(t)}`).join(", ")} restart identity cascade;`,
      ...statements,
      // Sequences past the copied ids, so a local insert gets a fresh one.
      `do $seq$ declare r record; begin
         for r in select table_name, column_name from information_schema.columns
                   where table_schema = 'public' and (column_default like 'nextval%' or is_identity = 'YES') loop
           execute format('select setval(pg_get_serial_sequence(%L, %L), coalesce((select max(%I) from public.%I), 0) + 1, false)',
                          'public.' || r.table_name, r.column_name, r.column_name, r.table_name);
         end loop; end $seq$;`,
      "commit;",
    ].join("\n"),
  );

  log(
    `Copied ${tables.length} tables, ${(totalBytes / 1e6).toFixed(1)} MB read from production. Marker: ${marker}`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  const envFile = args[args.indexOf("--env-file") + 1];
  if (!args.includes("--env-file") || !envFile) {
    console.error("usage: copy-prod-to-local.mjs --env-file <repo>/.env [--force]");
    process.exit(2);
  }
  const dbUrl =
    process.env.REFACTOR_SUPABASE_DB_URL ??
    "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
  await copyOnce({
    dir:
      process.env.REFACTOR_SUPABASE_DIR ??
      join(homedir(), ".local/share/sg-today/refactor-supabase"),
    envFile,
    force: args.includes("--force"),
    psql: (sql) => runPsql(dbUrl, sql),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
