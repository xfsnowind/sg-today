import { describe, it, expect, beforeEach } from "vitest";
import { deriveConsentState, COOKIE_DEFAULT_KEY, NOTICE_STORAGE_KEY } from "@/lib/consent-state";

function setCookie(name: string, value: string | null) {
  if (value === null) {
    document.cookie = `${name}=; Max-Age=0; path=/`;
    return;
  }
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/`;
}

describe("deriveConsentState", () => {
  beforeEach(() => {
    localStorage.clear();
    setCookie(COOKIE_DEFAULT_KEY, null);
  });

  it("returns 'default_granted' for RoW visitor before dismissal", () => {
    setCookie(COOKIE_DEFAULT_KEY, "granted");
    expect(deriveConsentState()).toBe("default_granted");
  });

  it("returns 'default_denied' for EU/UK visitor before dismissal", () => {
    setCookie(COOKIE_DEFAULT_KEY, "denied");
    expect(deriveConsentState()).toBe("default_denied");
  });

  it("returns 'upgraded' when EU/UK visitor has dismissed the notice (the canonical upgrade)", () => {
    setCookie(COOKIE_DEFAULT_KEY, "denied");
    localStorage.setItem(NOTICE_STORAGE_KEY, "dismissed");
    expect(deriveConsentState()).toBe("upgraded");
  });

  it("returns 'upgraded' when RoW visitor has dismissed the notice", () => {
    setCookie(COOKIE_DEFAULT_KEY, "granted");
    localStorage.setItem(NOTICE_STORAGE_KEY, "dismissed");
    expect(deriveConsentState()).toBe("upgraded");
  });

  it("returns 'unknown' when neither cookie nor dismissal is present", () => {
    expect(deriveConsentState()).toBe("unknown");
  });

  it("ignores non-'dismissed' values in localStorage", () => {
    setCookie(COOKIE_DEFAULT_KEY, "granted");
    localStorage.setItem(NOTICE_STORAGE_KEY, "something-else");
    expect(deriveConsentState()).toBe("default_granted");
  });
});
