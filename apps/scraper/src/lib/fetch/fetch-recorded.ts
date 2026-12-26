/**
 * How a source asks for a page. A refusal, a network error, a timeout and a body
 * that breaks off are recorded for the digest before the source sees them, so no
 * source can forget to: a bare `catch { return null }` made heritage's 403 look
 * like an empty listing for 41 days (CLAUDE.md, "Scraper failures must never be
 * silent"). The source still decides what to log and how to go on.
 *
 * A record keeps the url, which reaches the digest email and
 * `scrape_health_snapshots`. A request with a secret in its url does not come
 * here: every eventbrite request carries `?token=`.
 */
import { recordFetchFailure, type FetchFailure } from "../health/fetch-failure-stats.js";
import { recordStructureWarning, type StructureWarning } from "../health/structure-warnings.js";
import { politeFetch, type PoliteFetchOptions } from "./fetch.js";

export type Fetched<T> =
  | {
      ok: true;
      body: T;
      /** Where the body came from, after redirects. */
      finalUrl: string;
    }
  | {
      ok: false;
      /** What the site answered, when it answered and refused. */
      status?: number;
      /** Otherwise the message of what was thrown, and the thing itself. */
      error?: string;
      cause?: unknown;
      /** The body arrived and is not JSON, see `RecordedFetchOptions`. */
      notJson?: true;
    };

export type RecordFailure = (failure: Omit<FetchFailure, "count">) => void;

export interface RecordedFetchOptions extends PoliteFetchOptions {
  /**
   * Who is told of a failure, `recordFetchFailure` when left out. A page of the
   * listing gives `recordListingFailure`: its 404 means that the listing moved. A
   * sweep of many pages collects them, and reports at its end how many it lost.
   */
  record?: RecordFailure;
  /**
   * The structure warning for a 200 whose body is not JSON (a WAF or maintenance
   * page): a parse break, not an access failure. Without it that is a failure too.
   */
  notJson?: Pick<StructureWarning, "selector" | "detail">;
  /** Whether a 200 says in its body that there is no such page. It counts as a 404. */
  isGone?: (body: unknown) => boolean;
}

/** `politeFetch`, or the `fetch` a test hands to the source. */
type FetchFn = (url: string, init: PoliteFetchOptions) => Promise<Response>;

/**
 * Ask for `url` and `read` the answer. What `read` throws is recorded as well: the
 * abort timer still runs while the body streams, and a page that cannot be read
 * gave us nothing.
 */
export async function fetchRecorded<T>(
  source: string,
  url: string,
  { record = recordFetchFailure, notJson, isGone, ...init }: RecordedFetchOptions,
  read: (res: Response) => Promise<T>,
  fetchFn: FetchFn = politeFetch,
): Promise<Fetched<T>> {
  try {
    const res = await fetchFn(url, init);
    if (!res.ok) {
      record({ source, url, status: res.status });
      return { ok: false, status: res.status };
    }
    const body = await read(res);
    if (isGone?.(body)) {
      record({ source, url, status: 404 });
      return { ok: false, status: 404 };
    }
    return { ok: true, body, finalUrl: res.url || url };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause);
    // Body.json() throws SyntaxError only when the whole body arrived.
    if (notJson && cause instanceof SyntaxError) {
      recordStructureWarning({ source, ...notJson, url, sample: error });
      return { ok: false, error, cause, notJson: true };
    }
    record({ source, url, error });
    return { ok: false, error, cause };
  }
}

export function fetchTextRecorded(
  source: string,
  url: string,
  opts: RecordedFetchOptions = {},
  fetchFn?: FetchFn,
): Promise<Fetched<string>> {
  return fetchRecorded(source, url, opts, (res) => res.text(), fetchFn);
}

export function fetchJsonRecorded<T>(
  source: string,
  url: string,
  opts: RecordedFetchOptions & Required<Pick<RecordedFetchOptions, "notJson">>,
  fetchFn?: FetchFn,
): Promise<Fetched<T>> {
  return fetchRecorded(source, url, opts, (res) => res.json() as Promise<T>, fetchFn);
}
