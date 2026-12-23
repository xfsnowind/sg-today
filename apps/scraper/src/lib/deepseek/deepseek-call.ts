/**
 * How a DeepSeek call is made: a `DeepSeekCallSpec` says what a kind of call is,
 * `askDeepSeek` makes it. No other module sends a request.
 *
 * `maxTokens` and `thinking` are required, so a kind of call that has not
 * decided them does not compile. Both were once left to memory, and both were
 * forgotten: a date call without a ceiling generated 10,750 tokens for one event
 * (2026-09-04), and the category batch paid for reasoning nobody had asked for
 * (96.6% of its output, 2026-09-06).
 *
 * This file and `deepseek.ts` import each other: the request goes down to it, and
 * its date and price calls are specs. Neither uses the other while it loads.
 */
import { LLM_MODEL } from "@sg-today/types";
import {
  recordCallDetail,
  type DeepSeekCallKind,
  type DeepSeekCallOutcome,
  type DeepSeekCallRecord,
} from "./deepseek-stats.js";
import { fetchDeepSeekJsonWithUsage, type DeepSeekFailureKind } from "./deepseek.js";
import { addUsage } from "./reasoning-usage.js";

type DeepSeekReply = Awaited<ReturnType<typeof fetchDeepSeekJsonWithUsage>>;

/** One kind of call. `Q` is what is asked about, `A` a usable answer. */
export interface DeepSeekCallSpec<Q, A> {
  kind: DeepSeekCallKind;
  /** The `[tag]` in front of its log lines. */
  tag: string;
  system: string;
  prompt: (question: Q) => string;
  /** Output ceiling in tokens. Reasoning counts towards it. */
  maxTokens: number | ((question: Q) => number);
  /**
   * May the model reason before it answers? "on" is what the provider does when
   * the request does not mention thinking, so it adds nothing to the body.
   */
  thinking: "on" | "off" | ((question: Q) => "on" | "off");
  /** A tag and a deadline for the request itself. Without it: `tag` and the extraction deadline. */
  request?: { tag: string; timeoutMs: () => number; timeoutRetries: number };
  /** Counts the call. Runs before the request, so a call that dies on the way is counted. */
  count: (question: Q) => void;
  /**
   * The second question a cut-off answer earns, or null when a second one would
   * be cut off too. `warning` is logged, `record` marks the call's ledger row.
   */
  onTruncated?: (
    question: Q,
  ) => { question: Q; warning: string; record: Partial<DeepSeekCallRecord> } | null;
  /** The usable answer in a reply, or null. Also gets the replies that failed. */
  parse: (reply: DeepSeekReply, question: Q) => A | null;
  outcome: (
    answer: A | null,
    failure: DeepSeekFailureKind | undefined,
    question: Q,
  ) => DeepSeekCallOutcome;
  /** What the ledger row says about the question. */
  record: (
    question: Q,
  ) => Pick<DeepSeekCallRecord, "source" | "title"> & Partial<DeepSeekCallRecord>;
}

/**
 * Ask one question: the environment gates, the counter, the request, at most one
 * second question, the parse, and one ledger row that carries the cost of both.
 *
 * `failure` says why there is no response. Neither is set when no request was
 * made (`SKIP_DEEPSEEK`, no key). Rejects only when `spec` itself throws, for
 * example on an input its prompt cannot be built from.
 */
export async function askDeepSeek<Q, A>(
  spec: DeepSeekCallSpec<Q, A>,
  question: Q,
): Promise<{ response: A | null; failure?: DeepSeekFailureKind }> {
  // An audit runs against a frozen snapshot of code and rules. A rule learned
  // halfway would change the answers between the scrape and the audit of it.
  if (process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true") {
    return { response: null };
  }
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    console.warn(`[${spec.tag}] DEEPSEEK_API_KEY not set, skipping`);
    return { response: null };
  }

  spec.count(question);

  const send = (q: Q) => {
    const thinking = typeof spec.thinking === "function" ? spec.thinking(q) : spec.thinking;
    return fetchDeepSeekJsonWithUsage(
      {
        model: LLM_MODEL,
        messages: [
          { role: "system", content: spec.system },
          { role: "user", content: spec.prompt(q) },
        ],
        // DeepSeek ignores `temperature` while thinking is on. It is sent either
        // way, because without it a call that does not think runs at 1.0.
        temperature: 0.1,
        response_format: { type: "json_object" },
        max_tokens: typeof spec.maxTokens === "function" ? spec.maxTokens(q) : spec.maxTokens,
        ...(thinking === "off" ? { thinking: { type: "disabled" } } : {}),
      },
      apiKey,
      spec.request?.tag ?? spec.tag,
      spec.request && {
        timeoutMs: spec.request.timeoutMs(),
        timeoutRetries: spec.request.timeoutRetries,
      },
    );
  };

  let reply = await send(question);
  const again = reply.failure === "truncated" ? spec.onTruncated?.(question) : null;
  if (again) {
    console.warn(`[${spec.tag}] ${again.warning}`);
    const second = await send(again.question);
    // Both generations were billed.
    reply = {
      ...second,
      usage: addUsage(reply.usage, second.usage),
      attempts: reply.attempts + second.attempts,
    };
  }

  const response = spec.parse(reply, question);
  // JSON that is not the answer we asked for: the prompt and the schema drifted
  // apart, or a field is not in the prompt's format.
  const failure =
    reply.failure ?? (response === null && reply.parsed !== null ? "unparseable" : undefined);
  recordCallDetail({
    ...spec.record(question),
    kind: spec.kind,
    outcome: spec.outcome(response, failure, question),
    ...(reply.usage ? { usage: reply.usage } : {}),
    attempts: reply.attempts,
    ...(reply.timedOut ? { timed_out: true } : {}),
    ...again?.record,
  });
  return { response, ...(failure ? { failure } : {}) };
}
