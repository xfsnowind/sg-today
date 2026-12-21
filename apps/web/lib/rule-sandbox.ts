import { isRuleBodySafe } from "@sg-today/rule-safety";

/** One run of a rule body. `value` is the body's return value after a JSON
 *  round trip, so it is plain data. */
export type SandboxResult = { ok: true; value: unknown } | { ok: false; error: string };

const DEFAULT_TIMEOUT_MS = 2000;

// Runs inside the Worker. The result is serialised here, so a getter or toJSON
// on it also runs in the Worker, under the timeout.
const RUNNER = String.raw`self.onmessage = function (event) {
  var reply;
  try {
    var value = new Function("text", event.data.body)(event.data.text);
    reply = { ok: true, json: JSON.stringify(value) };
  } catch (err) {
    reply = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(reply);
};`;

const RUNNER_URL = `data:text/javascript;charset=utf-8,${encodeURIComponent(RUNNER)}`;

/**
 * Runs a learned rule body (a function body over `text`) for an admin page,
 * off the page's own window.
 *
 * The admin's window holds the supabase-js session in localStorage, and
 * `isRuleBodySafe` is a static reject-list, not isolation: a body it accepts
 * can still read localStorage and send it out with `navigator.sendBeacon`
 * (#74). A Worker started from a data: URL has an opaque origin, so the body
 * gets no localStorage, no document and no cookies, and IndexedDB refuses it.
 * The body also runs off the main thread, so `terminate()` stops a loop that
 * never returns. There is no fallback: with no Worker, nothing runs.
 */
export function runRuleInSandbox(
  body: string,
  text: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<SandboxResult> {
  if (!isRuleBodySafe(body)) {
    return Promise.resolve({ ok: false, error: "unsafe rule body — not executed" });
  }
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(RUNNER_URL);
    } catch (err) {
      resolve({ ok: false, error: `sandbox unavailable: ${String(err)}` });
      return;
    }
    const timer = setTimeout(
      () => finish({ ok: false, error: `timed out after ${timeoutMs} ms` }),
      timeoutMs,
    );
    function finish(result: SandboxResult) {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    }
    // The body shares the Worker with the runner and can post its own
    // messages, so the reply is checked rather than trusted.
    worker.onmessage = ({ data }) => {
      try {
        finish(
          data.ok === true
            ? { ok: true, value: data.json === undefined ? undefined : JSON.parse(data.json) }
            : { ok: false, error: String(data.error) },
        );
      } catch {
        finish({ ok: false, error: "malformed sandbox reply" });
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish({ ok: false, error: event.message || "sandbox error" });
    };
    worker.postMessage({ body, text });
  });
}
