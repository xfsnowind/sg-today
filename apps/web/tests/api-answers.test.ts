// @vitest-environment node
/**
 * What the /admin/api/* routes and the three mail routes answer: status, body
 * and headers, for callers and bodies of every kind, valid or not.
 *
 * The real handlers run with the real supabase-js. Only the network is a stub,
 * so a row also shows what the route sent on: nothing at all for a caller who
 * is not an admin. A route added under app/admin/api is picked up from disk.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as aiFix } from "@/app/admin/api/ai-fix/route";
import { POST as confirm } from "@/app/admin/api/confirm/route";
import { POST as ruleMutation } from "@/app/admin/api/rule-mutation/route";
import { GET as runs } from "@/app/admin/api/runs/route";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";
import { POST as trigger } from "@/app/admin/api/trigger/route";
import { POST as contact } from "@/app/api/contact/route";
import { POST as feedback } from "@/app/api/feedback/route";
import { POST as reportEvent } from "@/app/api/report-event/route";
import { __resetRateLimit } from "@/lib/rate-limit";

const NOW = "2026-12-24T04:00:00.000Z";
const SUPABASE = "https://test-project.supabase.co";
const SHORT: Array<[string, string]> = [
  [`${SUPABASE}/auth/v1/`, "gotrue/"],
  [`${SUPABASE}/rest/v1/`, "db/"],
  ["https://api.github.com/repos/xfsnowind/sg-today/actions/workflows/scraper.yml/", "github/"],
  ["https://api.deepseek.com/chat/completions", "deepseek"],
  ["https://api.resend.com/emails", "resend"],
];

// ── The network ──────────────────────────────────────────────────────────────

/** A status with a body (text as it is, anything else as JSON), or no connection. */
type Reply = [status: number, body: unknown] | "down";
/** By the start of `METHOD short-url`. The first match answers. */
type Replies = Record<string, Reply | ((body: string) => Reply)>;

/** Bearer tokens GoTrue knows. */
const USERS: Record<string, unknown> = {
  "admin-token": { id: "u1", aud: "authenticated", email: "Owner@Example.com" },
  "member-token": { id: "u2", aud: "authenticated", email: "someone@example.com" },
  "phone-token": { id: "u3", aud: "authenticated", phone: "6500000000" },
};
const DEFAULTS: Replies = {
  "GET db/": [200, []],
  "PATCH db/": [200, []],
  "POST db/": [201, null],
  "DELETE db/": [204, null],
  "PUT github/enable": [204, null],
  "POST github/dispatches": [204, null],
  "POST resend": [200, { id: "mail-1" }],
};

let replies: Replies;
let sent: string[];
let mails: Array<Record<string, unknown>>;

async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  let url = decodeURIComponent(req.url);
  for (const [long, short] of SHORT) url = url.replace(long, short);
  const call = `${req.method} ${url}`;
  const body = await req.text();

  if (call === "GET gotrue/user" && !replies[call]) {
    sent.push(call);
    const user = USERS[(req.headers.get("authorization") ?? "").replace(/^Bearer /, "")];
    return user
      ? Response.json(user)
      : Response.json({ code: 403, error_code: "bad_jwt", msg: "invalid JWT" }, { status: 403 });
  }
  if (call === "POST resend") mails.push(JSON.parse(body));
  // The mail has its snapshot, and the prompt is not a route's own contract.
  sent.push(body && !/^POST (resend|deepseek)$/.test(call) ? `${call} ${body}` : call);

  const all = { ...DEFAULTS, ...replies };
  const key = [...Object.keys(replies), ...Object.keys(DEFAULTS)].find((k) => call.startsWith(k));
  if (!key) throw new Error(`unexpected request ${call}`);
  const reply = all[key];
  const answer = typeof reply === "function" ? reply(body) : reply;
  if (answer === "down") throw new TypeError("fetch failed");
  const [status, data] = answer;
  return new Response(
    data === null ? null : typeof data === "string" ? data : JSON.stringify(data),
    { status, headers: { "content-type": "application/json" } },
  );
}

// ── The answer ───────────────────────────────────────────────────────────────

interface Answer {
  status: number;
  headers: Record<string, string>;
  body: string;
}
/**
 * Next answers a bare 500 both for a handler that throws and for one that
 * returns something other than a Response: its route module throws for the
 * second (next/dist/server/route-modules/app-route/module.js, E325).
 */
const CRASH = "a bare 500 from Next" as const;

type Handler = (request: Request) => Promise<Response>;

async function ask(handler: Handler, request: Request): Promise<Answer | typeof CRASH> {
  let res: unknown;
  try {
    res = await handler(request);
  } catch {
    return CRASH;
  }
  if (!(res instanceof Response)) return CRASH;
  return {
    status: res.status,
    headers: Object.fromEntries(res.headers),
    body: await res.text(),
  };
}

const says = (status: number, body: unknown): Answer => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const refuses = (status: number, error: string) => says(status, { error });

