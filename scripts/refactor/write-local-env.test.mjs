import { test } from "node:test";
import assert from "node:assert/strict";
import { localEnv } from "./write-local-env.mjs";

const ROOT = [
  "NEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY=prod-anon",
  "SUPABASE_SERVICE_ROLE_KEY=prod-service",
  "NEXT_PUBLIC_GA4_MEASUREMENT_ID=G-PUBLIC",
  "ADMIN_EMAILS=a@example.com",
  "DEEPSEEK_API_KEY=sk-x",
  "RESEND_API_KEY=re_x",
  "EVENTBRITE_API_KEY=eb",
  "GITHUB_TOKEN=ghp_x",
  "PROD_SUPABASE_URL=https://abc.supabase.co",
].join("\n");
const LOCAL = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-anon",
  SUPABASE_SERVICE_ROLE_KEY: "local-service",
};

test("points the three Supabase variables at the local copy", () => {
  const { env } = localEnv(ROOT, LOCAL);
  assert.equal(env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:55321");
  assert.equal(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, "local-anon");
  assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, "local-service");
});

// Refactor work makes no live call: no DeepSeek (CLAUDE.md: never without
// asking), no Resend mail, no Eventbrite, no GitHub, no second route to prod.
test("drops every key that reaches a paid or live service", () => {
  const { env, dropped } = localEnv(ROOT, LOCAL);
  for (const k of [
    "DEEPSEEK_API_KEY",
    "RESEND_API_KEY",
    "EVENTBRITE_API_KEY",
    "GITHUB_TOKEN",
    "PROD_SUPABASE_URL",
  ]) {
    assert.equal(env[k], undefined, k);
  }
  assert.deepEqual(dropped.sort(), [
    "DEEPSEEK_API_KEY",
    "EVENTBRITE_API_KEY",
    "GITHUB_TOKEN",
    "PROD_SUPABASE_URL",
    "RESEND_API_KEY",
  ]);
});

test("keeps the rest as it is", () => {
  const { env } = localEnv(ROOT, LOCAL);
  assert.equal(env.NEXT_PUBLIC_GA4_MEASUREMENT_ID, "G-PUBLIC");
  assert.equal(env.ADMIN_EMAILS, "a@example.com");
});

test("refuses a local URL that is a production Supabase", () => {
  assert.throws(
    () => localEnv(ROOT, { ...LOCAL, NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" }),
    /local/,
  );
});
