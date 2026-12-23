import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyOnce, parseEnv, planTable, insertSql, fetchAllRows } from "./copy-prod-to-local.mjs";

test("parseEnv reads KEY=VALUE lines, strips quotes, skips comments and blanks", () => {
  const env = parseEnv("# c\nA=1\n\nB=\"two words\"\nC='x=y'\n  D = 4 \n");
  assert.deepEqual(env, { A: "1", B: "two words", C: "x=y", D: "4" });
});

const local = [
  { column: "id", generated: false },
  { column: "title", generated: false },
  { column: "search", generated: true },
  { column: "local_only", generated: false },
];

test("planTable copies the columns both sides have, never a generated one", () => {
  const plan = planTable(local, ["id", "title", "search", "prod_only"]);
  assert.deepEqual(plan.columns, ["id", "title"]);
});

// A column production has and the local schema lacks would be dropped in
// silence by json_populate_recordset, so it is reported instead.
test("planTable reports the columns only production has, and only the local schema has", () => {
  const plan = planTable(local, ["id", "title", "search", "prod_only"]);
  assert.deepEqual(plan.prodOnly, ["prod_only"]);
  assert.deepEqual(plan.localOnly, ["local_only"]);
});

test("insertSql quotes identifiers and wraps the rows in a dollar tag the data does not contain", () => {
  const rows = [{ id: 1, title: "has $copy$ inside" }];
  const sql = insertSql("events", ["id", "title"], rows);
  assert.match(sql, /^insert into public\."events" \("id", "title"\) overriding system value/);
  assert.match(
    sql,
    /from json_populate_recordset\(null::public\."events", (\$\w+\$)[\s\S]*\1::json\);$/,
  );
  const tag = /json_populate_recordset\(null::public\."events", (\$\w+\$)/.exec(sql)[1];
  assert.ok(!JSON.stringify(rows).includes(tag));
});

test("fetchAllRows pages by Range until a short page, and counts the bytes read", async () => {
  const data = Array.from({ length: 5 }, (_, i) => ({ id: i }));
  const ranges = [];
  const fakeFetch = async (_url, init) => {
    const [from, to] = init.headers.Range.split("-").map(Number);
    ranges.push(init.headers.Range);
    const body = JSON.stringify(data.slice(from, to + 1));
    return new Response(body, { status: 200 });
  };
  const { rows, bytes } = await fetchAllRows({
    url: "https://prod.example/rest/v1/events?select=*",
    key: "k",
    pageSize: 2,
    fetchImpl: fakeFetch,
  });
  assert.deepEqual(rows, data);
  assert.deepEqual(ranges, ["0-1", "2-3", "4-5"]);
  assert.equal(
    bytes,
    JSON.stringify(data.slice(0, 2)).length * 2 + JSON.stringify(data.slice(4)).length,
  );
});

test("fetchAllRows fails loudly on a non-2xx page", async () => {
  const fakeFetch = async () => new Response('{"message":"nope"}', { status: 401 });
  await assert.rejects(
    fetchAllRows({ url: "https://p/rest/v1/events?select=*", key: "k", fetchImpl: fakeFetch }),
    /401/,
  );
});

/** One local table, a counted fake production, and psql calls that go nowhere. */
function fakeCopy({ failImport = false, failRead = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "copy-once-"));
  const envFile = join(dir, ".env");
  writeFileSync(
    envFile,
    "NEXT_PUBLIC_SUPABASE_URL=https://abcdefgh.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=k\n",
  );
  const fake = {
    reads: 0,
    imports: 0,
    failImport,
    failRead,
    marker: join(dir, "copied-from-prod.json"),
  };
  fake.run = (options = {}) =>
    copyOnce({
      dir,
      envFile,
      log: () => {},
      fetchImpl: async () => {
        fake.reads++;
        return new Response(fake.failRead ? "down" : '[{"id":1}]', {
          status: fake.failRead ? 500 : 200,
        });
      },
      psql: (sql) => {
        if (sql.includes("information_schema.columns c")) return "events\tid\tf\n";
        if (sql.includes("PRIMARY KEY")) return "events\tid\n";
        fake.imports++;
        if (fake.failImport) throw new Error("psql failed: disk full");
        return "";
      },
      ...options,
    });
  return fake;
}

test("a second copy reads nothing from production, unless it is forced", async () => {
  const fake = fakeCopy();
  await fake.run();
  assert.deepEqual([fake.reads, fake.imports], [1, 1]);
  await fake.run();
  assert.deepEqual([fake.reads, fake.imports], [1, 1]);
  await fake.run({ force: true });
  assert.deepEqual([fake.reads, fake.imports], [2, 2]);
});

test("a failed import does not cause a second read of production", async () => {
  const fake = fakeCopy({ failImport: true });
  await assert.rejects(fake.run(), /disk full/);
  assert.ok(existsSync(fake.marker));
  await fake.run();
  assert.equal(fake.reads, 1);
});

test("a failed read leaves no marker", async () => {
  const fake = fakeCopy({ failRead: true });
  await assert.rejects(fake.run(), /500/);
  assert.equal(existsSync(fake.marker), false);
  assert.equal(fake.imports, 0);
});
