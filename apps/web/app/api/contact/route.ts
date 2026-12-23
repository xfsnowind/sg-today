/**
 * POST /api/contact
 * JSON body: { name?, email, category, message }
 * Sends a categorised email to the admin via Resend.
 */

import { NextResponse } from "next/server";
import {
  isValidIssueCategory,
  labelForCategory,
  type ContactRequest,
} from "@/app/[locale]/contact/issue-categories";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { isValidEmail } from "@/lib/email-validation";
import { escapeHtml } from "@/lib/escape-html";
import type { ApiError, ApiOk } from "@/lib/api-answers";

export const runtime = "edge";

// Default sender; overridable via RESEND_FROM so a deploy can send from its
// verified domain instead of the Resend sandbox (round-5 DOC-1). Read at
// request time (below), not module load, so it picks up per-env config.
const FROM_EMAIL = "SG Today Contact <onboarding@resend.dev>";

export async function POST(request: Request): Promise<NextResponse<ApiOk | ApiError>> {
  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!apiKey || !adminEmail) {
    // Fail-closed (I1): no hardcoded personal fallback recipient.
    return NextResponse.json({ error: "Email service not configured" }, { status: 503 });
  }

  // H3: cap public submissions per IP to blunt Resend quota abuse / inbox flooding.
  if (!rateLimit(`contact:${clientIp(request)}`, 3, 60_000)) {
    return NextResponse.json({ error: "too many requests" }, { status: 429 });
  }

  let body: Partial<ContactRequest>;
  try {
    body = (await request.json()) as Partial<ContactRequest>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const email = body.email?.trim() ?? "";
  const message = body.message?.trim() ?? "";
  const category = body.category ?? "";
  const name = body.name?.trim() ?? "";

  if (!email) return NextResponse.json({ error: "email is required" }, { status: 400 });
  if (!isValidEmail(email)) return NextResponse.json({ error: "invalid email" }, { status: 400 });
  if (!message) return NextResponse.json({ error: "message is required" }, { status: 400 });
  // M3: bound the free-text fields. escapeHtml stops XSS but not volume — a cap
  // blunts multi-MB submissions that would burn the Resend quota / flood the inbox.
  if (message.length > 5000 || name.length > 500) {
    return NextResponse.json({ error: "field too long" }, { status: 400 });
  }
  if (!isValidIssueCategory(category)) {
    return NextResponse.json({ error: "invalid category" }, { status: 400 });
  }

  const categoryLabel = labelForCategory(category);

  const html = `
<p><strong>Issue type:</strong> ${escapeHtml(categoryLabel)} <code>(${escapeHtml(category)})</code></p>
<p><strong>From:</strong> ${escapeHtml(name || "Anonymous")} &lt;${escapeHtml(email)}&gt;</p>
<hr/>
<div style="white-space:pre-wrap">${escapeHtml(message)}</div>
`.trim();

  const payload = {
    from: process.env.RESEND_FROM ?? FROM_EMAIL,
    to: adminEmail,
    reply_to: email,
    subject: `[SG Today Contact / ${category}] ${categoryLabel}`,
    html,
  };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = (await res.text()).slice(0, 200);
    console.error(`[contact] Resend error ${res.status}: ${err}`);
    return NextResponse.json({ error: "Failed to send email" }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
