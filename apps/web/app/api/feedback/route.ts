/**
 * POST /api/feedback
 * Accepts multipart/form-data with fields: name, email, subject, message, files[]
 * Sends email to admin via Resend with any attachments.
 */

import { NextResponse } from "next/server";

export const runtime = "edge";

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "xfsnowind@gmail.com";
const FROM_EMAIL = "SG Today Feedback <onboarding@resend.dev>";
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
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

export async function POST(request: Request) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Email service not configured" }, { status: 503 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const name = (formData.get("name") as string | null)?.trim() ?? "";
  const email = (formData.get("email") as string | null)?.trim() ?? "";
  const subject = (formData.get("subject") as string | null)?.trim() || "Feedback from SG Today";
  const message = (formData.get("message") as string | null)?.trim() ?? "";

  if (!email || !message) {
    return NextResponse.json({ error: "email and message are required" }, { status: 400 });
  }

  // Collect and validate uploaded files
  const rawFiles = formData.getAll("files") as File[];
  const validFiles: File[] = [];
  let totalBytes = 0;

  for (const file of rawFiles) {
    if (!file.size) continue;
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: `File "${file.name}" exceeds 10 MB limit` },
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
      filename: f.name,
      content: await fileToBase64(f),
    })),
  );

  const htmlBody = `
<p><strong>From:</strong> ${name || "Anonymous"} &lt;${email}&gt;</p>
<p><strong>Subject:</strong> ${subject}</p>
<hr/>
<div style="white-space:pre-wrap">${message.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>
${attachments.length > 0 ? `<hr/><p><em>${attachments.length} attachment(s) included.</em></p>` : ""}
`.trim();

  const payload: Record<string, unknown> = {
    from: FROM_EMAIL,
    to: ADMIN_EMAIL,
    reply_to: email,
    subject: `[SG Today Feedback] ${subject}`,
    html: htmlBody,
  };

  if (attachments.length > 0) {
    payload.attachments = attachments;
  }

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
    console.error(`[feedback] Resend error ${res.status}: ${err}`);
    return NextResponse.json({ error: "Failed to send email" }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