beforeEach(() => {
  replies = {};
  sent = [];
  mails = [];
  __resetRateLimit();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
  vi.stubGlobal("fetch", vi.fn(network));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-not-real");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-not-real");
  vi.stubEnv("ADMIN_EMAILS", "second@example.com, owner@example.com");
  vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-key-not-real");
  vi.stubEnv("GITHUB_TOKEN", "github-token-not-real");
  vi.stubEnv("RESEND_API_KEY", "resend-key-not-real");
  vi.stubEnv("ADMIN_EMAIL", "inbox@example.com");
  vi.stubEnv("RESEND_FROM", undefined);
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface Row {
  name: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, instead of `body`. */
  raw?: string;
  env?: Record<string, string | undefined>;
  replies?: Replies;
  answer: Answer | typeof CRASH;
  /** What the route sent on, after the admin check. Nothing when left out. */
  sent?: string[];
}

/** The bodies that are no JSON object at all, for a route that answers them all the same way. */
const NOT_OBJECTS: Array<[name: string, raw: string | undefined]> = [
  ["not JSON", "{not json"],
  ["an empty body", ""],
  ["no body", undefined],
];

function setUp(row: { env?: Row["env"]; replies?: Replies }) {
  for (const [name, value] of Object.entries(row.env ?? {})) vi.stubEnv(name, value);
  replies = row.replies ?? {};
}

const rawBody = (row: Row) => row.raw ?? ("body" in row ? JSON.stringify(row.body) : undefined);

// ── Who gets in ──────────────────────────────────────────────────────────────

const ADMIN_ROUTES: Array<{
  name: string;
  handler: Handler;
  method: "GET" | "POST";
  body?: unknown;
  /** The answer to `body` from an admin, while the database is empty. */
  admitted: Answer;
}> = [
  {
    name: "ai-fix",
    handler: aiFix,
    method: "POST",
    body: { run_id: "run-1" },
    admitted: refuses(404, "Run not found"),
  },
  {
    name: "confirm",
    handler: confirm,
    method: "POST",
    body: { eventId: "ev-1" },
    admitted: refuses(404, "event not updated: it is no longer in the database"),
  },
  {
    name: "rule-mutation",
    handler: ruleMutation,
    method: "POST",
    body: { table: "category_keywords", action: "delete", id: "kw-1" },
    admitted: says(200, { ok: true }),
  },
  {
    name: "runs",
    handler: runs,
    method: "GET",
    admitted: says(200, {
      runs: [],
      totalDays: 0,
      page: 0,
      pageSize: 7,
      pageCount: 1,
      from: null,
      to: null,
      scanTruncated: false,
    }),
  },
  {
    name: "session-audit",
    handler: sessionAudit,
    method: "POST",
    body: { run_ids: ["run-1"] },
    admitted: refuses(404, "Runs not found"),
  },
  {
    name: "trigger",
    handler: trigger,
    method: "POST",
    admitted: says(200, { success: true }),
  },
];

const GOTRUE = "GET gotrue/user";
const UNAUTHORIZED = refuses(401, "unauthorized");

interface Caller {
  who: string;
  authorization?: string;
  env?: Row["env"];
  replies?: Replies;
  answer: Answer | typeof CRASH | "admitted";
  sent: string[];
}

const CALLERS: Caller[] = [
  { who: "no authorization header", answer: UNAUTHORIZED, sent: [] },
  { who: "an empty header", authorization: "", answer: UNAUTHORIZED, sent: [] },
  { who: "a bearer without a token", authorization: "Bearer ", answer: UNAUTHORIZED, sent: [] },
  { who: "another scheme", authorization: "Basic b3duZXI6eA==", answer: UNAUTHORIZED, sent: [] },
  { who: "the bare token", authorization: "admin-token", answer: UNAUTHORIZED, sent: [] },
  {
    who: "a malformed token",
    authorization: "Bearer not.a.jwt",
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "an expired token",
    authorization: "Bearer admin-token",
    replies: {
      [GOTRUE]: [403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT: token is expired" }],
    },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "a good token while GoTrue is down",
    authorization: "Bearer admin-token",
    replies: { [GOTRUE]: "down" },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "a user without an email",
    authorization: "Bearer phone-token",
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "a user who is not on the list",
    authorization: "Bearer member-token",
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "a user whose address is only part of one on the list",
    authorization: "Bearer member-token",
    env: { ADMIN_EMAILS: "not-someone@example.com,someone@example.com.sg" },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "an admin while ADMIN_EMAILS is unset",
    authorization: "Bearer admin-token",
    env: { ADMIN_EMAILS: undefined },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "an admin while ADMIN_EMAILS is empty",
    authorization: "Bearer admin-token",
    env: { ADMIN_EMAILS: "" },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "an admin while ADMIN_EMAILS holds no address",
    authorization: "Bearer admin-token",
    env: { ADMIN_EMAILS: " , " },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "a user without an email while ADMIN_EMAILS is empty",
    authorization: "Bearer phone-token",
    env: { ADMIN_EMAILS: "" },
    answer: UNAUTHORIZED,
    sent: [GOTRUE],
  },
  {
    who: "no authorization header while the Supabase URL is unset",
    env: { NEXT_PUBLIC_SUPABASE_URL: undefined },
    answer: UNAUTHORIZED,
    sent: [],
  },
  {
    who: "an admin while the Supabase URL is unset",
    authorization: "Bearer admin-token",
    env: { NEXT_PUBLIC_SUPABASE_URL: undefined },
    answer: CRASH,
    sent: [],
  },
  {
    who: "an admin while the anon key is unset",
    authorization: "Bearer admin-token",
    env: { NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined },
    answer: CRASH,
    sent: [],
  },
  {
    who: "an admin",
    authorization: "Bearer admin-token",
    answer: "admitted",
    sent: [GOTRUE],
  },
  {
    who: "an admin whose client writes the scheme in lower case",
    authorization: "bearer  admin-token",
    answer: "admitted",
    sent: [GOTRUE],
  },
];

function adminRequest(name: string, method: string, authorization?: string, body?: string) {
  const headers = new Headers({ "content-type": "application/json" });
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new Request(`https://sgtoday.sg/admin/api/${name}`, { method, headers, body });
}

describe.each(ADMIN_ROUTES)("who gets into /admin/api/$name", (route) => {
  it.each(CALLERS)("$who", async (caller) => {
    setUp(caller);
    const body = route.body === undefined ? undefined : JSON.stringify(route.body);
    const answer = await ask(
      route.handler,
      adminRequest(route.name, route.method, caller.authorization, body),
    );

    expect(answer).toEqual(caller.answer === "admitted" ? route.admitted : caller.answer);
    if (caller.answer === "admitted") expect(sent[0]).toBe(GOTRUE);
    else expect(sent).toEqual(caller.sent);
  });
});

describe("every handler under app/admin/api is behind the admin check", () => {
  const dir = path.resolve(__dirname, "../app/admin/api");
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /(^|[\\/])route\.[cm]?[jt]sx?$/.test(file))
    .sort();

  it("the table above names every route on disk", () => {
    expect(files.map((file) => path.dirname(file))).toEqual(ADMIN_ROUTES.map((r) => r.name));
  });

  it.each(files)("%s", async (file) => {
    const route = (await import(path.join(dir, file))) as Record<string, Handler>;
    const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].filter(
      (method) => method in route,
    );
    expect(methods.length).toBeGreaterThan(0);

    for (const method of methods) {
      const call = (authorization?: string) =>
        ask(route[method], adminRequest(path.dirname(file), method, authorization));
      expect(await call(), method).toEqual(UNAUTHORIZED);
      expect(await call("Bearer member-token"), method).toEqual(UNAUTHORIZED);
      vi.stubEnv("ADMIN_EMAILS", "");
      expect(await call("Bearer admin-token"), method).toEqual(UNAUTHORIZED);
      vi.stubEnv("ADMIN_EMAILS", "owner@example.com");
    }
    expect(new Set(sent)).toEqual(new Set([GOTRUE]));
  });
});

// ── What an admin's body gets ────────────────────────────────────────────────

const RULE = {
  source: "sistic",
  pattern_name: "iso day",
  regex_pattern: "(\\d{4})",
  extract_function: "return { date: text.slice(0, 10) };",
  example_input: "2026-12-24",
};
const CONFIRMED = { review_status: "confirmed", reviewed_at: NOW };
const updatesEvent = (id: string, update: unknown) =>
  `PATCH db/events?id=eq.${id}&select=id ${JSON.stringify(update)}`;
const insertsRule = (rule: unknown) => `POST db/date_format_rules ${JSON.stringify(rule)}`;
const SAVED_RULE = {
  source: RULE.source,
  pattern_name: RULE.pattern_name,
  regex_pattern: RULE.regex_pattern,
  extract_logic: RULE.extract_function,
  example_input: RULE.example_input,
  priority: 5,
  is_active: true,
  auto_generated: false,
};
const EVENT_STAYS: Replies = { "PATCH db/events": [200, [{ id: "ev-1" }]] };
const readsEvent = (id: string) =>
  `GET db/events?select=start_time,end_time,schedule_pattern&id=eq.${id}`;
const readsSessions = (id: string) =>
  `GET db/event_occurrences?select=date,start_time,end_time&event_id=eq.${id}` +
  "&order=date.asc,id.asc&offset=0&limit=1000";
const writesSessions = (id: string, rows: unknown) =>
  `POST db/rpc/replace_event_occurrences ${JSON.stringify({ p_event_id: id, p_rows: rows })}`;
/** Two evenings, 8pm to 10pm. */
const EVENINGS = ["2026-12-26", "2026-12-27"].map((date) => ({
  date,
  start_time: "20:00:00",
  end_time: "22:00:00",
}));
const TWO_EVENINGS: Replies = {
  ...EVENT_STAYS,
  "GET db/events": [
    200,
    [
      {
        start_time: "2026-12-26T12:00:00+00:00",
        end_time: "2026-12-27T14:00:00+00:00",
        schedule_pattern: { repeatFrequency: "P1D", startTime: "20:00", endTime: "22:00" },
      },
    ],
  ],
  "GET db/event_occurrences": [200, EVENINGS],
  "POST db/rpc/replace_event_occurrences": [204, null],
};
const SECOND_EVENING = {
  eventId: "ev-1",
  startTime: "2026-12-27T20:00:00+08:00",
  endTime: "2026-12-27T22:00:00+08:00",
};

