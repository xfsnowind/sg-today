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
import { openAdminMailbox, sendAdminEmail } from "@/lib/admin-email";
import { isValidEmail } from "@/lib/email-validation";
import { escapeHtml } from "@/lib/escape-html";
import type { ApiError, ApiOk } from "@/lib/api-answers";

export const runtime = "edge";

export async function POST(request: Request): Promise<NextResponse<ApiOk | ApiError>> {
  const mailbox = openAdminMailbox(request, "contact", 3);
  if (mailbox instanceof NextResponse) return mailbox;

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

  return sendAdminEmail(mailbox, {
    from: "SG Today Contact <onboarding@resend.dev>",
    replyTo: email,
    subject: `[SG Today Contact / ${category}] ${categoryLabel}`,
    html,
  });
}
