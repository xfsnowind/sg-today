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

const LABELS = new Map<string, string>(REPORT_ISSUES.map(({ id, label }) => [id, label]));

/** An id the form does not offer is its own label. */
export function reportIssueLabel(id: string): string {
  return LABELS.get(id) ?? id;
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

const isText = (v: unknown) => typeof v === "string";
const isTextOrNone = (v: unknown) => v == null || isText(v);
/** A timestamp as the database and the sessions write it. `Date.parse` alone reads "room 12" too. */
const isDate = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v));

/** Whether every field has the type `ReportPayload` gives it. Anyone can post to the route. */
function hasReportShape(body: ReportPayload): boolean {
  return (
    isText(body.event_id) &&
    isText(body.event_title) &&
    isText(body.event_source) &&
    isTextOrNone(body.event_source_url) &&
    isDate(body.event_start_time) &&
    (!body.event_end_time || isDate(body.event_end_time)) &&
    isTextOrNone(body.event_venue) &&
    isTextOrNone(body.details) &&
    Array.isArray(body.issues) &&
    body.issues.every(isText)
  );
}

/**
 * Checks that the id, the title and an issue are there, that no field is too
 * long, and that each has its type, so the route can write the mail without
 * looking again.
 */
export function parseReportPayload(
  raw: unknown,
): { ok: true; payload: ReportPayload } | { ok: false; error: string } {
  const body = raw as ReportPayload | null;
  if (!body?.event_id || !body.event_title || !body.issues?.length) {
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
    body.issues.length > 20 ||
    (Array.isArray(body.issues) && body.issues.some((id) => id?.length > 200));
  if (tooLong) return { ok: false, error: "Field too long" };
  if (!hasReportShape(body)) return { ok: false, error: "Invalid field" };

  return { ok: true, payload: body };
}