const CONFIRM: Row[] = [
  {
    name: "both times, as they are stored",
    body: {
      eventId: "ev-1",
      startTime: "2026-12-26T20:00:00+08:00",
      endTime: "2026-12-27T22:00:00+08:00",
      saveRule: false,
      rule: null,
    },
    replies: TWO_EVENINGS,
    answer: says(200, { ok: true }),
    sent: [
      readsEvent("ev-1"),
      readsSessions("ev-1"),
      updatesEvent("ev-1", {
        ...CONFIRMED,
        start_time: "2026-12-26T20:00:00+08:00",
        end_time: "2026-12-27T22:00:00+08:00",
      }),
    ],
  },
  {
    name: "a time for an event without sessions",
    body: { eventId: "ev-1", startTime: "2026-12-26T19:00:00+08:00", endTime: null },
    replies: { ...TWO_EVENINGS, "GET db/event_occurrences": [200, []] },
    answer: says(200, { ok: true }),
    sent: [
      readsEvent("ev-1"),
      readsSessions("ev-1"),
      updatesEvent("ev-1", {
        ...CONFIRMED,
        start_time: "2026-12-26T19:00:00+08:00",
        end_time: null,
        is_recurring: false,
        recurrence_pattern: null,
        schedule_pattern: { repeatFrequency: "P1D", startTime: "19:00", endTime: "22:00" },
      }),
    ],
  },
  {
    name: "another clock for an event with sessions",
    body: { eventId: "ev-1", startTime: "2026-12-26T19:30:00+08:00" },
    replies: TWO_EVENINGS,
    answer: says(200, { ok: true }),
    sent: [
      readsEvent("ev-1"),
      readsSessions("ev-1"),
      writesSessions(
        "ev-1",
        EVENINGS.map((session) => ({ ...session, start_time: "19:30" })),
      ),
      updatesEvent("ev-1", {
        ...CONFIRMED,
        start_time: "2026-12-26T19:30:00+08:00",
        recurrence_pattern: null,
        schedule_pattern: { repeatFrequency: "P1D", startTime: "19:30", endTime: "22:00" },
      }),
    ],
  },
  {
    name: "a time that costs a session",
    body: SECOND_EVENING,
    replies: TWO_EVENINGS,
    answer: says(409, {
      error: "event not updated: this time removes 1 of its 2 sessions, which cannot be undone",
      sessionsToRemove: 1,
      sessions: 2,
    }),
    sent: [readsEvent("ev-1"), readsSessions("ev-1")],
  },
  {
    name: "a time that costs a session, which was agreed to",
    body: { ...SECOND_EVENING, removeSessions: 1 },
    replies: TWO_EVENINGS,
    answer: says(200, { ok: true }),
    sent: [
      readsEvent("ev-1"),
      readsSessions("ev-1"),
      writesSessions("ev-1", EVENINGS.slice(1)),
      updatesEvent("ev-1", {
        ...CONFIRMED,
        start_time: "2026-12-27T20:00:00+08:00",
        end_time: "2026-12-27T22:00:00+08:00",
        recurrence_pattern: null,
        schedule_pattern: { repeatFrequency: "P1D", startTime: "20:00", endTime: "22:00" },
      }),
    ],
  },
  {
    name: "a time for an event that is gone",
    body: SECOND_EVENING,
    answer: refuses(404, "event not updated: it is no longer in the database"),
    sent: [readsEvent("ev-1")],
  },
  {
    name: "an end before the stored start",
    body: { eventId: "ev-1", startTime: null, endTime: "2025-12-27T22:00:00+08:00" },
    replies: TWO_EVENINGS,
    answer: refuses(
      400,
      "event not updated: its end (2025-12-27 22:00) is before its start (2026-12-26 20:00)",
    ),
    sent: [readsEvent("ev-1")],
  },
  {
    name: "no times: both stored times stay",
    body: { eventId: "ev-1", startTime: null, endTime: null },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  {
    name: "only the event id",
    body: { eventId: "ev-1" },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  {
    name: "a rule to save",
    body: { eventId: "ev-1", saveRule: true, rule: RULE },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED), insertsRule(SAVED_RULE)],
  },
  {
    name: "a rule without its example, source and name",
    body: {
      eventId: "ev-1",
      saveRule: true,
      rule: { regex_pattern: RULE.regex_pattern, extract_function: RULE.extract_function },
    },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [
      updatesEvent("ev-1", CONFIRMED),
      insertsRule({
        regex_pattern: RULE.regex_pattern,
        extract_logic: RULE.extract_function,
        example_input: null,
        priority: 5,
        is_active: true,
        auto_generated: false,
      }),
    ],
  },
  {
    name: "a rule that is not to be saved",
    body: { eventId: "ev-1", saveRule: false, rule: { ...RULE, extract_function: "fetch('x')" } },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  {
    name: "saveRule without a rule",
    body: { eventId: "ev-1", saveRule: true, rule: null },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  {
    name: "an id and a flag of other types, taken as they are",
    body: { eventId: 5, saveRule: "yes", rule: RULE },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("5", CONFIRMED), insertsRule(SAVED_RULE)],
  },
  {
    name: "an end that is no time",
    body: { eventId: "ev-1", startTime: "2026-12-26T20:00:00+08:00", endTime: { a: 1 } },
    answer: refuses(400, "startTime and endTime must be ISO times or null"),
  },
  {
    name: "extra fields, which are ignored",
    body: { eventId: "ev-1", title: "x", rule: undefined, review_status: "y" },
    replies: EVENT_STAYS,
    answer: says(200, { ok: true }),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  { name: "an empty object", body: {}, answer: refuses(400, "eventId required") },
  { name: "an empty event id", body: { eventId: "" }, answer: refuses(400, "eventId required") },
  { name: "an array", body: [], answer: refuses(400, "eventId required") },
  { name: "a string", body: "ev-1", answer: refuses(400, "eventId required") },
  { name: "null", body: null, answer: CRASH },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: CRASH })),
  {
    name: "an unsafe rule body",
    body: { eventId: "ev-1", saveRule: true, rule: { ...RULE, extract_function: "fetch('x')" } },
    answer: refuses(400, "unsafe rule body"),
  },
  {
    name: "a rule without a body",
    body: { eventId: "ev-1", saveRule: true, rule: { regex_pattern: "a" } },
    answer: refuses(400, "unsafe rule body"),
  },
  {
    name: "a rule that is a string",
    body: { eventId: "ev-1", saveRule: true, rule: "x" },
    answer: refuses(400, "unsafe rule body"),
  },
  {
    name: "a rule regex that backtracks",
    body: { eventId: "ev-1", saveRule: true, rule: { ...RULE, regex_pattern: "(a|a)*$" } },
    answer: refuses(400, "unsafe rule regex"),
  },
  {
    name: "a rule without a regex",
    body: { eventId: "ev-1", saveRule: true, rule: { extract_function: "return null;" } },
    answer: refuses(400, "unsafe rule regex"),
  },
  {
    name: "an event the database refuses",
    body: { eventId: "ev-1" },
    replies: { "PATCH db/events": [400, { message: "invalid input syntax" }] },
    answer: refuses(500, "event not updated: invalid input syntax"),
    sent: [updatesEvent("ev-1", CONFIRMED)],
  },
  {
    name: "a rule the database refuses",
    body: { eventId: "ev-1", saveRule: true, rule: RULE },
    replies: { ...EVENT_STAYS, "POST db/date_format_rules": [409, { message: "duplicate key" }] },
    answer: refuses(500, "event confirmed, but the rule was not saved: duplicate key"),
    sent: [updatesEvent("ev-1", CONFIRMED), insertsRule(SAVED_RULE)],
  },
  {
    name: "a valid body while the service key is unset",
    body: { eventId: "ev-1" },
    env: { SUPABASE_SERVICE_ROLE_KEY: undefined },
    answer: CRASH,
  },
];

const activates = (table: string, id: string, active: unknown = true) =>
  `PATCH db/${table}?id=eq.${id} ${JSON.stringify({ is_active: active })}`;
const readsRule = (table: string, id: string) =>
  `GET db/${table}?select=regex_pattern,extract_logic&id=eq.${id}`;

const RULE_MUTATION: Row[] = [
  {
    name: "activates a safe rule",
    body: { table: "date_format_rules", action: "setActive", id: "r1", active: true },
    replies: {
      "GET db/date_format_rules": [200, { regex_pattern: "(\\d{4})", extract_logic: "return 1;" }],
    },
    answer: says(200, { ok: true }),
    sent: [readsRule("date_format_rules", "r1"), activates("date_format_rules", "r1")],
  },
  {
    name: "activates a rule that holds no code",
    body: { table: "price_patterns", action: "setActive", id: "p1", active: true },
    replies: { "GET db/price_patterns": [200, { regex_pattern: null, extract_logic: null }] },
    answer: says(200, { ok: true }),
    sent: [readsRule("price_patterns", "p1"), activates("price_patterns", "p1")],
  },
  {
    name: "refuses to activate a rule with an unsafe body",
    body: { table: "price_patterns", action: "setActive", id: "p1", active: true },
    replies: {
      "GET db/price_patterns": [200, { regex_pattern: null, extract_logic: "fetch('x')" }],
    },
    answer: refuses(400, "rule failed the safety gate; not activated"),
    sent: [readsRule("price_patterns", "p1")],
  },
  {
    name: "refuses to activate a rule with an unsafe regex",
    body: { table: "date_format_rules", action: "setActive", id: "r1", active: true },
    replies: {
      "GET db/date_format_rules": [200, { regex_pattern: "((a+))+", extract_logic: null }],
    },
    answer: refuses(400, "rule failed the safety gate; not activated"),
    sent: [readsRule("date_format_rules", "r1")],
  },
  {
    name: "a rule to activate that cannot be read",
    body: { table: "date_format_rules", action: "setActive", id: "r1", active: true },
    replies: { "GET db/date_format_rules": [406, { message: "0 rows" }] },
    answer: refuses(500, "0 rows"),
    sent: [readsRule("date_format_rules", "r1")],
  },
  {
    name: "activates a keyword without reading it",
    body: { table: "category_keywords", action: "setActive", id: "k1", active: true },
    answer: says(200, { ok: true }),
    sent: [activates("category_keywords", "k1")],
  },
  {
    name: "deactivates a rule without reading it",
    body: { table: "date_format_rules", action: "setActive", id: "r1", active: false },
    answer: says(200, { ok: true }),
    sent: [activates("date_format_rules", "r1", false)],
  },
  {
    name: "deletes, and ignores active and an extra field",
    body: { table: "price_patterns", action: "delete", id: "p1", active: "x", source: "y" },
    answer: says(200, { ok: true }),
    sent: ["DELETE db/price_patterns?id=eq.p1"],
  },
  {
    name: "an id of another type, used as it is",
    body: { table: "category_keywords", action: "delete", id: 5 },
    answer: says(200, { ok: true }),
    sent: ["DELETE db/category_keywords?id=eq.5"],
  },
  {
    name: "a write the database refuses",
    body: { table: "category_keywords", action: "delete", id: "k1" },
    replies: { "DELETE db/": [403, { message: "permission denied" }] },
    answer: refuses(500, "permission denied"),
    sent: ["DELETE db/category_keywords?id=eq.k1"],
  },
  { name: "an empty object", body: {}, answer: refuses(400, "unknown table") },
  { name: "an array", body: [], answer: refuses(400, "unknown table") },
  { name: "a string", body: "x", answer: refuses(400, "unknown table") },
  {
    name: "a table that is not a rule table",
    body: { table: "events", action: "delete", id: "e1" },
    answer: refuses(400, "unknown table"),
  },
  {
    name: "a table of another type",
    body: { table: ["price_patterns"], action: "delete", id: "e1" },
    answer: refuses(400, "unknown table"),
  },
  {
    name: "no action",
    body: { table: "price_patterns", id: "p1" },
    answer: refuses(400, "unknown action"),
  },
  {
    name: "an unknown action",
    body: { table: "price_patterns", action: "drop", id: "p1" },
    answer: refuses(400, "unknown action"),
  },
  {
    name: "no id",
    body: { table: "price_patterns", action: "delete" },
    answer: refuses(400, "id required"),
  },
  {
    name: "setActive without active",
    body: { table: "price_patterns", action: "setActive", id: "p1" },
    answer: refuses(400, "active boolean required"),
  },
  {
    name: "an active of another type",
    body: { table: "price_patterns", action: "setActive", id: "p1", active: 1 },
    answer: refuses(400, "active boolean required"),
  },
  { name: "null", body: null, answer: CRASH },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: refuses(400, "invalid JSON body") })),
];

