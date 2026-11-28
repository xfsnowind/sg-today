/**
 * What a Facebook group page says before the publisher opens its composer,
 * and what the run should do about it.
 *
 * 2026-11-19, #6 Kidlander: Chrome had been logged out of Facebook. The page
 * showed a login form over a "Join Group" button, and the only check was "is
 * there a Joined button?" — so the run recorded a permanent "the Page is not a
 * member of this group" for a post that was never sent and was safe to retry.
 * A login wall is a HOLD: nothing is recorded, a notification says to log back
 * in, and the next run posts it.
 */

/** What the browser sees on the group page (GROUP_PAGE_SNAPSHOT_JS). */
export interface GroupPageSnapshot {
  /** A "Joined" button: the acting identity is a member. */
  joined: boolean;
  /** A password field: Facebook is logged out in this Chrome. */
  loginForm: boolean;
  /** A "Join group" button: the identity is not a member. */
  joinButton: boolean;
}

export type GroupPageVerdict =
  | { kind: "ok" }
  /** Nothing was sent and retrying is safe: record nothing, try again next run. */
  | { kind: "hold"; reason: string }
  /** Retrying would hit the same wall: record a failure. */
  | { kind: "fail"; reason: string };

/** Evaluated in the group tab; returns a JSON GroupPageSnapshot. */
export const GROUP_PAGE_SNAPSHOT_JS = `(()=>{const b=[...document.querySelectorAll("[role=button]")].map(x=>(x.innerText||"").trim());return JSON.stringify({joined:b.some(t=>/^Joined$/.test(t)),loginForm:!!document.querySelector("input[name=pass],input[type=password]"),joinButton:b.some(t=>/^Join group$/i.test(t))})})()`;

export function groupPageVerdict(s: GroupPageSnapshot): GroupPageVerdict {
  if (s.joined) return { kind: "ok" };
  // Checked before joinButton: a logged-out public group shows "Join Group" too.
  if (s.loginForm)
    return {
      kind: "hold",
      reason: "Facebook is logged out in Chrome (the group page shows a login form): log back in",
    };
  if (s.joinButton)
    return {
      kind: "fail",
      reason: "the Page is not a member of this group (it shows 'Join group')",
    };
  return {
    kind: "fail",
    reason: "the group page never showed 'Joined' (it may not have finished loading)",
  };
}
