// The cf-image quota gate: "is this source URL some event's `image_url`?"
//
// Cloudflare Images bills (on the Free plan: caps) per unique transformation
// per month, and `r=cf-image` is public input. `ALLOWED_HOSTS` does not bound
// that: SISTIC / Eventbrite / Meetup CDNs each serve far more images than we
// display, i.ibb.co and images.unsplash.com are public image hosts, and a junk
// query string on ONE allowed image (`a.jpg?x=1`, `?x=2`, …) is a fresh source
// to Cloudflare. The one bound that holds is "images we actually scraped", so
// the worker asks Supabase — with the public anon key the web app already
// ships — before it lets cf.image run.
//
// Fail closed: a missing secret, a Supabase error or an odd body all answer
// "not ours". The caller then serves the request through Photon, so an image
// still renders; only the quota is protected.

export type IsKnownImage = (src: string) => Promise<boolean>;

export interface KnownImageOptions {
  supabaseUrl?: string;
  anonKey?: string;
  fetch: typeof fetch;
  cache: Pick<Cache, "match" | "put">;
  // Origin for the negative-answer cache keys (the worker's own host).
  cacheOrigin: string;
}

// A "no" is remembered this long, so a flood of one junk URL costs Supabase a
// single query. A "yes" is not cached here: the transformed image's own 30-day
// edge entry is served before this check ever runs again.
export const NEGATIVE_TTL_S = 3600;

// Bump when the meaning of a cached "no" changes.
const NEGATIVE_CACHE_VERSION = "k1";

let warnedUnconfigured = false;

export function knownImageChecker(opts: KnownImageOptions): IsKnownImage {
  const { supabaseUrl, anonKey } = opts;
  if (!supabaseUrl || !anonKey) {
    return async () => {
      if (!warnedUnconfigured) {
        warnedUnconfigured = true;
        console.log(
          "cf-image gate: SUPABASE_URL / SUPABASE_ANON_KEY not set — serving every cf-image request through Photon",
        );
      }
      return false;
    };
  }
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/events`;
  // Called bare, never as `opts.fetch(...)`: Workers' global fetch throws
  // "Illegal invocation" when it receives a `this`.
  const fetchImpl = opts.fetch;

  return async (src) => {
    const negativeKey = new Request(
      `${opts.cacheOrigin}/__known-image?${new URLSearchParams({ src, __v: NEGATIVE_CACHE_VERSION })}`,
      { method: "GET" },
    );
    if (await opts.cache.match(negativeKey)) return false;

    // URLSearchParams encodes the whole source URL as ONE filter value, so its
    // own `?`/`&` cannot split into extra PostgREST params.
    const query = new URLSearchParams({ select: "id", image_url: `eq.${src}`, limit: "1" });
    let rows: unknown;
    try {
      const res = await fetchImpl(`${endpoint}?${query}`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      });
      if (!res.ok) {
        console.log("cf-image gate: supabase", res.status);
        return false;
      }
      rows = await res.json();
    } catch (err) {
      console.log("cf-image gate: lookup failed", err instanceof Error ? err.message : err);
      return false;
    }
    if (!Array.isArray(rows)) {
      console.log("cf-image gate: unexpected supabase body");
      return false;
    }
    if (rows.length > 0) return true;

    await opts.cache.put(
      negativeKey,
      new Response("0", { headers: { "Cache-Control": `public, max-age=${NEGATIVE_TTL_S}` } }),
    );
    return false;
  };
}
