// Email digest service using Resend API
// Install: pnpm --filter @sg-today/scraper add resend

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "xfsnowind@gmail.com";

export interface ScrapeDigest {
  totalProcessed: number;
  autoResolved: { title: string; source: string; time: string; ruleSaved: boolean }[];
  needsReview: { title: string; source: string; rawText: string; confidence: number }[];
  newRules: number;
}

export async function sendScrapeDigest(digest: ScrapeDigest): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("[email] RESEND_API_KEY not set, skipping email");
    return;
  }

  const { autoResolved, needsReview, newRules, totalProcessed } = digest;
  if (autoResolved.length === 0 && needsReview.length === 0) return;

  const autoList = autoResolved
    .map(
      (e) =>
        `- "${e.title}" (${e.source}) -> ${e.time} ${e.ruleSaved ? "[rule saved]" : "[one-off]"}`,
    )
    .join("\n");

  const reviewList = needsReview
    .map(
      (e) =>
        `- "${e.title}" (${e.source}) — raw: "${e.rawText.slice(0, 60)}" (confidence: ${e.confidence})`,
    )
    .join("\n");

  const subject = `[SG Today] Scrape: ${totalProcessed} events, ${autoResolved.length} auto-fixed, ${needsReview.length} need review`;

  const body = `SG Today Scraper Report
========================

Total processed: ${totalProcessed}
Auto-resolved: ${autoResolved.length}
Needs review: ${needsReview.length}
New rules added: ${newRules}

${autoResolved.length > 0 ? `Auto-Resolved:\n${autoList}\n\n` : ""}${needsReview.length > 0 ? `Needs Manual Review:\n${reviewList}\n\nReview at: ${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/admin/review` : ""}`;

  try {
    // Use Resend API directly via fetch (avoids adding resend package dependency)
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: "SG Today <onboarding@resend.dev>",
        to: ADMIN_EMAIL,
        subject,
        text: body,
      }),
    });

    if (res.ok) {
      console.log(`[email] Digest sent to ${ADMIN_EMAIL}`);
    } else {
      console.error(`[email] Send failed: HTTP ${res.status}`);
    }
  } catch (err) {
    console.error(`[email] Error: ${err}`);
  }
}
