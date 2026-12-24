/**
 * "Ticket releases in the next 7 days" for the daily digest (#61).
 *
 * 🚨 THE PAYOFF OF THE WHOLE ISSUE, and the one part that only became possible
 * now. #60 could not have built this: SISTIC lists an event only AFTER its
 * sale opens, so 0 of 108 measured rows carried a future release time and the
 * section would have been permanently empty. thekallang publishes ladders
 * BEFORE tickets open — Bruno Mars' presale is a live example — so there is
 * finally something to alert on.
 *
 * A 7-DAY WINDOW rather than all future releases. The digest is a daily
 * operational email and this section's job is "act this week". Releases sit a
 * median 80 days out, so an unbounded list would be mostly things nobody can
 * act on and would bury the few that matter — the dilution
 * `expectedEmptySources` exists to prevent elsewhere in this digest.
 *
 * EMPTY RENDERS NOTHING. Most days nothing releases within a week (only 2 of
 * 34 live pages carry a future release at all), and a section that always
 * appeared would read as background noise within days and stop being read —
 * exactly the "day 1 and day 60 render the same line" failure CLAUDE.md rule 3
 * describes.
 *
 * 🚨 NO SUPABASE IMPORT HERE, deliberately. `render-text.ts` and `render-html.ts` import this module,
 * and `lib/store/supabase.ts` THROWS at import time when the service-role env vars
 * are absent — so pulling the client in here broke every existing email test
 * at module load. The query lives in `upcoming-releases-query.ts`, which only
 * the orchestrator imports.
 */
import type { OnSaleTier } from "@sg-today/types";
import { SGT } from "../dates/sgt-time.js";

/** The digest's action horizon. */
export const UPCOMING_RELEASE_DAYS = 7;

export interface UpcomingRelease {
  title: string;
  source: string;
  on_sale_at: string;
  on_sale_tiers: OnSaleTier[] | null;
}

/** What the digest knows of them: the rows, or why they could not be read. */
export type UpcomingReleases = UpcomingRelease[] | { readError: string };

const unreadLine = ({ readError }: { readError: string }) =>
  `Could not be read from the events table (${readError})`;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** SGT wall clock for an instant — the operator and the audience are both here. */
function sgtWallClock(iso: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SGT,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${parts} SGT`;
}

/** "today" / "tomorrow" / "in N days" — urgency without arithmetic. */
function relativeDays(iso: string, now: Date): string {
  const hours = (new Date(iso).getTime() - now.getTime()) / 3_600_000;
  if (hours < 24) return "today";
  const days = Math.round(hours / 24);
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

/**
 * The tier that is actually opening, when the ladder says.
 *
 * With several tiers, WHICH sale opens is the actionable detail — a
 * members-only presale is a different event from a general sale, and telling
 * an operator "tickets open Thursday" without saying which is half the fact.
 * Matched on the instant rather than by position, since the ladder is stored
 * in the order upstream printed it, not sorted. The two texts of one instant
 * differ: the column is read as "+00:00", the ladder holds ".000Z" (#846).
 */
function openingTier(row: UpcomingRelease): string | null {
  const opens = Date.parse(row.on_sale_at);
  const match = (row.on_sale_tiers ?? []).find(
    (t) => t.startsAt && Date.parse(t.startsAt) === opens,
  );
  return match?.label ?? null;
}

/**
 * The HTML list for the section, or null when there is nothing to report.
 * The heading is not part of it: `render-html.ts` draws every section's
 * title bar itself, from the text section's ruled heading.
 *
 * Titles are escaped: they are upstream text and this is HTML email.
 */
export function renderUpcomingReleases(rows: UpcomingReleases, now: Date): string | null {
  if ("readError" in rows) return `<p style="margin:0">${esc(unreadLine(rows))}</p>`;
  if (rows.length === 0) return null;

  const lines = rows.map((r) => {
    const tier = openingTier(r);
    const what = tier ? `${esc(tier)} — ` : "";
    return (
      `<li style="margin:0 0 6px"><strong>${esc(r.title)}</strong> ` +
      `<span style="color:#57606a">(${esc(r.source)})</span><br>` +
      `${what}${sgtWallClock(r.on_sale_at)} · ${relativeDays(r.on_sale_at, now)}</li>`
    );
  });

  return `<ul style="margin:0;padding-left:20px">${lines.join("")}</ul>`;
}

/** The section's heading line, shared by the text part and the HTML title bar. */
export const UPCOMING_RELEASES_HEADING = `🎟 Ticket releases in the next ${UPCOMING_RELEASE_DAYS} days`;

/**
 * The same section for the digest's TEXT part: a ruled heading like every other
 * section, then one bullet per release. Plain text, so nothing is escaped.
 *
 * Until 2026-11-14 the HTML string above was pushed into the text sections, so
 * the text part carried raw tags and the HTML part escaped them into its
 * monospace block.
 */
export function renderUpcomingReleasesText(rows: UpcomingReleases, now: Date): string | null {
  const lines = [`──── ${UPCOMING_RELEASES_HEADING} ────`];
  if ("readError" in rows) return [...lines, unreadLine(rows)].join("\n");
  if (rows.length === 0) return null;
  for (const r of rows) {
    const tier = openingTier(r);
    lines.push(`• ${r.title} (${r.source})`);
    lines.push(
      `  ${tier ? `${tier} — ` : ""}${sgtWallClock(r.on_sale_at)} · ${relativeDays(r.on_sale_at, now)}`,
    );
  }
  return lines.join("\n");
}
