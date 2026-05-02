// Email digest service using Resend API
// Install: pnpm --filter @sg-today/scraper add resend

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? "xfsnowind@gmail.com";

const LIST_LIMIT = 10;

export interface AutoResolvedItem {
  title: string;
  source: string;
  time: string;
  ruleSaved: boolean;
  ruleSaveError?: string;
}

export interface NeedsReviewItem {
  title: string;
  source: string;
  rawText: string;
  confidence: number;
}

export interface CategoryFixItem {
  title: string;
  source: string;
  oldCategory: string[];
  newCategory: string[];
  ruleSaved?: boolean;
  ruleSaveError?: string;
}

export interface PriceFixItem {
  title: string;
  source: string;
  oldPrice: { min: number | null; max: number | null; isFree: boolean };
  newPrice: { min: number; max: number; currency: string };
  ruleSaved?: boolean;
  ruleSaveError?: string;
}

export interface RuleSaveFailure {
  source: string;
  patternName: string;
  field: "date" | "category" | "price";
  errorMessage: string;
  errorDetails?: string;
}

export interface ScrapeDigest {
  totalProcessed: number;
  date: {
    autoResolved: AutoResolvedItem[];
    needsReview: NeedsReviewItem[];
    rulesSaved: number;
    /** Total active rows in date_format_rules at end of run (issue #8 metric). */
    activeRuleCount?: number;
    /** Distinct sources covering those active rules. */
    activeSourceCount?: number;
  };
  category: {
    fixed: CategoryFixItem[];
    rulesSaved: number;
  };
  price: {
    fixed: PriceFixItem[];
    rulesSaved: number;
  };
  ruleSaveFailures: RuleSaveFailure[];
}

function truncate<T>(items: T[], render: (x: T) => string): string {
  const head = items.slice(0, LIST_LIMIT).map(render).join("\n");
  const remainder = items.length - LIST_LIMIT;
  return remainder > 0 ? `${head}\n- ... and ${remainder} more` : head;
}

function renderDateSection(date: ScrapeDigest["date"]): string {
  const lines: string[] = [
    "──── Date / Time ────",
    `Auto-resolved: ${date.autoResolved.length}`,
    `Needs review:  ${date.needsReview.length}`,
    `Rules saved:   ${date.rulesSaved}`,
  ];

  if (date.activeRuleCount !== undefined) {
    lines.push(
      `Active rules in DB: ${date.activeRuleCount} across ${date.activeSourceCount ?? 0} sources`,
    );
  }

  if (date.autoResolved.length > 0) {
    lines.push("", "Auto-Resolved:");
    lines.push(
      truncate(
        date.autoResolved,
        (e) =>
          `- "${e.title}" (${e.source}) -> ${e.time} ${e.ruleSaved ? "[rule saved]" : "[one-off]"}`,
      ),
    );
  }

  if (date.needsReview.length > 0) {
    lines.push("", "Needs Manual Review:");
    lines.push(
      truncate(
        date.needsReview,
        (e) =>
          `- "${e.title}" (${e.source}) confidence ${e.confidence}, raw="${e.rawText.slice(0, 60)}"`,
      ),
    );
    const reviewUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/admin/review`;
    lines.push("", `Review at: ${reviewUrl}`);
  }

  return lines.join("\n");
}

function renderCategorySection(category: ScrapeDigest["category"]): string {
  const lines: string[] = [
    "──── Category ────",
    `Events reclassified: ${category.fixed.length}`,
    `Rules saved:         ${category.rulesSaved}`,
  ];

  if (category.fixed.length > 0) {
    lines.push("");
    lines.push(
      truncate(
        category.fixed,
        (e) =>
          `- "${e.title}" (${e.source}) [${e.oldCategory.join(", ")}] -> [${e.newCategory.join(", ")}]`,
      ),
    );
  }

  return lines.join("\n");
}

function renderPriceSection(price: ScrapeDigest["price"]): string {
  const lines: string[] = [
    "──── Price ────",
    `Events corrected: ${price.fixed.length}`,
    `Rules saved:      ${price.rulesSaved}`,
  ];

  if (price.fixed.length === 0) {
    lines.push("", "(no price autofix yet — see issue #6)");
  } else {
    lines.push("");
    lines.push(
      truncate(price.fixed, (e) => {
        const oldStr = e.oldPrice.isFree
          ? "free"
          : `$${e.oldPrice.min ?? "?"}-$${e.oldPrice.max ?? "?"}`;
        const newStr = `${e.newPrice.currency} ${e.newPrice.min}-${e.newPrice.max}`;
        return `- "${e.title}" (${e.source}) ${oldStr} -> ${newStr}`;
      }),
    );
  }

  return lines.join("\n");
}

function renderFailuresSection(failures: ScrapeDigest["ruleSaveFailures"]): string | null {
  if (failures.length === 0) return null;
  const lines = [`──── ⚠️ Rule Save Failures (${failures.length}) ────`];
  for (const f of failures) {
    lines.push(`- ${f.source} / ${f.patternName} / ${f.field}`);
    lines.push(`  Error: ${f.errorMessage}`);
    if (f.errorDetails) lines.push(`  Details: ${f.errorDetails}`);
  }
  return lines.join("\n");
}

export async function sendScrapeDigest(digest: ScrapeDigest): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("[email] RESEND_API_KEY not set, skipping email");
    return;
  }

  const { totalProcessed, date, category, price, ruleSaveFailures } = digest;

  // Skip when nothing happened anywhere — avoids sending empty emails on
  // healthy runs that found no failures and triggered no autofixes.
  const hasContent =
    date.autoResolved.length > 0 ||
    date.needsReview.length > 0 ||
    category.fixed.length > 0 ||
    price.fixed.length > 0 ||
    ruleSaveFailures.length > 0;
  if (!hasContent) return;

  const subject = `[SG Today] Scrape: ${totalProcessed} events, ${date.autoResolved.length} auto-fixed, ${date.needsReview.length} need review`;

  const sections: string[] = [
    "SG Today Scraper Report",
    "========================",
    `Total processed: ${totalProcessed}`,
    "",
    renderDateSection(date),
    "",
    renderCategorySection(category),
    "",
    renderPriceSection(price),
  ];

  const failuresSection = renderFailuresSection(ruleSaveFailures);
  if (failuresSection) {
    sections.push("", failuresSection);
  }

  const body = sections.join("\n");

  try {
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