const failedEvent = (id: string, raw: string | null, issue = "needs_review") => ({
  id,
  title: `Title of ${id}`,
  source_url: `https://example.com/${id}`,
  raw_date_text: raw,
  start_time: null,
  review_status: null,
  issue,
});
/** One failed event per outcome, and two that are not asked about. */
const RUN = {
  id: "run-1",
  source: "sistic",
  extraction_report: {
    generated_at: NOW,
    source: "sistic",
    total: 9,
    ok: 2,
    midnight_utc: 1,
    needs_review: 6,
    failed_events: [
      failedEvent("ev-1", "sure day and time"),
      failedEvent("ev-2", "sure day"),
      failedEvent("ev-3", "unsure"),
      failedEvent("ev-4", "outage"),
      failedEvent("ev-5", "sure day, write refused"),
      failedEvent("ev-6", "sure day, event gone"),
      failedEvent("ev-7", null),
      failedEvent("ev-9", "sure day, confirmed since"),
      failedEvent("ev-8", "no time", "no_time_in_source"),
    ],
  },
};
const deepseekSays = (extracted: unknown, confidence: number): Reply => [
  200,
  {
    choices: [
      { finish_reason: "stop", message: { content: JSON.stringify({ extracted, confidence }) } },
    ],
  },
];
const DAY = { start_date: "2026-12-26", start_time: null, end_date: null, end_time: null };
const EVENING = { ...DAY, start_time: "20:00", end_date: "2026-12-27", end_time: "01:00" };
const ONE_OF_EACH: Replies = {
  "POST deepseek": (body) => {
    if (body.includes("outage")) return [503, "busy"];
    if (body.includes("unsure")) return deepseekSays(DAY, 40);
    return deepseekSays(body.includes("day and time") ? EVENING : DAY, 95);
  },
  "PATCH db/events?id=eq.ev-5": [403, { message: "permission denied" }],
  "PATCH db/events?id=eq.ev-6": [200, []],
  "PATCH db/events": [200, [{ id: "ev" }]],
  "GET db/events?select=id&id=in.(ev-6)": [200, []],
  "GET db/events": [200, [{ id: "ev-9" }]],
};
const resolves = (id: string, times: Record<string, string>, extracted: unknown, confidence = 95) =>
  answersEvent(id, {
    ...times,
    review_status: "auto_resolved",
    deepseek_response: {
      extracted: { ...(extracted as Record<string, unknown>), confidence },
      confidence,
    },
  });
const DAY_TIMES = { start_time: "2026-12-26T00:00:00+08:00" };
const NOT_CONFIRMED = "or=(review_status.is.null,review_status.neq.confirmed)";
const answersEvent = (id: string, update: unknown) =>
  updatesEvent(id, update).replace("&select=", `&${NOT_CONFIRMED}&select=`);
const readsConfirmed = (ids: string) =>
  `GET db/events?select=id&id=in.(${ids})&review_status=eq.confirmed`;
const WRITES_ONE_OF_EACH = [
  readsConfirmed("ev-1,ev-2,ev-3,ev-4,ev-5,ev-6,ev-9"),
  "POST deepseek",
  resolves(
    "ev-1",
    { start_time: "2026-12-26T20:00:00+08:00", end_time: "2026-12-27T01:00:00+08:00" },
    EVENING,
  ),
  "POST deepseek",
  resolves("ev-2", DAY_TIMES, DAY),
  "POST deepseek",
  answersEvent("ev-3", { review_status: "needs_review" }),
  "POST deepseek",
  "POST deepseek",
  resolves("ev-5", DAY_TIMES, DAY),
  "POST deepseek",
  resolves("ev-6", DAY_TIMES, DAY),
  // No row was written: is it gone, or confirmed since?
  readsConfirmed("ev-6"),
];

