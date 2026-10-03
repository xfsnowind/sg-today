import { test } from "node:test";
import assert from "node:assert/strict";
import { isToolchainPath, classifyAdvisory, evaluateAudit } from "./audit-gate.mjs";

// Real paths from `pnpm audit --prod --json`, 2026-10-03.
const BASIC_FTP =
  "apps__web>@cloudflare/next-on-pages>vercel>proxy-agent>pac-proxy-agent>get-uri>basic-ftp";
const BUSBOY = "apps__web>@cloudflare/next-on-pages>miniflare>undici>@fastify/busboy";
const BRACES = "apps__web>@cloudflare/next-on-pages>chokidar>braces";
const POSTCSS_VIA_TOOLCHAIN_NEXT = "apps__web>@cloudflare/next-on-pages>next>postcss";
const POSTCSS_DIRECT = "apps__web>next>postcss";
const UUID = "apps__scraper>node-cron>uuid";

const adv = (severity, paths, id = "GHSA-test", module_name = "pkg") => ({
  severity,
  github_advisory_id: id,
  module_name,
  findings: [{ version: "1.0.0", paths }],
});

test("a path through the Cloudflare build toolchain is toolchain-only", () => {
  assert.equal(isToolchainPath(BASIC_FTP), true);
  assert.equal(isToolchainPath(BUSBOY), true);
  assert.equal(isToolchainPath(BRACES), true);
  assert.equal(isToolchainPath("apps__web>@cloudflare/next-on-pages"), true);
});

// next-on-pages also lists `next` as a dependency, but next is the site's
// runtime — a path through it is runtime even though it starts in the toolchain.
test("a path through next / react under next-on-pages is runtime", () => {
  assert.equal(isToolchainPath(POSTCSS_VIA_TOOLCHAIN_NEXT), false);
  assert.equal(isToolchainPath("apps__web>@cloudflare/next-on-pages>react>loose-envify"), false);
  assert.equal(isToolchainPath("apps__web>@cloudflare/next-on-pages>react-dom>scheduler"), false);
});

test("a path outside the toolchain is runtime", () => {
  assert.equal(isToolchainPath(POSTCSS_DIRECT), false);
  assert.equal(isToolchainPath(UUID), false);
  // a package merely NAMED like the toolchain elsewhere does not count
  assert.equal(isToolchainPath("apps__web>my-next-on-pages-helper>x"), false);
});

test("an advisory is toolchain-only only if EVERY path is", () => {
  assert.equal(classifyAdvisory(adv("high", [BASIC_FTP])).scope, "toolchain");
  assert.equal(
    classifyAdvisory(adv("high", [POSTCSS_VIA_TOOLCHAIN_NEXT, POSTCSS_DIRECT])).scope,
    "runtime",
  );
  assert.equal(classifyAdvisory(adv("high", [BRACES, UUID])).scope, "runtime");
});

// No paths means we cannot prove it is build-only — fail safe.
test("an advisory with no paths is treated as runtime", () => {
  assert.equal(classifyAdvisory(adv("high", [])).scope, "runtime");
  assert.equal(classifyAdvisory({ severity: "high", findings: [] }).scope, "runtime");
});

test("runtime high or critical blocks; toolchain of any severity only warns", () => {
  const r = evaluateAudit({
    advisories: {
      1: adv("high", [BASIC_FTP], "GHSA-c475-qrg2-pj4r", "basic-ftp"),
      2: adv("critical", [BUSBOY], "GHSA-crit-tool", "@fastify/busboy"),
      3: adv("high", [POSTCSS_DIRECT], "GHSA-run-high", "postcss"),
      4: adv("critical", [UUID], "GHSA-run-crit", "uuid"),
      5: adv("moderate", [UUID], "GHSA-run-mod", "uuid"),
    },
  });
  assert.deepEqual(r.blocking.map((a) => a.id).sort(), ["GHSA-run-crit", "GHSA-run-high"]);
  assert.deepEqual(r.toolchain.map((a) => a.id).sort(), ["GHSA-c475-qrg2-pj4r", "GHSA-crit-tool"]);
  assert.deepEqual(
    r.otherRuntime.map((a) => a.id),
    ["GHSA-run-mod"],
  );
  assert.equal(r.ok, false);
});

test("only toolchain advisories → ok", () => {
  const r = evaluateAudit({
    advisories: { 1: adv("high", [BRACES]), 2: adv("critical", [BASIC_FTP]) },
  });
  assert.equal(r.ok, true);
  assert.equal(r.blocking.length, 0);
  assert.equal(r.toolchain.length, 2);
});

test("an empty or missing advisories map is ok", () => {
  assert.equal(evaluateAudit({ advisories: {} }).ok, true);
  assert.equal(evaluateAudit({}).ok, true);
});

// The audit endpoint can fail; JSON without an advisories map must not read as clean.
test("an error payload is not a clean result", () => {
  assert.throws(
    () => evaluateAudit({ error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE" } }),
    /audit failed/,
  );
  assert.throws(() => evaluateAudit(null), /audit failed/);
});
