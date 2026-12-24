import { describe, it, expect } from "vitest";
import { groupPageVerdict } from "../../src/social/fb-page-state.js";

const page = (s: Partial<{ joined: boolean; loginForm: boolean; joinButton: boolean }>) => ({
  joined: false,
  loginForm: false,
  joinButton: false,
  ...s,
});

describe("groupPageVerdict", () => {
  it("lets a joined group page through", () => {
    expect(groupPageVerdict(page({ joined: true }))).toEqual({ kind: "ok" });
  });

  // 2026-11-19, #6 Kidlander: Chrome had been logged out of Facebook. The group
  // page showed the "See more on Facebook" login form over a "Join Group"
  // button, and the run recorded "the Page is not a member of this group" — a
  // permanent failure for a post that was never sent and was safe to retry.
  it("holds, not fails, when Facebook is logged out — even with Join Group behind the form", () => {
    const v = groupPageVerdict(page({ loginForm: true, joinButton: true }));
    expect(v.kind).toBe("hold");
    expect(v.kind === "hold" && v.reason).toMatch(/logged out/i);
  });

  it("fails when the Page is logged in but shows Join Group", () => {
    const v = groupPageVerdict(page({ joinButton: true }));
    expect(v.kind).toBe("fail");
    expect(v.kind === "fail" && v.reason).toMatch(/not a member/i);
  });

  // 2026-11-05, #13: right after the Mac woke the page took long to render and
  // showed neither button yet. Say what was seen instead of guessing membership.
  it("fails with what it saw when the page shows neither Joined nor Join Group", () => {
    const v = groupPageVerdict(page({}));
    expect(v.kind).toBe("fail");
    expect(v.kind === "fail" && v.reason).toMatch(/never showed 'Joined'/);
    expect(v.kind === "fail" && v.reason).not.toMatch(/not a member/i);
  });
});
