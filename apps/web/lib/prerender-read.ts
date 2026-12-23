/** Room for a database message. A gateway's error page is cut, addresses and all. */
const MAX_LOGGED = 200;

/**
 * For the `catch` around the reads of a prerendered page. The page is rendered
 * once and served until the next deploy, so in the build that is deployed a
 * failed read must not pass as "no events" (#567). `build:cf` sets the
 * variable: this throws, Next renders the page again
 * (`staticGenerationRetryCount` in next.config.ts), then stops the build and
 * names the page. In `next dev`, E2E and CI's build without a database it does
 * nothing, and the page keeps its empty list.
 *
 * The deploy's log is public, so of the error only its code and its message go
 * into it: `details` and `cause` name the host.
 */
export function stopDeployOnFailedRead(error: unknown): void {
  if (process.env.PRERENDER_READS_MUST_SUCCEED !== "1") return;
  const { code, message } = error as { code?: string; message?: string };
  const text = [code, message].filter(Boolean).join(" ").slice(0, MAX_LOGGED);
  throw new Error(`A database read failed: ${text || "no error text"}`);
}
