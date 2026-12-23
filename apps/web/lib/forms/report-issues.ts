/**
 * What the report form (`components/report-modal.tsx`) posts to
 * /api/report-event, and the check the route runs on it.
 */

/** The issues a reader can pick. `label` is for the mail, `labelKey` for the form. */
export const REPORT_ISSUES = [
  { id: "wrong_date", label: "Wrong date", labelKey: "wrongDate", icon: "📅" },
  { id: "wrong_time", label: "Wrong time", labelKey: "wrongTime", icon: "🕐" },
  { id: "wrong_venue", label: "Wrong venue", labelKey: "wrongVenue", icon: "📍" },
  { id: "wrong_price", label: "Wrong price", labelKey: "wrongPrice", icon: "💰" },
  { id: "cancelled", label: "Event cancelled", labelKey: "cancelled", icon: "🚫" },
  { id: "sold_out", label: "Already sold out", labelKey: "soldOutOption", icon: "🎟️" },
  { id: "other", label: "Other issue", labelKey: "other", icon: "💬" },
] as const;

export type ReportIssueId = (typeof REPORT_ISSUES)[number]["id"];

const LABELS: Record<string, string> = Object.fromEntries(
  REPORT_ISSUES.map(({ id, label }) => [id, label]),
);

/** An id the form does not offer is its own label. */
export function reportIssueLabel(id: string): string {
  return LABELS[id] ?? id;
}

export interface ReportPayload {
  event_id: string;
  event_title: string;
  event_source: string;
  event_source_url: string | null;
  event_start_time: string;
  event_end_time: string | null;
  event_venue: string | null;
  /** The form sends `ReportIssueId`s. The route takes any id. */
  issues: string[];
  details: string | null;
}

/**
 * Checks that the id, the title and an issue are there and that no field is too
 * long. The payload is otherwise as sent: another field can be missing, and a
 * number in place of a text passes. The route throws on some of those while it
 * writes the mail.
 */
export function parseReportPayload(
  raw: unknown,
): { ok: true; payload: ReportPayload } | { ok: false; error: string } {
  const body = raw as ReportPayload;
  if (!body.event_id || !body.event_title || !body.issues?.length) {
    return { ok: false, error: "Missing required fields" };
  }

  // M3: bound every user-influenced field. escapeHtml stops XSS but not volume;
  // without a cap a script could POST multi-MB bodies within the rate window,
  // burning the Resend quota and flooding the admin inbox.
  const tooLong =
    (body.details?.length ?? 0) > 5000 ||
    (body.event_title?.length ?? 0) > 500 ||
    (body.event_venue?.length ?? 0) > 500 ||
    (body.event_source?.length ?? 0) > 200 ||
    (body.event_source_url?.length ?? 0) > 2000 ||
    (body.event_id?.length ?? 0) > 200 ||
    body.issues.length > 20;
  if (tooLong) return { ok: false, error: "Field too long" };

  return { ok: true, payload: body };
}
