/**
 * POST /api/report-event
 * Accepts JSON with event info and reported issues.
 * Sends a structured email to admin via Resend.
 */

import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { escapeHtml, httpUrlOrNull } from "@/lib/escape-html";

export const runtime = "edge";

// Default sender; overridable via RESEND_FROM (round-5 DOC-1), read at request
// time below.
const FROM_EMAIL = "SG Today Reports <onboarding@resend.dev>";

const ISSUE_LABELS: Record<string, string> = {
  wrong_date: "Wrong date",
  wrong_time: "Wrong time",
  wrong_venue: "Wrong venue",
  wrong_price: "Wrong price",
  cancelled: "Event cancelled",
  sold_out: "Already sold out",
  other: "Other issue",
};

interface ReportPayload {
  event_id: string;
  event_title: string;
  event_source: string;
  event_source_url: string | null;
  event_start_time: string;
  event_end_time: string | null;
  event_venue: string | null;
  issues: string[];
  details: string | null;
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-SG", {
      timeZone: "Asia/Singapore",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return iso;
  }
}

export async function POST(request: Request) {
  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!apiKey || !adminEmail) {
    // Fail-closed (I1): no hardcoded personal fallback recipient.
    return NextResponse.json({ error: "Email service not configured" }, { status: 503 });
  }

  // H3: cap public report submissions per IP.
  if (!rateLimit(`report-event:${clientIp(request)}`, 5, 60_000)) {
    return NextResponse.json({ error: "too many requests" }, { status: 429 });
  }

  let body: ReportPayload;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body.event_id || !body.event_title || !body.issues?.length) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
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
  if (tooLong) {
    return NextResponse.json({ error: "Field too long" }, { status: 400 });
  }

  const issueLabels = body.issues.map((id) => ISSUE_LABELS[id] ?? id).join(", ");

  const issueBadges = body.issues
    .map((id) => {
      const label = ISSUE_LABELS[id] ?? id;
      return `<span style="display:inline-block;padding:3px 10px;margin:2px 4px 2px 0;border-radius:20px;font-size:13px;font-weight:600;background:#fff3ed;color:#ff6b35">${escapeHtml(label)}</span>`;
    })
    .join("");

  // Only render a link for an http(s) URL (M1): a scraped source_url carrying
  // `javascript:`/`data:` must never become an href, and escapeHtml now escapes
  // quotes so the value can't break out of the href attribute.
  const safeUrl = httpUrlOrNull(body.event_source_url);
  const sourceLink = safeUrl
    ? `<a href="${escapeHtml(safeUrl)}" style="color:#ff6b35;text-decoration:underline">${escapeHtml(safeUrl)}</a>`
    : body.event_source_url
      ? escapeHtml(body.event_source_url)
      : "N/A";

  const htmlBody = `
<div style="font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;max-width:560px;margin:0 auto;padding:20px">
  <div style="background:#fff8f5;border:1px solid #ffe0cc;border-radius:12px;padding:20px">
    <h2 style="margin:0 0 4px;font-size:18px;color:#1a1a1a">Event Issue Report</h2>
    <p style="margin:0 0 16px;font-size:13px;color:#a0a0a8">A user reported a problem with this event</p>

    <div style="background:white;border:1px solid #f0f0f0;border-radius:10px;padding:16px;margin-bottom:16px">
      <p style="margin:0 0 6px;font-size:16px;font-weight:700;color:#1a1a1a">${escapeHtml(body.event_title)}</p>
      <table style="font-size:13px;color:#64646e;border-collapse:collapse">
        <tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">Source</td><td>${escapeHtml(body.event_source)}</td></tr>
        <tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">Start</td><td>${formatDate(body.event_start_time)}</td></tr>
        ${body.event_end_time ? `<tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">End</td><td>${formatDate(body.event_end_time)}</td></tr>` : ""}
        ${body.event_venue ? `<tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">Venue</td><td>${escapeHtml(body.event_venue)}</td></tr>` : ""}
        <tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">URL</td><td style="word-break:break-all">${sourceLink}</td></tr>
        <tr><td style="padding:2px 12px 2px 0;font-weight:600;color:#a0a0a8">ID</td><td style="font-family:monospace;font-size:11px">${escapeHtml(body.event_id)}</td></tr>
      </table>
    </div>

    <div style="margin-bottom:16px">
      <p style="margin:0 0 8px;font-size:13px;font-weight:600;color:#1a1a1a;text-transform:uppercase;letter-spacing:0.5px">Reported Issues</p>
      <div>${issueBadges}</div>
    </div>

    ${
      body.details
        ? `<div style="background:white;border:1px solid #f0f0f0;border-radius:10px;padding:14px;margin-bottom:16px">
      <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#1a1a1a">User Details</p>
      <p style="margin:0;font-size:14px;color:#64646e;white-space:pre-wrap">${escapeHtml(body.details)}</p>
    </div>`
        : ""
    }

    <p style="margin:0;font-size:11px;color:#a0a0a8">Reported at ${new Date().toLocaleString("en-SG", { timeZone: "Asia/Singapore" })}</p>
  </div>
</div>
`.trim();

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM ?? FROM_EMAIL,
      to: adminEmail,
      subject: `[Event Report] ${issueLabels} — ${body.event_title}`,
      html: htmlBody,
    }),
  });

  if (!res.ok) {
    const err = (await res.text()).slice(0, 200);
    console.error(`[report-event] Resend error ${res.status}: ${err}`);
    return NextResponse.json({ error: "Failed to send report" }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