/** A report of failed events only, which DeepSeek is asked about by their text. */
const reportOf = (...events: ReturnType<typeof failedEvent>[]) => ({
  ...RUN.extraction_report,
  total: events.length,
  ok: 0,
  midnight_utc: 0,
  needs_review: events.length,
  failed_events: events,
});
const LAST_DAY = { ...DAY, end_date: "2026-12-28" };
/** The least sure answer that is taken, one below it, a sure one without a day, and an end without a clock. */
const EDGES = {
  report: reportOf(
    failedEvent("ev-1", "just sure"),
    failedEvent("ev-2", "not quite"),
    failedEvent("ev-3", "no day"),
    failedEvent("ev-4", "a run of days"),
  ),
  replies: {
    ...ONE_OF_EACH,
    "POST deepseek": (body: string) => {
      if (body.includes("just sure")) return deepseekSays(DAY, 80);
      if (body.includes("not quite")) return deepseekSays(DAY, 79);
      if (body.includes("no day")) return deepseekSays({ ...DAY, start_date: null }, 95);
      return deepseekSays(LAST_DAY, 95);
    },
  } as Replies,
  sent: [
    readsConfirmed("ev-1,ev-2,ev-3,ev-4"),
    "POST deepseek",
    resolves("ev-1", DAY_TIMES, DAY, 80),
    "POST deepseek",
    answersEvent("ev-2", { review_status: "needs_review" }),
    "POST deepseek",
    answersEvent("ev-3", { review_status: "needs_review" }),
    "POST deepseek",
    resolves("ev-4", { ...DAY_TIMES, end_time: "2026-12-28T00:00:00+08:00" }, LAST_DAY),
  ],
};
const eventIds = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`);

const readsRun = (id: string) =>
  `GET db/scraper_runs?select=id,source,extraction_report&id=eq.${id}`;

const AI_FIX: Row[] = [
  {
    name: "a run with one failed event per outcome",
    body: { run_id: "run-1" },
    replies: { "GET db/scraper_runs": [200, [RUN]], ...ONE_OF_EACH },
    answer: says(200, {
      processed: 7,
      resolved: 2,
      unavailable: 1,
      write_failed: 1,
      gone: 1,
      skipped_confirmed: 1,
      results: [
        { id: "ev-1", status: "resolved", confidence: 95 },
        { id: "ev-2", status: "resolved", confidence: 95 },
        { id: "ev-3", status: "failed", confidence: 40 },
        { id: "ev-4", status: "unavailable", reason: "http_503" },
        { id: "ev-5", status: "write_failed", error: "permission denied" },
        { id: "ev-6", status: "gone" },
        { id: "ev-9", status: "skipped_confirmed" },
      ],
    }),
    sent: [readsRun("run-1"), ...WRITES_ONE_OF_EACH],
  },
  {
    name: "answers at the edge of what is taken",
    body: { run_id: "run-1" },
    replies: {
      ...EDGES.replies,
      "GET db/scraper_runs": [200, [{ ...RUN, extraction_report: EDGES.report }]],
    },
    answer: says(200, {
      processed: 4,
      resolved: 2,
      unavailable: 0,
      write_failed: 0,
      gone: 0,
      skipped_confirmed: 0,
      results: [
        { id: "ev-1", status: "resolved", confidence: 80 },
        { id: "ev-2", status: "failed", confidence: 79 },
        { id: "ev-3", status: "failed", confidence: 95 },
        { id: "ev-4", status: "resolved", confidence: 95 },
      ],
    }),
    sent: [readsRun("run-1"), ...EDGES.sent],
  },
  {
    name: "more failed events than one call takes",
    body: { run_id: "run-1" },
    replies: {
      ...ONE_OF_EACH,
      "GET db/scraper_runs": [
        200,
        [
          {
            ...RUN,
            extraction_report: reportOf(
              ...eventIds("a", 21).map((id) => failedEvent(id, "outage")),
            ),
          },
        ],
      ],
    },
    answer: says(200, {
      processed: 20,
      resolved: 0,
      unavailable: 20,
      write_failed: 0,
      gone: 0,
      skipped_confirmed: 0,
      results: eventIds("a", 20).map((id) => ({ id, status: "unavailable", reason: "http_503" })),
    }),
    sent: [
      readsRun("run-1"),
      readsConfirmed(eventIds("a", 20).join()),
      ...eventIds("a", 20).map(() => "POST deepseek"),
    ],
  },
  {
    name: "a run with nothing to ask about",
    body: { run_id: "run-1", extra: 1 },
    replies: {
      "GET db/scraper_runs": [200, [{ id: "run-1", source: "x", extraction_report: null }]],
    },
    answer: says(200, { processed: 0, resolved: 0, message: "No actionable events" }),
    sent: [readsRun("run-1")],
  },
  {
    name: "a run id of another type, used as it is",
    body: { run_id: 5 },
    answer: refuses(404, "Run not found"),
    sent: [readsRun("5")],
  },
  {
    name: "a run the database cannot read",
    body: { run_id: "run-1" },
    replies: { "GET db/scraper_runs": [400, { message: "invalid input syntax" }] },
    answer: refuses(500, "Couldn't read the run: invalid input syntax"),
    sent: [readsRun("run-1")],
  },
  { name: "an empty object", body: {}, answer: refuses(400, "run_id required") },
  { name: "an empty run id", body: { run_id: "" }, answer: refuses(400, "run_id required") },
  { name: "an array", body: [], answer: refuses(400, "run_id required") },
  { name: "a string", body: "run-1", answer: refuses(400, "run_id required") },
  { name: "null", body: null, answer: CRASH },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: CRASH })),
  {
    name: "not JSON while the DeepSeek key is unset",
    raw: "{not json",
    env: { DEEPSEEK_API_KEY: "" },
    answer: refuses(503, "DEEPSEEK_API_KEY is not set, so the AI fix cannot run"),
  },
];

const readsRuns = (ids: string) =>
  `GET db/scraper_runs?select=id,source,events_found,extraction_report&id=in.(${ids})`;
const auditRow = (id: string, raw: string) => ({
  source: "sistic",
  title: `Title of ${id}`,
  source_url: `https://example.com/${id}`,
  raw_date_text: raw,
  issue: "needs_review",
});
const NOTHING_AUDITED = {
  total: 0,
  by_rules: 0,
  midnight_utc: 0,
  needs_review: 0,
  ai_resolved: 0,
  ai_failed: 0,
};
/** The report of a run whose events were all read by the rules. */
const ALL_READ = { total: 7, ok: 7, midnight_utc: 0, needs_review: 0, failed_events: [] };
const EMPTY_AUDIT = {
  audited_at: NOW,
  total: 0,
  by_rules: 0,
  midnight_utc: 0,
  needs_review: 0,
  ai_resolved: 0,
  ai_failed: 0,
  still_failed: 0,
  ai_unavailable: 0,
  ai_write_failed: 0,
  ai_gone: 0,
  ai_skipped_confirmed: 0,
  skipped: 0,
};

const READ_DAY = { ai_result: "resolved", extracted_start: "2026-12-26" };
const SEVERAL = {
  runs: [
    {
      ...RUN,
      id: "run-a",
      extraction_report: reportOf(...eventIds("a", 100).map((id) => failedEvent(id, "outage"))),
    },
    {
      ...RUN,
      id: "run-b",
      source: "luma",
      extraction_report: reportOf(...eventIds("b", 30).map((id) => failedEvent(id, "sure day"))),
    },
  ],
};

const SESSION_AUDIT: Row[] = [
  {
    name: "a run with one failed event per outcome",
    body: { run_ids: ["run-1"] },
    replies: { "GET db/scraper_runs": [200, [RUN]], ...ONE_OF_EACH },
    answer: says(200, {
      audited_at: NOW,
      total: 9,
      by_rules: 2,
      midnight_utc: 1,
      needs_review: 6,
      ai_resolved: 2,
      ai_failed: 1,
      still_failed: 1,
      ai_unavailable: 1,
      ai_write_failed: 1,
      ai_gone: 1,
      ai_skipped_confirmed: 1,
      skipped: 0,
      by_source: [
        {
          source: "sistic",
          total: 9,
          by_rules: 2,
          midnight_utc: 1,
          needs_review: 6,
          ai_resolved: 2,
          ai_failed: 1,
        },
      ],
      audit_rows: [
        {
          ...auditRow("ev-1", "sure day and time"),
          ai_result: "resolved",
          extracted_start: "2026-12-26",
          confidence: 95,
        },
        {
          ...auditRow("ev-2", "sure day"),
          ai_result: "resolved",
          extracted_start: "2026-12-26",
          confidence: 95,
        },
        {
          ...auditRow("ev-3", "unsure"),
          ai_result: "failed",
          extracted_start: null,
          confidence: 40,
        },
        {
          ...auditRow("ev-4", "outage"),
          ai_result: "unavailable",
          unavailable_reason: "http_503",
          extracted_start: null,
          confidence: null,
        },
        {
          ...auditRow("ev-5", "sure day, write refused"),
          ai_result: "write_failed",
          write_error: "permission denied",
          extracted_start: null,
          confidence: 95,
        },
        {
          ...auditRow("ev-6", "sure day, event gone"),
          ai_result: "gone",
          extracted_start: null,
          confidence: 95,
        },
        {
          ...auditRow("ev-9", "sure day, confirmed since"),
          ai_result: "skipped_confirmed",
          extracted_start: null,
          confidence: null,
        },
      ],
      report_write_errors: [],
    }),
    sent: [
      readsRuns("run-1"),
      ...WRITES_ONE_OF_EACH,
      `PATCH db/scraper_runs?id=eq.run-1 ${JSON.stringify({
        extraction_report: {
          ...RUN.extraction_report,
          ai_resolved: 2,
          ai_failed: 1,
          ai_unavailable: 1,
          ai_write_failed: 1,
          ai_gone: 1,
          ai_skipped_confirmed: 1,
          ai_audited_at: NOW,
        },
      })}`,
    ],
  },
  {
    name: "answers at the edge of what is taken",
    body: { run_ids: ["run-1"] },
    replies: {
      ...EDGES.replies,
      "GET db/scraper_runs": [200, [{ ...RUN, extraction_report: EDGES.report }]],
    },
    answer: says(200, {
      ...EMPTY_AUDIT,
      total: 4,
      needs_review: 4,
      ai_resolved: 2,
      ai_failed: 2,
      still_failed: 2,
      by_source: [
        {
          source: "sistic",
          ...NOTHING_AUDITED,
          total: 4,
          needs_review: 4,
          ai_resolved: 2,
          ai_failed: 2,
        },
      ],
      audit_rows: [
        { ...auditRow("ev-1", "just sure"), ...READ_DAY, confidence: 80 },
        {
          ...auditRow("ev-2", "not quite"),
          ai_result: "failed",
          extracted_start: null,
          confidence: 79,
        },
        {
          ...auditRow("ev-3", "no day"),
          ai_result: "failed",
          extracted_start: null,
          confidence: 95,
        },
        { ...auditRow("ev-4", "a run of days"), ...READ_DAY, confidence: 95 },
      ],
      report_write_errors: [],
    }),
    sent: [
      readsRuns("run-1"),
      ...EDGES.sent,
      `PATCH db/scraper_runs?id=eq.run-1 ${JSON.stringify({
        extraction_report: {
          ...EDGES.report,
          ai_resolved: 2,
          ai_failed: 2,
          ai_unavailable: 0,
          ai_write_failed: 0,
          ai_gone: 0,
          ai_skipped_confirmed: 0,
          ai_audited_at: NOW,
        },
      })}`,
    ],
  },
  {
    // The first run got no answer, so it keeps the report of its last audit.
    name: "several runs with more failed events than one call takes",
    body: { run_ids: ["run-a", "run-b"] },
    replies: {
      ...ONE_OF_EACH,
      "GET db/scraper_runs": [200, SEVERAL.runs],
    },
    answer: says(200, {
      ...EMPTY_AUDIT,
      total: 130,
      needs_review: 130,
      ai_resolved: 20,
      ai_unavailable: 100,
      skipped: 10,
      by_source: [
        { source: "sistic", ...NOTHING_AUDITED, total: 100, needs_review: 100 },
        { source: "luma", ...NOTHING_AUDITED, total: 30, needs_review: 30, ai_resolved: 20 },
      ],
      audit_rows: [
        ...eventIds("a", 100).map((id) => ({
          ...auditRow(id, "outage"),
          ai_result: "unavailable",
          unavailable_reason: "http_503",
          extracted_start: null,
          confidence: null,
        })),
        ...eventIds("b", 20).map((id) => ({
          ...auditRow(id, "sure day"),
          source: "luma",
          ...READ_DAY,
          confidence: 95,
        })),
      ],
      report_write_errors: [],
    }),
    sent: [
      readsRuns("run-a,run-b"),
      readsConfirmed([...eventIds("a", 100), ...eventIds("b", 20)].join()),
      ...eventIds("a", 100).map(() => "POST deepseek"),
      ...eventIds("b", 20).flatMap((id) => ["POST deepseek", resolves(id, DAY_TIMES, DAY)]),
      `PATCH db/scraper_runs?id=eq.run-b ${JSON.stringify({
        extraction_report: {
          ...SEVERAL.runs[1].extraction_report,
          ai_resolved: 20,
          ai_failed: 0,
          ai_unavailable: 0,
          ai_write_failed: 0,
          ai_gone: 0,
          ai_skipped_confirmed: 0,
          ai_audited_at: NOW,
        },
      })}`,
    ],
  },
  {
    name: "a run without a report, which counts what it found and gets none",
    body: { run_ids: ["run-2"], extra: 1 },
    replies: {
      "GET db/scraper_runs": [
        200,
        [{ id: "run-2", source: "luma", events_found: 7, extraction_report: null }],
      ],
    },
    answer: says(200, {
      ...EMPTY_AUDIT,
      total: 7,
      by_source: [{ source: "luma", ...NOTHING_AUDITED, total: 7 }],
      audit_rows: [],
      report_write_errors: [],
    }),
    sent: [readsRuns("run-2")],
  },
  {
    name: "a run whose audit cannot be stored",
    body: { run_ids: ["run-2"] },
    replies: {
      "GET db/scraper_runs": [
        200,
        [{ id: "run-2", source: "luma", events_found: 7, extraction_report: ALL_READ }],
      ],
      "PATCH db/scraper_runs": [403, { message: "permission denied" }],
    },
    answer: says(200, {
      ...EMPTY_AUDIT,
      total: 7,
      by_rules: 7,
      by_source: [{ source: "luma", ...NOTHING_AUDITED, total: 7, by_rules: 7 }],
      audit_rows: [],
      report_write_errors: [{ source: "luma", error: "permission denied" }],
    }),
    sent: [
      readsRuns("run-2"),
      `PATCH db/scraper_runs?id=eq.run-2 ${JSON.stringify({
        extraction_report: {
          ...ALL_READ,
          ai_resolved: 0,
          ai_failed: 0,
          ai_unavailable: 0,
          ai_write_failed: 0,
          ai_gone: 0,
          ai_skipped_confirmed: 0,
          ai_audited_at: NOW,
        },
      })}`,
    ],
  },
  {
    name: "run ids as one string, read character by character",
    body: { run_ids: "ab" },
    answer: refuses(404, "Runs not found"),
    sent: [readsRuns("a,b")],
  },
  {
    name: "runs the database cannot read",
    body: { run_ids: ["run-1"] },
    replies: { "GET db/scraper_runs": [400, { message: "invalid input syntax" }] },
    answer: refuses(500, "Couldn't read the runs: invalid input syntax"),
    sent: [readsRuns("run-1")],
  },
  { name: "an object with a length", body: { run_ids: { length: 1 } }, answer: CRASH },
  { name: "a number as run ids", body: { run_ids: 5 }, answer: refuses(400, "run_ids required") },
  { name: "no run ids in it", body: { run_ids: [] }, answer: refuses(400, "run_ids required") },
  { name: "an empty object", body: {}, answer: refuses(400, "run_ids required") },
  { name: "an array", body: ["run-1"], answer: refuses(400, "run_ids required") },
  { name: "null", body: null, answer: CRASH },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: CRASH })),
  {
    name: "not JSON while the DeepSeek key is unset",
    raw: "{not json",
    env: { DEEPSEEK_API_KEY: "" },
    answer: refuses(503, "DEEPSEEK_API_KEY is not set, so the AI audit cannot run"),
  },
];

