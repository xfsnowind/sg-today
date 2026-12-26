/** Mail from the public forms (contact, feedback, report-event) to the admin. */
import { NextResponse } from "next/server";
import { sendResendEmail, type ResendEmail } from "@sg-today/integrations";
import type { ApiError, ApiOk } from "@/lib/api-answers";
import { clientIp, rateLimit } from "@/lib/rate-limit";

interface AdminMailbox {
  route: string;
  apiKey: string;
  to: string;
}

/**
 * The admin's mailbox, or the answer to a caller who may not write to it now.
 * A route asks before it reads the body, so a refused 30 MB upload is never read.
 */
export function openAdminMailbox(
  request: Request,
  route: string,
  requestsPerMinute: number,
): AdminMailbox | NextResponse<ApiError> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ADMIN_EMAIL;
  if (!apiKey || !to) {
    // Fail-closed (I1): no hardcoded personal fallback recipient.
    return NextResponse.json({ error: "Email service not configured" }, { status: 503 });
  }
  // H3: cap public submissions per IP to blunt Resend quota abuse / inbox flooding.
  if (!rateLimit(`${route}:${clientIp(request)}`, requestsPerMinute, 60_000)) {
    return NextResponse.json({ error: "too many requests" }, { status: 429 });
  }
  return { route, apiKey, to };
}

/**
 * Sends the mail and answers the form. `from` is the Resend sandbox sender.
 * RESEND_FROM replaces it, so a deploy can send from its verified domain
 * (round-5 DOC-1). It is read per request to pick up per-env config.
 */
export async function sendAdminEmail(
  { route, apiKey, to }: AdminMailbox,
  mail: Pick<ResendEmail, "from" | "replyTo" | "subject" | "html" | "attachments">,
  failure = "Failed to send email",
): Promise<NextResponse<ApiOk | ApiError>> {
  const from = process.env.RESEND_FROM ?? mail.from;
  let res: Response;
  try {
    res = await sendResendEmail({ ...mail, apiKey, to, from });
  } catch (err) {
    console.error(`[${route}] Resend not reached:`, err);
    return NextResponse.json({ error: failure }, { status: 502 });
  }
  if (!res.ok) {
    const err = (await res.text().catch(() => "")).slice(0, 200);
    console.error(`[${route}] Resend error ${res.status}: ${err}`);
    return NextResponse.json({ error: failure }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
