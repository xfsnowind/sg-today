import { sendScrapeDigest, type ScrapeDigest } from "../../src/lib/digest/email.js";

type Health = NonNullable<ScrapeDigest["health"]>;

/**
 * Send a digest whose only content is `health`, through the real Resend path
 * with `fetch` swapped for a recorder, and return the email as sent. The
 * caller's own `fetch` stub and env are put back afterwards, so a source test
 * that mocks `fetch` for its listing can still render what it recorded.
 */
export async function renderHealthDigest(
  health: Partial<Health>,
): Promise<{ subject: string; text: string; html: string }> {
  const saved = {
    fetch: globalThis.fetch,
    key: process.env.RESEND_API_KEY,
    to: process.env.ADMIN_EMAIL,
  };
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    bodies.push(init?.body ?? "");
    return { ok: true } as Response;
  }) as typeof fetch;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.ADMIN_EMAIL = "admin@example.com";
  try {
    await sendScrapeDigest({
      totalProcessed: 0,
      date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      health: {
        failedSources: [],
        zeroFoundSources: [],
        zeroStreaks: {},
        occurrenceFallbackHits: 0,
        ...health,
      },
    });
  } finally {
    globalThis.fetch = saved.fetch;
    restoreEnv("RESEND_API_KEY", saved.key);
    restoreEnv("ADMIN_EMAIL", saved.to);
  }
  if (bodies.length !== 1) throw new Error(`expected one digest send, got ${bodies.length}`);
  return JSON.parse(bodies[0]);
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