const DISPATCH = `POST github/dispatches ${JSON.stringify({ ref: "main" })}`;
const TRIGGER: Row[] = [
  {
    name: "no body",
    answer: says(200, { success: true }),
    sent: ["PUT github/enable", DISPATCH],
  },
  {
    name: "not JSON, which is not read",
    raw: "{not json",
    answer: says(200, { success: true }),
    sent: ["PUT github/enable", DISPATCH],
  },
  {
    name: "a dispatch GitHub refuses",
    replies: { "POST github/dispatches": [403, '{"message":"Bad credentials"}'] },
    answer: refuses(403, '{"message":"Bad credentials"}'),
    sent: ["PUT github/enable", DISPATCH],
  },
  {
    name: "GitHub is down",
    replies: { "PUT github/enable": "down" },
    answer: CRASH,
    sent: ["PUT github/enable"],
  },
  {
    name: "no GitHub token",
    env: { GITHUB_TOKEN: "" },
    answer: refuses(500, "GITHUB_TOKEN not configured"),
  },
];

describe.each([
  { name: "confirm", handler: confirm, rows: CONFIRM },
  { name: "rule-mutation", handler: ruleMutation, rows: RULE_MUTATION },
  { name: "ai-fix", handler: aiFix, rows: AI_FIX },
  { name: "session-audit", handler: sessionAudit, rows: SESSION_AUDIT },
  { name: "trigger", handler: trigger, rows: TRIGGER },
])("an admin posts to /admin/api/$name", ({ name, handler, rows }) => {
  it.each(rows)("$name", async (row) => {
    setUp(row);
    const request = adminRequest(name, "POST", "Bearer admin-token", rawBody(row));

    expect(await ask(handler, request)).toEqual(row.answer);
    expect(sent).toEqual([GOTRUE, ...(row.sent ?? [])]);
  });
});

const run = (id: string, startedAt: string) => ({
  id,
  source: "sistic",
  started_at: startedAt,
  finished_at: null,
  status: "running",
  events_found: 0,
  events_created: 0,
  events_updated: 0,
  error_message: null,
  extraction_report: null,
});
const THREE_DAYS = [
  run("r3", "2026-12-24T03:00:00+08:00"),
  run("r2", "2026-12-23T03:00:00+08:00"),
  run("r1", "2026-12-22T03:00:00+08:00"),
];
const ALL_THREE = {
  runs: THREE_DAYS,
  totalDays: 3,
  page: 0,
  pageSize: 7,
  pageCount: 1,
  from: null,
  to: null,
  scanTruncated: false,
};

describe("an admin gets /admin/api/runs", () => {
  it.each([
    { query: "", answer: says(200, ALL_THREE) },
    {
      query: "?page=0&pageSize=14",
      answer: says(200, { ...ALL_THREE, pageSize: 14 }),
    },
    { query: "?page=-2&pageSize=999&extra=1", answer: says(200, ALL_THREE) },
    { query: "?page=x&pageSize=x&from=x&to=x", answer: says(200, ALL_THREE) },
    { query: "?page=9", answer: says(200, ALL_THREE) },
    {
      query: "?from=2026-12-20&to=2026-12-24",
      answer: says(200, { ...ALL_THREE, from: "2026-12-20", to: "2026-12-24" }),
    },
    {
      query: "",
      replies: { "GET db/scraper_runs": [400, { message: "invalid input syntax" }] } as Replies,
      answer: refuses(500, "invalid input syntax"),
    },
  ])("$query", async ({ query, answer, ...row }) => {
    setUp({ replies: { "GET db/scraper_runs": [200, THREE_DAYS] }, ...row });
    const request = adminRequest(`runs${query}`, "GET", "Bearer admin-token");

    expect(await ask(runs, request)).toEqual(answer);
  });
});

// ── The mail routes ──────────────────────────────────────────────────────────

/**
 * Dates are formatted by the ICU data of the Node that runs, so the snapshot
 * names them. A field at its longest shows as its length.
 */
