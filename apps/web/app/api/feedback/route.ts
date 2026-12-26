/**
 * POST /api/feedback
 * Accepts multipart/form-data: `FeedbackRequest`.
 * Sends email to admin via Resend with any attachments.
 */

import { NextResponse } from "next/server";
import { openAdminMailbox, sendAdminEmail } from "@/lib/admin-email";
import { isValidEmail } from "@/lib/email-validation";
import { escapeHtml, safeFilename } from "@/lib/escape-html";
import type { ApiError, ApiOk } from "@/lib/api-answers";
import { MAX_FILE_MB, readFeedback } from "@/lib/forms/feedback";

export const runtime = "edge";

const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024; // 30 MB total (Resend limit: 40 MB)

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function POST(request: Request): Promise<NextResponse<ApiOk | ApiError>> {
  const mailbox = openAdminMailbox(request, "feedback", 3);
  if (mailbox instanceof NextResponse) return mailbox;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const sent = readFeedback(formData);
  const { name, email, message, files } = sent;
  const subject = sent.subject || "Feedback from SG Today";

  if (!email || !message) {
    return NextResponse.json({ error: "email and message are required" }, { status: 400 });
  }
  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "invalid email" }, { status: 400 });
  }
  // STAB-3 (round-7): bound the free-text fields like contact/report-event
  // (M3) — otherwise a single submission can carry a multi-MB text field into
  // the Resend HTML email under only the 30MB multipart budget.
  if (message.length > 5000 || name.length > 500 || subject.length > 500) {
    return NextResponse.json({ error: "field too long" }, { status: 400 });
  }

  // Collect and validate uploaded files
  const validFiles: File[] = [];
  let totalBytes = 0;

  for (const file of files) {
    if (!file.size) continue;
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: `File "${file.name}" exceeds ${MAX_FILE_MB} MB limit` },
        { status: 400 },
      );
    }
    totalBytes += file.size;
    if (totalBytes > MAX_TOTAL_BYTES) {
      return NextResponse.json({ error: "Total attachments exceed 30 MB" }, { status: 400 });
    }
    validFiles.push(file);
  }

  // Build Resend attachments
  const attachments = await Promise.all(
    validFiles.map(async (f) => ({
      // L2: the upload name is user-controlled — reduce to a safe basename so a
      // path/RTL-override/control-char name can't disguise itself in the inbox.
      filename: safeFilename(f.name),
      content: await fileToBase64(f),
    })),
  );

  // M1: escape all user-controlled fields before interpolating into the admin
  // HTML email. Previously name/email/subject were injected raw, letting a
  // submitter plant arbitrary HTML (phishing links) in the admin's inbox.
  const htmlBody = `
<p><strong>From:</strong> ${escapeHtml(name || "Anonymous")} &lt;${escapeHtml(email)}&gt;</p>
<p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
<hr/>
<div style="white-space:pre-wrap">${escapeHtml(message)}</div>
${attachments.length > 0 ? `<hr/><p><em>${attachments.length} attachment(s) included.</em></p>` : ""}
`.trim();

  return sendAdminEmail(mailbox, {
    from: "SG Today Feedback <onboarding@resend.dev>",
    replyTo: email,
    subject: `[SG Today Feedback] ${subject}`,
    html: htmlBody,
    attachments: attachments.length > 0 ? attachments : undefined,
  });
}
