export interface ResendEmail {
  apiKey: string;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  text?: string;
  html?: string;
  /** `content` is base64. */
  attachments?: { filename: string; content: string }[];
  /** `fetch` has no limit of its own: without this a hung connection is waited for. */
  timeoutMs?: number;
}

/**
 * Sends one mail through the Resend API. Rejects when Resend is unreachable or
 * too slow. A refusal is a response that is not `ok`, for the caller to report.
 */
export function sendResendEmail(mail: ResendEmail, fetchImpl = fetch): Promise<Response> {
  // Called bare: Workers' fetch throws "Illegal invocation" with a `this`.
  return fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${mail.apiKey}`,
    },
    body: JSON.stringify({
      from: mail.from,
      to: mail.to,
      reply_to: mail.replyTo,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      attachments: mail.attachments,
    }),
    signal: mail.timeoutMs === undefined ? undefined : AbortSignal.timeout(mail.timeoutMs),
  });
}