function mailText(mail: Record<string, unknown>): Record<string, unknown> {
  const day = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;
  const time = { hour: "numeric", minute: "2-digit", hour12: true } as const;
  let html = String(mail.html);
  for (const [name, iso, options] of [
    ["start", REPORT.event_start_time, { ...day, ...time }],
    ["end", REPORT.event_end_time, { ...day, ...time }],
    ["epoch", 0, { ...day, ...time }],
    ["now", NOW, {}],
  ] as const) {
    const text = new Date(iso).toLocaleString("en-SG", { timeZone: "Asia/Singapore", ...options });
    html = html.replaceAll(text, `[${name}]`);
  }
  html = html.replace(/(\w)\1{99,}/g, (text, letter: string) => `[${text.length} times ${letter}]`);
  return { ...mail, html };
}

const REPORT = {
  event_id: "ev-1",
  event_title: "Jazz & <b>Blues</b>",
  event_source: "sistic",
  event_source_url: 'https://example.com/e?a=1&b="2"',
  event_start_time: "2026-12-26T12:00:00Z",
  event_end_time: "2026-12-26T14:30:00Z",
  event_venue: "Esplanade",
  issues: ["wrong_date", "sold_out"],
  details: "It starts at 8pm.\nNot 9pm.",
};
const MINIMAL_REPORT = {
  ...REPORT,
  event_source_url: null,
  event_end_time: null,
  event_venue: null,
  details: null,
};
const MISSING = refuses(400, "Missing required fields");
const TOO_LONG = refuses(400, "Field too long");
const WRONG_TYPE = refuses(400, "Invalid field");
const SENT = says(200, { ok: true });
const MAIL = ["POST resend"];
const RESEND_FAILS: Replies = { "POST resend": [500, "no"] };

const REPORT_EVENT: Row[] = [
  { name: "every field", body: REPORT, answer: SENT, sent: MAIL },
  { name: "only the needed fields", body: MINIMAL_REPORT, answer: SENT, sent: MAIL },
  {
    name: "every issue the form offers",
    body: {
      ...REPORT,
      issues: [
        "wrong_date",
        "wrong_time",
        "wrong_venue",
        "wrong_price",
        "cancelled",
        "sold_out",
        "other",
      ],
    },
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "an issue the form does not offer, printed as it is",
    body: { ...REPORT, issues: ["<i>new</i>", "WRONG_DATE"] },
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "an issue with the name of a property every object has, printed as it is",
    body: { ...REPORT, issues: ["constructor", "toString", "__proto__"] },
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "an issue inside a list of its own",
    body: { ...REPORT, issues: [["wrong_date"]] },
    answer: WRONG_TYPE,
  },
  {
    name: "extra fields, which are ignored",
    body: { ...REPORT, extra: "x", to: "y" },
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "a link that is not http",
    body: { ...REPORT, event_source_url: "javascript:alert(1)" },
    answer: SENT,
    sent: MAIL,
  },
  { name: "no start", body: { ...REPORT, event_start_time: undefined }, answer: WRONG_TYPE },
  { name: "null as the start", body: { ...REPORT, event_start_time: null }, answer: WRONG_TYPE },
  { name: "a number as the start", body: { ...REPORT, event_start_time: 0 }, answer: WRONG_TYPE },
  {
    name: "a start that is no date",
    body: { ...REPORT, event_start_time: "<b>soon</b>" },
    answer: WRONG_TYPE,
  },
  {
    name: "an end that is no date",
    body: { ...REPORT, event_end_time: "late" },
    answer: WRONG_TYPE,
  },
  {
    name: "a start that only a lenient parser reads as a date",
    body: { ...REPORT, event_start_time: "room 12" },
    answer: WRONG_TYPE,
  },
  { name: "a number as the end", body: { ...REPORT, event_end_time: 5 }, answer: WRONG_TYPE },
  {
    name: "fields at their longest",
    body: {
      ...REPORT,
      event_id: "i".repeat(200),
      event_title: "t".repeat(500),
      event_source: "s".repeat(200),
      event_source_url: `https://example.com/${"u".repeat(1980)}`,
      event_venue: "v".repeat(500),
      issues: Array(20).fill("other"),
      details: "d".repeat(5000),
    },
    answer: SENT,
    sent: MAIL,
  },
  { name: "an empty object", body: {}, answer: MISSING },
  { name: "an array", body: [], answer: MISSING },
  { name: "a string", body: "x", answer: MISSING },
  { name: "a number", body: 5, answer: MISSING },
  { name: "no event id", body: { ...REPORT, event_id: undefined }, answer: MISSING },
  { name: "an empty title", body: { ...REPORT, event_title: "" }, answer: MISSING },
  { name: "no issues", body: { ...REPORT, issues: undefined }, answer: MISSING },
  { name: "an empty list of issues", body: { ...REPORT, issues: [] }, answer: MISSING },
  { name: "a number as issues", body: { ...REPORT, issues: 5 }, answer: MISSING },
  { name: "a long id", body: { ...REPORT, event_id: "x".repeat(201) }, answer: TOO_LONG },
  { name: "a long title", body: { ...REPORT, event_title: "x".repeat(501) }, answer: TOO_LONG },
  { name: "a long source", body: { ...REPORT, event_source: "x".repeat(201) }, answer: TOO_LONG },
  {
    name: "a long link",
    body: { ...REPORT, event_source_url: "x".repeat(2001) },
    answer: TOO_LONG,
  },
  { name: "a long venue", body: { ...REPORT, event_venue: "x".repeat(501) }, answer: TOO_LONG },
  { name: "long details", body: { ...REPORT, details: "x".repeat(5001) }, answer: TOO_LONG },
  { name: "21 issues", body: { ...REPORT, issues: Array(21).fill("other") }, answer: TOO_LONG },
  { name: "a long issue", body: { ...REPORT, issues: ["x".repeat(201)] }, answer: TOO_LONG },
  {
    name: "issues as a long string",
    body: { ...REPORT, issues: "x".repeat(21) },
    answer: TOO_LONG,
  },
  { name: "issues as a string", body: { ...REPORT, issues: "wrong_date" }, answer: WRONG_TYPE },
  {
    name: "issues as an object with a length",
    body: { ...REPORT, issues: { length: 1 } },
    answer: WRONG_TYPE,
  },
  { name: "a number in issues", body: { ...REPORT, issues: [5] }, answer: WRONG_TYPE },
  { name: "null in issues", body: { ...REPORT, issues: [null] }, answer: WRONG_TYPE },
  { name: "a number as the id", body: { ...REPORT, event_id: 5 }, answer: WRONG_TYPE },
  { name: "a number as the title", body: { ...REPORT, event_title: 5 }, answer: WRONG_TYPE },
  { name: "no source", body: { ...REPORT, event_source: undefined }, answer: WRONG_TYPE },
  { name: "a number as the link", body: { ...REPORT, event_source_url: 5 }, answer: WRONG_TYPE },
  { name: "a number as the venue", body: { ...REPORT, event_venue: 5 }, answer: WRONG_TYPE },
  { name: "a number as details", body: { ...REPORT, details: 5 }, answer: WRONG_TYPE },
  { name: "null", body: null, answer: MISSING },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: refuses(400, "Invalid JSON") })),
  {
    name: "Resend refuses the mail",
    body: MINIMAL_REPORT,
    replies: RESEND_FAILS,
    answer: refuses(502, "Failed to send report"),
    sent: MAIL,
  },
  {
    name: "Resend is down",
    body: MINIMAL_REPORT,
    replies: { "POST resend": "down" },
    answer: refuses(502, "Failed to send report"),
    sent: MAIL,
  },
];

