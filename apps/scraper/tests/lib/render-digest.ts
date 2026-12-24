import { sendScrapeDigest } from "../../src/lib/digest/send.js";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";

type Health = NonNullable<ScrapeDigest["health"]>;

export interface SentDigest {
  subject: string;
  text: string;
  html: string;
}

/** One digest to send: every part it leaves out is empty. */
export interface DigestRun {
  digest: Omit<Partial<ScrapeDigest>, "health"> & { health?: Partial<Health> };
  runLabel?: string;
  /** Environment variables for the send, e.g. `NEXT_PUBLIC_SITE_URL`. */
  env?: Record<string, string>;
}

/**
 * Send a digest through the real Resend path with `fetch` swapped for a
 * recorder, and return the email as sent, or null when none was. The caller's
 * own `fetch` stub and env are put back afterwards, so a source test that mocks
 * `fetch` for its listing can still render what it recorded.
 */
export async function renderDigest({
  digest,
  runLabel,
  env,
}: DigestRun): Promise<SentDigest | null> {
  const vars: Record<string, string | undefined> = {
    RESEND_API_KEY: "re_test_key",
    ADMIN_EMAIL: "admin@example.com",
    NEXT_PUBLIC_SITE_URL: undefined,
    ...env,
  };
  const savedFetch = globalThis.fetch;
  const savedEnv = Object.keys(vars).map((name) => [name, process.env[name]] as const);
  const bodies: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    bodies.push(init?.body ?? "");
    return { ok: true } as Response;
  }) as typeof fetch;
  for (const [name, value] of Object.entries(vars)) setEnv(name, value);
  const { health, ...rest } = digest;
  try {
    await sendScrapeDigest(
      {
        totalProcessed: 0,
        date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        category: { fixed: [], rulesSaved: 0 },
        price: { fixed: [], rulesSaved: 0 },
        ruleSaveFailures: [],
        ...rest,
        ...(health && {
          health: {
            failedSources: [],
            zeroFoundSources: [],
            zeroStreaks: {},
            occurrenceFallbackHits: 0,
            ...health,
          },
        }),
      },
      runLabel,
    );
  } finally {
    globalThis.fetch = savedFetch;
    for (const [name, value] of savedEnv) setEnv(name, value);
  }
  if (bodies.length > 1) throw new Error(`expected one digest send, got ${bodies.length}`);
  return bodies.length === 0 ? null : JSON.parse(bodies[0]);
}

/** Send a digest whose only content is `health`, and return the email as sent. */
export async function renderHealthDigest(health: Partial<Health>): Promise<SentDigest> {
  const sent = await renderDigest({ digest: { health } });
  if (!sent) throw new Error("expected one digest send, got 0");
  return sent;
}

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
