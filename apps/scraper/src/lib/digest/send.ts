/** Sends the daily digest through the Resend API. The one part of the digest with side effects. */
import { renderHtml } from "./render-html.js";
import { renderSubject, renderText } from "./render-text.js";
import { buildDigestReport, type ScrapeDigest } from "./report.js";

interface DigestEnv {
  apiKey: string;
  to: string;
  from: string;
  siteUrl: string | undefined;
}

/**
 * Read at send time (not module load) with NO hardcoded recipient (round-8
 * R8-1): a personal-address default silently shipped digests — event data +
 * DeepSeek usage stats — to one inbox on any fork/misconfig. An unset
 * ADMIN_EMAIL skips the send with a warning, matching the fail-closed policy
 * the public web email routes use.
 */
function readDigestEnv(env: NodeJS.ProcessEnv): DigestEnv | { skip: string } {
  if (!env.RESEND_API_KEY) return { skip: "RESEND_API_KEY not set, skipping email" };
  if (!env.ADMIN_EMAIL) {
    return { skip: "ADMIN_EMAIL not set, skipping digest (no hardcoded fallback)" };
  }
  return {
    apiKey: env.RESEND_API_KEY,
    to: env.ADMIN_EMAIL,
    // L15: default remains the Resend sandbox sender for zero-config local
    // runs, but a verified domain sender can be set via RESEND_FROM so
    // production digests don't hit the sandbox's quota / spam filtering.
    from: env.RESEND_FROM ?? "SG Today <onboarding@resend.dev>",
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
  };
}

export async function sendScrapeDigest(digest: ScrapeDigest, runLabel?: string): Promise<void> {
  const env = readDigestEnv(process.env);
  if ("skip" in env) {
    console.warn(`[email] ${env.skip}`);
    return;
  }
  const report = buildDigestReport(digest, { runLabel, siteUrl: env.siteUrl });
  if (!report) return;

  // One clock for both parts, so "in 2 days" cannot differ between them.
  const now = new Date();
  const subject = renderSubject(report);
  // `html` is an ALTERNATIVE part, not a replacement: `text` is what terminal /
  // plain-text clients show, and the fallback if a client refuses the HTML.
  const text = renderText(report, now);
  const html = renderHtml(report, subject, now);

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.apiKey}`,
      },
      body: JSON.stringify({ from: env.from, to: env.to, subject, text, html }),
      // L3: the digest is the last step of the scrape; undici fetch has no
      // default timeout, so a hung Resend connection would stall the run (and
      // the dedup step after it) until the CI wall-clock kills it. Bound it —
      // the catch below handles the reject.
      signal: AbortSignal.timeout(10_000),
    });

    if (res.ok) {
      console.log(`[email] Digest sent to ${env.to}`);
    } else {
      console.error(`[email] Send failed: HTTP ${res.status}`);
    }
  } catch (err) {
    console.error(`[email] Error: ${err}`);
  }
}