const CONTACT_BODY = {
  name: " Ann <x> ",
  email: " ann@example.com ",
  category: "data-source",
  message: " Take it\ndown & out ",
};
const CONTACT: Row[] = [
  { name: "every field", body: CONTACT_BODY, answer: SENT, sent: MAIL },
  {
    name: "no name, and an extra field",
    body: { ...CONTACT_BODY, name: undefined, extra: 1 },
    answer: SENT,
    sent: MAIL,
  },
  { name: "null as the name", body: { ...CONTACT_BODY, name: null }, answer: SENT, sent: MAIL },
  {
    name: "fields at their longest",
    body: { ...CONTACT_BODY, name: "n".repeat(500), message: "m".repeat(5000) },
    answer: SENT,
    sent: MAIL,
  },
  { name: "an empty object", body: {}, answer: refuses(400, "email is required") },
  { name: "an array", body: [], answer: refuses(400, "email is required") },
  { name: "a string", body: "x", answer: refuses(400, "email is required") },
  {
    name: "a blank email",
    body: { ...CONTACT_BODY, email: "  " },
    answer: refuses(400, "email is required"),
  },
  {
    name: "an email that is none",
    body: { ...CONTACT_BODY, email: "ann" },
    answer: refuses(400, "invalid email"),
  },
  {
    name: "a blank message",
    body: { ...CONTACT_BODY, message: " " },
    answer: refuses(400, "message is required"),
  },
  {
    name: "a long message",
    body: { ...CONTACT_BODY, message: "x".repeat(5001) },
    answer: refuses(400, "field too long"),
  },
  {
    name: "a long name",
    body: { ...CONTACT_BODY, name: "x".repeat(501) },
    answer: refuses(400, "field too long"),
  },
  {
    name: "no category",
    body: { ...CONTACT_BODY, category: undefined },
    answer: refuses(400, "invalid category"),
  },
  {
    name: "an unknown category",
    body: { ...CONTACT_BODY, category: "constructor" },
    answer: refuses(400, "invalid category"),
  },
  {
    name: "a category of another type",
    body: { ...CONTACT_BODY, category: ["bug"] },
    answer: refuses(400, "invalid category"),
  },
  {
    name: "a number as the email",
    body: { ...CONTACT_BODY, email: 5 },
    answer: refuses(400, "email is required"),
  },
  { name: "a number as the name", body: { ...CONTACT_BODY, name: 5 }, answer: SENT, sent: MAIL },
  {
    name: "a list as the message",
    body: { ...CONTACT_BODY, message: ["x"] },
    answer: refuses(400, "message is required"),
  },
  { name: "null", body: null, answer: refuses(400, "email is required") },
  ...NOT_OBJECTS.map(([name, raw]) => ({ name, raw, answer: refuses(400, "Invalid JSON body") })),
  {
    name: "Resend refuses the mail",
    body: CONTACT_BODY,
    replies: RESEND_FAILS,
    answer: refuses(502, "Failed to send email"),
    sent: MAIL,
  },
  {
    name: "Resend is down",
    body: CONTACT_BODY,
    replies: { "POST resend": "down" },
    answer: refuses(502, "Failed to send email"),
    sent: MAIL,
  },
];

const file = (name: string, content: string) => new File([content], name, { type: "text/plain" });
/** A file by its size alone: the route refuses it before it reads a byte. */
const fileOfSize = (name: string, size: number) =>
  Object.defineProperty(file(name, "x"), "size", { value: size });
const MB = 1024 * 1024;
type Field = [name: string, value: string | File];
const FEEDBACK_FIELDS: Field[] = [
  ["name", " Ann <x> "],
  ["email", " ann@example.com "],
  ["subject", " The map & more "],
  ["message", " Nice\nsite "],
];
const without = (...names: string[]) => FEEDBACK_FIELDS.filter(([name]) => !names.includes(name));
const withField = (name: string, value: string | File): Field[] => [
  ...without(name),
  [name, value],
];

const FEEDBACK: Array<Omit<Row, "body"> & { fields?: Field[] }> = [
  { name: "every field", fields: FEEDBACK_FIELDS, answer: SENT, sent: MAIL },
  {
    name: "two files, an empty one and a string",
    fields: [
      ...FEEDBACK_FIELDS,
      ["files", file("a.txt", "one")],
      ["files", file("../b\u202e.txt", "two")],
      ["files", file("empty.txt", "")],
      ["files", "not a file"],
    ],
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "no name, a blank subject and an extra field",
    fields: [...without("name", "subject"), ["subject", " "], ["extra", "x"]],
    answer: SENT,
    sent: MAIL,
  },
  { name: "no fields", fields: [], answer: refuses(400, "email and message are required") },
  {
    name: "no email",
    fields: without("email"),
    answer: refuses(400, "email and message are required"),
  },
  {
    name: "a blank message",
    fields: withField("message", " "),
    answer: refuses(400, "email and message are required"),
  },
  {
    name: "an email that is none",
    fields: withField("email", "ann"),
    answer: refuses(400, "invalid email"),
  },
  {
    name: "a long message",
    fields: withField("message", "x".repeat(5001)),
    answer: refuses(400, "field too long"),
  },
  {
    name: "a long name",
    fields: withField("name", "x".repeat(501)),
    answer: refuses(400, "field too long"),
  },
  {
    name: "a long subject",
    fields: withField("subject", "x".repeat(501)),
    answer: refuses(400, "field too long"),
  },
  {
    name: "a file as the name",
    fields: withField("name", file("a.txt", "one")),
    answer: SENT,
    sent: MAIL,
  },
  {
    name: "a file as the message",
    fields: withField("message", file("a.txt", "one")),
    answer: refuses(400, "email and message are required"),
  },
  {
    name: "a file above 10 MB",
    fields: [...FEEDBACK_FIELDS, ["files", fileOfSize("big.txt", 10 * MB + 1)]],
    answer: refuses(400, 'File "big.txt" exceeds 10 MB limit'),
  },
  {
    name: "files above 30 MB together",
    fields: [
      ...FEEDBACK_FIELDS,
      ...["a", "b", "c", "d"].map((name): Field => ["files", fileOfSize(name, 10 * MB)]),
    ],
    answer: refuses(400, "Total attachments exceed 30 MB"),
  },
  { name: "JSON", raw: '{"email":"ann@example.com"}', answer: refuses(400, "Invalid form data") },
  { name: "no body", answer: refuses(400, "Invalid form data") },
  {
    name: "Resend refuses the mail",
    fields: FEEDBACK_FIELDS,
    replies: RESEND_FAILS,
    answer: refuses(502, "Failed to send email"),
    sent: MAIL,
  },
  {
    name: "Resend is down",
    fields: FEEDBACK_FIELDS,
    replies: { "POST resend": "down" },
    answer: refuses(502, "Failed to send email"),
    sent: MAIL,
  },
];

function mailRequest(name: string, body: string | undefined): Request {
  return new Request(`https://sgtoday.sg/api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

/** The fields reach the route as they are: a multipart round trip would drop a faked file size. */
function feedbackRequest(fields: Field[]): Request {
  const request = mailRequest("feedback", undefined);
  request.formData = async () =>
    ({
      get: (name: string) => fields.find(([n]) => n === name)?.[1] ?? null,
      getAll: (name: string) => fields.filter(([n]) => n === name).map(([, value]) => value),
    }) as unknown as FormData;
  return request;
}

const MAIL_ROUTES = [
  {
    name: "report-event",
    handler: reportEvent,
    limit: 5,
    valid: () => mailRequest("report-event", JSON.stringify(REPORT)),
  },
  {
    name: "contact",
    handler: contact,
    limit: 3,
    valid: () => mailRequest("contact", JSON.stringify(CONTACT_BODY)),
  },
  { name: "feedback", handler: feedback, limit: 3, valid: () => feedbackRequest(FEEDBACK_FIELDS) },
];

describe.each([
  { name: "report-event", handler: reportEvent, rows: REPORT_EVENT },
  { name: "contact", handler: contact, rows: CONTACT },
])("a reader posts to /api/$name", ({ name, handler, rows }) => {
  it.each(rows)("$name", async (row) => {
    setUp(row);

    expect(await ask(handler, mailRequest(name, rawBody(row)))).toEqual(row.answer);
    expect(sent).toEqual(row.sent ?? []);
    if (row.answer === SENT) expect(mails.map(mailText)).toMatchSnapshot();
  });
});

describe("a reader posts to /api/feedback", () => {
  it.each(FEEDBACK)("$name", async (row) => {
    setUp(row);
    const request = row.fields ? feedbackRequest(row.fields) : mailRequest("feedback", row.raw);

    expect(await ask(feedback, request)).toEqual(row.answer);
    expect(sent).toEqual(row.sent ?? []);
    if (row.answer === SENT) expect(mails.map(mailText)).toMatchSnapshot();
  });
});

it("reads the same feedback from a real multipart body", async () => {
  // On one line: multipart turns a line feed into CR LF.
  const fields: Field[] = [...withField("message", " Nice site "), ["files", file("a.txt", "one")]];
  expect(await ask(feedback, feedbackRequest(fields))).toEqual(SENT);

  const body = new FormData();
  for (const [name, value] of fields) body.append(name, value);
  const request = new Request("https://sgtoday.sg/api/feedback", { method: "POST", body });
  expect(await ask(feedback, request)).toEqual(SENT);

  expect(mails).toHaveLength(2);
  expect(mails[1]).toEqual(mails[0]);
});

describe.each(MAIL_ROUTES)("/api/$name before it reads the body", ({ handler, limit, valid }) => {
  it.each(["RESEND_API_KEY", "ADMIN_EMAIL"])("answers 503 while %s is unset", async (name) => {
    vi.stubEnv(name, undefined);

    expect(await ask(handler, valid())).toEqual(refuses(503, "Email service not configured"));
    expect(sent).toEqual([]);
  });

  it(`answers 429 from request ${limit + 1} on`, async () => {
    for (let i = 0; i < limit; i++) expect(await ask(handler, valid())).toEqual(SENT);

    expect(await ask(handler, valid())).toEqual(refuses(429, "too many requests"));
    expect(sent).toHaveLength(limit);
  });
});
