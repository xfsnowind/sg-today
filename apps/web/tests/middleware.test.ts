// @vitest-environment node
/**
 * apps/web/middleware.ts: the consent default cookie by visitor country, and
 * the /<locale>/admin redirect. Its Link, Vary and X-Robots-Tag headers and
 * the markdown rewrite are covered end to end (e2e/test10-link-headers,
 * e2e/test11-markdown-negotiation).
 *
 * The cookie decides whether GA4 starts with consent granted or denied: a
 * visitor from the EEA, the UK or Switzerland must start denied.
 *
 * next-intl's middleware stands in as a plain pass-through: its ESM build
 * imports `next/server` without an extension, which Node cannot resolve
 * outside the Next bundler. Locale routing is covered by e2e/test10-i18n.
 */
import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));

import { middleware } from "@/middleware";

function visit(path: string, headers: Record<string, string> = {}) {
  return middleware(new NextRequest(new URL(path, "https://sgtoday.sg"), { headers }));
}

const consentCookie = (res: Response) =>
  res.headers.getSetCookie().find((c) => c.startsWith("sg-consent-default="));

describe("consent default cookie", () => {
  it.each([
    ["DE", "denied"],
    ["FR", "denied"],
    ["GB", "denied"],
    ["CH", "denied"],
    ["NO", "denied"],
    ["SG", "granted"],
    ["US", "granted"],
    ["MY", "granted"],
  ])("a visitor from %s starts %s", (country, value) => {
    const cookie = consentCookie(visit("/", { "cf-ipcountry": country }));
    expect(cookie).toMatch(
      new RegExp(
        `^sg-consent-default=${value}; Path=/; Expires=[^;]+; Max-Age=604800; SameSite=lax$`,
      ),
    );
  });

  it("reads the country code in any case", () => {
    expect(consentCookie(visit("/", { "cf-ipcountry": "de" }))).toMatch(/=denied;/);
  });

  it("falls back to x-vercel-ip-country, and Cloudflare's header wins when both are set", () => {
    expect(consentCookie(visit("/", { "x-vercel-ip-country": "IT" }))).toMatch(/=denied;/);
    expect(
      consentCookie(visit("/", { "cf-ipcountry": "SG", "x-vercel-ip-country": "IT" })),
    ).toMatch(/=granted;/);
  });

  it("grants when no country is known", () => {
    expect(consentCookie(visit("/events"))).toMatch(/=granted;/);
  });

  it("is set on the Chinese pages too", () => {
    expect(consentCookie(visit("/zh", { "cf-ipcountry": "NL" }))).toMatch(/=denied;/);
  });
});

describe("/<locale>/admin", () => {
  it("308-redirects to the unlocalized admin path and keeps the query", () => {
    const res = visit("/zh/admin/runs?page=2&from=2026-12-01");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(
      "https://sgtoday.sg/admin/runs?page=2&from=2026-12-01",
    );
  });

  it("redirects the bare /zh/admin to /admin", () => {
    const res = visit("/zh/admin");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://sgtoday.sg/admin");
  });

  it("leaves a path that only starts with the word alone", () => {
    expect(visit("/zh/administrators").status).not.toBe(308);
  });
});
