/**
 * Per-source recipes for `record.rec.ts`: which hosts the source may reach, and
 * how each response is cut down before the source reads it. A trim keeps the
 * response's own shape (same fields, same markup) and drops events, so the
 * source asks for fewer detail pages; it never edits an event it keeps.
 */

interface RecordedRequest {
  method: string;
  url: string;
  body?: string;
}

interface Recipe {
  /** Hostnames the source may request. Anything else is refused. */
  hosts: string[];
  /** Says how the responses were trimmed; saved in the manifest. */
  note: string;
  trim: (req: RecordedRequest, text: string, contentType: string | undefined) => string;
  /**
   * What is saved in place of the trimmed text, when it must differ from what
   * the source read: a credential the source needs live but the recording
   * must not keep. Only for values the replay never matches on (a token sent
   * in a header, say).
   */
  saveAs?: (req: RecordedRequest, trimmed: string) => string;
}

/**
 * Email addresses, Singapore phone numbers and Google API keys, which a page
 * may carry beside an event (Eventbrite serves its Maps browser key), and the
 * id of the account an API answers for (Eventbrite's `current_user_id`).
 */
export function redact(text: string): string {
  return (
    text
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "redacted@example.com")
      .replace(/AIza[0-9A-Za-z_-]{35}/g, "redacted-google-api-key")
      .replace(/("current_user_id"\s*:\s*)"?\d+"?/g, '$1"redacted"')
      .replace(/\+65[\s-]?\d{4}[\s-]?\d{4}/g, "+65 XXXX XXXX")
      // A bare local number, "6123 4567" or "6123-4567"; not a run of digits
      // inside an id or a UUID ("…-8123-4567-…"), which the replay must keep
      // as served.
      .replace(/(?<![\w-])[689]\d{3}[ -]\d{4}(?![\w-])/g, "XXXX XXXX")
      // "61234567" is also the shape of an id, so only after a phone label.
      .replace(
        /(\b(?:tel|telephone|phone|call|contact|hotline|whatsapp|mobile)\b[:.]?\s{0,3})[689]\d{7}(?!\w)/gi,
        "$1XXXXXXXX",
      )
  );
}

/**
 * Markup no source reads: style sheets, inline SVG, comments, `<link>` tags and
 * external scripts. Inline scripts stay, since JSON-LD and `__NEXT_DATA__` live
 * in them.
 */
function shrinkHtml(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/<script\b[^>]*\bsrc=[^>]*>\s*<\/script>/gi, "");
}

/**
 * Up to `n` items, the first of each distinct `kind` before any repeat, in
 * listing order: a few events that differ beat the first few, which on most
 * listings are one series.
 */
function pickVaried<T>(items: T[], kind: (item: T) => unknown, n: number): T[] {
  const seen = new Set<unknown>();
  const first = items.filter((it) => !seen.has(kind(it)) && seen.add(kind(it)));
  const picked = new Set([...new Set([...first, ...items])].slice(0, n));
  return items.filter((it) => picked.has(it));
}

/**
 * The whole element that starts at `start` (an index of its opening tag),
 * through the close tag that balances it.
 */
function elementEnd(html: string, start: number, tag: string): number {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return html.length;
}

/**
 * The page with only the `keep` elements of a list of siblings, each an element
 * whose opening tag matches `open` (whose tag name is `tag`). The markup before
 * the first and after the last stays as it was.
 */
function keepElements(
  html: string,
  tag: string,
  open: RegExp,
  keep: (element: string, i: number, all: string[]) => boolean,
): string {
  const starts = [...html.matchAll(new RegExp(open.source, "gi"))].map((m) => m.index!);
  if (starts.length === 0) return html;
  const elements = starts.map((s) => html.slice(s, elementEnd(html, s, tag)));
  const end = starts[starts.length - 1] + elements[elements.length - 1].length;
  const kept = elements.filter((e, i) => keep(e, i, elements));
  return html.slice(0, starts[0]) + kept.join("\n") + html.slice(end);
}

/** The page without each element whose opening tag matches `open`. */
function dropElements(html: string, tag: string, open: RegExp): string {
  const starts = [...html.matchAll(new RegExp(open.source, "gi"))].map((m) => m.index!);
  let out = html;
  for (const start of starts.reverse())
    out = out.slice(0, start) + out.slice(elementEnd(out, start, tag));
  return out;
}

/** Inline scripts that hold no data a source reads (not JSON-LD, not a JSON data island). */
function dropCodeScripts(html: string): string {
  return html.replace(/<script\b([^>]*)>[\s\S]*?<\/script>/gi, (whole, attrs: string) =>
    /application\/(ld\+)?json|__NEXT_DATA__/i.test(attrs) ? whole : "",
  );
}

/**
 * A page reduced to its JSON-LD blocks, less `organizer` and `performer` (they
 * name people), for a source that reads nothing else from it.
 */
function jsonLdOnly(html: string): string {
  const scripts = [
    ...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi),
  ].map((m) => {
    const data = JSON.parse(m[1]) as unknown;
    dropKeys(data, ["organizer", "performer"]);
    return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
  });
  return `<html><head>${scripts.join("")}</head><body></body></html>`;
}

/** The page without its `<header>`, `<nav>` and `<footer>` elements. */
function dropSiteChrome(html: string): string {
  let out = html;
  for (const tag of ["header", "nav", "footer"])
    out = dropElements(out, tag, new RegExp(`<${tag}\\b`));
  return out;
}

/**
 * The text with only the `keep` objects of the JSON array that opens right
 * after `marker`, each kept as its original text. Works inside an
 * entity-encoded attribute too: braces and brackets are never encoded.
 */
function keepJsonArrayItems(text: string, marker: string, keep: (item: string) => boolean): string {
  const open = text.indexOf(marker);
  if (open < 0) throw new Error(`keepJsonArrayItems: no ${marker}`);
  const items: string[] = [];
  let depth = 0;
  let start = -1;
  let i = open + marker.length;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) items.push(text.slice(start, i + 1));
    } else if (c === "]" && depth === 0) break;
  }
  return text.slice(0, open + marker.length) + items.filter(keep).join(",") + text.slice(i);
}

/** Delete every `keys` property, at any depth. */
function dropKeys(value: unknown, keys: string[]): void {
  if (Array.isArray(value)) {
    for (const v of value) dropKeys(v, keys);
  } else if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const k of keys) delete obj[k];
    for (const v of Object.values(obj)) dropKeys(v, keys);
  }
}

function json<T>(text: string, edit: (data: T) => void): string {
  const data = JSON.parse(text) as T;
  edit(data);
  return JSON.stringify(data, null, 2);
}

export const RECIPES: Record<string, Recipe> = {
  nlb: {
    hosts: ["www.nlb.gov.sg"],
    note: "Each month's first EventFilter page cut to 4 results of different event types, hasNextPage set false.",
    trim: (_req, text) =>
      json<{ Results?: { nlbEventType?: { name?: string } }[]; hasNextPage?: boolean }>(
        text,
        (d) => {
          d.Results = pickVaried(d.Results ?? [], (r) => r.nlbEventType?.name, 4);
          d.hasNextPage = false;
        },
      ),
  },
  nparks: (() => {
    const pill = (card: string) =>
      /event-card-type-cost">([\s\S]*?)<\/div>/.exec(card)?.[1].replace(/\s+/g, " ").trim();
    const kept = new Set<unknown>();
    return {
      hosts: ["www.nparks.gov.sg"],
      note:
        "The first 5 EventList pages, each naming page 5 as the last (it was 17), cut to at most 2 " +
        "cards whose type/cost pill no earlier page kept; pagers otherwise as served. Detail pages " +
        "less the site header and footer, style/svg/comments/link and every script.",
      trim: (req, text) => {
        if (req.method !== "POST") {
          const page = dropCodeScripts(shrinkHtml(text));
          return dropElements(page, "div", /<div class="sf_colsIn (?:top-header|footer)"/);
        }
        const html = (JSON.parse(text) as string).replace(
          /(\bnext-last\b[^>]*data-pagerindex=")\d+/,
          (_, head: string) => `${head}5`,
        );
        let n = 0;
        const cards = keepElements(html, "div", /<div class="card-wrapper\b/, (card) => {
          const kind = pill(card);
          if (n >= 2 || kept.has(kind)) return false;
          kept.add(kind);
          n++;
          return true;
        });
        return JSON.stringify(cards);
      },
    };
  })(),
  visitsg: (() => {
    // Venue pages, a festival day, a year-end run, and the two cards whose
    // ctaUrl is a bare home page (both get source_id "", #263).
    const KEEP = [
      "ONE Ocean: Every Action Ripples",
      "Lai Foong Moi: Crossings at National Gallery Singapore",
      "Christmas Wonderland",
      "D23 Asia: The Ultimate Disney Fan Event",
      "Christmas",
      "Marina Bay Countdown 2027",
      "AGAINST THE CURRENT: Till Death & Back Tour",
      "Bach Collegium Japan: Handel’s Messiah",
      "NYE at Canopy Changi Village",
      " HSBC SVNS Singapore 2027",
    ];
    return {
      hosts: [
        "www.visitsingapore.com",
        "www.science.edu.sg",
        "www.nationalgallery.sg",
        "lamcpresents.com",
        "www.sistic.com.sg",
        "www.eventbrite.com",
      ],
      note:
        "The all-happenings page's cardmultifield cut to 10 of its 43 cards (kept byte for byte, by title). " +
        "Every page less style/svg/comments/link and code scripts (JSON-LD and JSON islands stay; the " +
        "SISTIC page keeps its scripts, where the price reader finds the RSC references it reads as " +
        "a price); venue pages also less their header, nav and footer elements.",
      trim: (req, text) =>
        req.url.startsWith("https://www.visitsingapore.com/")
          ? keepJsonArrayItems(
              dropCodeScripts(shrinkHtml(text)),
              "&#34;cardmultifield&#34;:[",
              (card) =>
                KEEP.some((t) =>
                  card.includes(`&#34;cardTitle_t&#34;:&#34;${t.replace(/&/g, "\\u0026")}&#34;`),
                ),
            )
          : // The SISTIC page shows no price, but its inline scripts hold RSC
            // references ("$1", "$17") that the price reader takes for one: keep
            // them, so the replay reads what the live scrape reads (a defect).
            req.url.startsWith("https://www.sistic.com.sg/")
            ? dropSiteChrome(shrinkHtml(text))
            : dropSiteChrome(dropCodeScripts(shrinkHtml(text))),
    };
  })(),
  onepa: (() => {
    interface Item {
      xp?: {
        CategoriesLevel1?: string[];
        MinPrice?: number;
        Cancelled?: number;
      };
    }
    const kept = new Set<unknown>();
    const kind = (it: Item) =>
      `${it.xp?.CategoriesLevel1?.[0]} ${it.xp?.MinPrice === 0 ? "free" : "paid"} ${it.xp?.Cancelled}`;
    return {
      hosts: ["www.onepa.gov.sg"],
      note:
        "The anonymous token's value replaced. The first 6 listing pages, each naming 6 as their " +
        "number (it was 39), cut to at most 2 items of a category/free/cancelled kind no earlier " +
        "page kept; every Phone and Email field dropped (the source reads neither).",
      // The source sends the token only as a Bearer header, which the replay
      // does not match on.
      saveAs: (req, trimmed) =>
        req.url.includes("/anonymous-token")
          ? json<{ access_token?: string }>(trimmed, (d) => {
              d.access_token = "recorded-anonymous-token";
            })
          : trimmed,
      trim: (req, text) => {
        if (req.url.includes("/anonymous-token")) return text;
        return json<{ Meta?: { TotalPages?: number }; Items?: Item[] }>(text, (d) => {
          if (d.Meta) d.Meta.TotalPages = 6;
          let n = 0;
          d.Items = (d.Items ?? []).filter((it) => {
            const k = kind(it);
            if (n >= 2 || kept.has(k)) return false;
            kept.add(k);
            n++;
            return true;
          });
          dropKeys(d.Items, ["Phone", "Email"]);
        });
      },
    };
  })(),
  sentosa: (() => {
    // A free party that ends at midnight, one that ends at 2am, a run that sells
    // tickets, a year-long run, a paid event that gives a "complimentary" extra, a
    // weekend in April, and an event of 2025, whose page the sitemap still names.
    const KEEP = [
      "/events/mediacorp-lets-celebrate-2027-countdown-show/",
      "/events/woobar-countdown/",
      "/events/christmas/",
      "/events/live-music-performance/",
      "/events/singapore-cable-car-pokemon-day-to-night-adventure/",
      "/events/forest-run-2027/",
      "/events/oktober-scream/",
      // The events page and an attraction, both filtered out.
      "/things-to-do/events/<",
      "/things-to-do/attractions/fort-siloso/<",
    ];
    /** The site's own settings, the same on every page. */
    const SETTINGS = [
      "ticketReservableCalendarData",
      "ospReservableObserverGroupData",
      "maintenanceGroupData",
      "ticketGovernanceData",
      "loyaltyOcrControllerData",
      "globalErrorMessage",
      "componentErrorMessage",
      "searchResultCategory",
      "otpPath",
      "preventAuthenticatedUsersRedirectUrl",
    ];
    interface Jss {
      APOLLO_STATE?: unknown;
      sitecore?: {
        context?: { pageData?: { dataSourceFields?: Record<string, unknown> } };
        route?: {
          fields?: unknown;
          placeholders?: Record<string, { componentName?: string }[]>;
        };
      };
    }
    return {
      hosts: ["www.sentosa.com.sg"],
      note:
        "The sitemap cut to 9 of its <url> entries: 7 event pages, the events page and an " +
        "attraction. Each event page's __JSS_STATE__ less APOLLO_STATE, the route's own fields, " +
        "every component but AssociatedEvents, and the site's settings among the event's fields. " +
        "The events page, asked for the number it lists, less APOLLO_STATE, the route's own fields " +
        "and the GenericHero, Header and Footer components. The pages around their state as served, " +
        "less style/svg/comments/link/external scripts. sentosa-fallback/ is the recording of " +
        "2026-12-22, when the run read the eventlisting API and the events page only.",
      trim: (req, text) => {
        if (req.url.endsWith("/sitemap.xml"))
          return keepElements(text, "url", /<url>/, (u) => KEEP.some((k) => u.includes(k)));
        const state = /(<script[^>]*id="__JSS_STATE__"[^>]*>)([\s\S]*?)(<\/script>)/.exec(text);
        if (!state) return shrinkHtml(text);
        const jss = JSON.parse(state[2]) as Jss;
        delete jss.APOLLO_STATE;
        if (jss.sitecore?.route) jss.sitecore.route.fields = {};
        const isListing = req.url.endsWith("/things-to-do/events/");
        const placeholders = jss.sitecore?.route?.placeholders ?? {};
        for (const [key, comps] of Object.entries(placeholders)) {
          placeholders[key] = comps.filter(({ componentName = "" }) =>
            isListing
              ? !["GenericHero", "Header", "Footer"].includes(componentName)
              : componentName === "AssociatedEvents",
          );
        }
        const fields = jss.sitecore?.context?.pageData?.dataSourceFields ?? {};
        for (const name of SETTINGS) delete fields[name];
        // Only the page around the state: a comment inside it is part of a description.
        return (
          shrinkHtml(text.slice(0, state.index)) +
          state[1] +
          JSON.stringify(jss) +
          state[3] +
          shrinkHtml(text.slice(state.index + state[0].length))
        );
      },
    };
  })(),
  luma: (() => {
    type Entry = { api_id?: string; event?: { api_id?: string } };
    const kept = new Set<string>();
    const id = (e: Entry) => e.event?.api_id ?? e.api_id ?? "";
    /** Each entry less what normalizeEvent never reads (hosts, featured guests, calendar). */
    const slim = (e: Entry & Record<string, unknown>) => ({
      api_id: e.api_id,
      start_at: e.start_at,
      ticket_info: e.ticket_info,
      event: e.event,
    });
    const pick = (entries: Entry[], n: number) => {
      const fresh = entries.filter((e) => !kept.has(id(e))).slice(0, n);
      for (const e of fresh) kept.add(id(e));
      return fresh.map((e) => slim(e as Entry & Record<string, unknown>));
    };
    return {
      hosts: ["luma.com"],
      note:
        "luma.com/singapore cut to 4 entries and each of the 12 category pages to its first entry no " +
        "earlier page kept; each entry keeps only api_id, start_at, ticket_info and event (hosts, " +
        "featured guests and calendar dropped), and __NEXT_DATA__ only the events path the source " +
        "reads. Cut that short, no page reaches its SSR page size, so the live run's 'listing " +
        "truncated' lines do not fire. Detail pages keep only their JSON-LD, less its organizer " +
        "and performer (people's names).",
      trim: (req, text) => {
        const next = /<script id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/s.exec(
          text,
        );
        const path = new URL(req.url).pathname;
        if (path === "/singapore" || path.startsWith("/discover/singapore/")) {
          const data = JSON.parse(next![1]) as {
            props: {
              pageProps: { initialEvents?: Entry[]; initialData?: { data: { events: Entry[] } } };
            };
          };
          const pp = data.props.pageProps;
          const pageProps =
            path === "/singapore"
              ? { initialData: { data: { events: pick(pp.initialData!.data.events, 4) } } }
              : { initialEvents: pick(pp.initialEvents ?? [], 1) };
          const blob = JSON.stringify({ props: { pageProps } });
          return `<html><head><script id="__NEXT_DATA__" type="application/json">${blob}</script></head><body></body></html>`;
        }
        return jsonLdOnly(text);
      },
    };
  })(),
  sistic: (() => {
    // Page 1 is sorted by start: long runs (SkyPark since 2022, Sampan Rides to
    // 2030), workshops, two music residencies, a listing with no min_price, and
    // one that ended in 2025 (the expired filter drops it).
    const KEEP = [
      "cskypark2018",
      "sampanrides",
      "lite_heritageinacup2025",
      "lite_travelsketchingworkshop01",
      "lite_coolcats12",
      "asmimmnox2026",
      "lite_make3pastry",
      "lite_thecapitoljazzclub02",
    ];
    return {
      hosts: ["cms.sistic.com.sg"],
      note:
        "The events API's first page cut to 8 of its 30 entries (by alias) and total_records set to 8, " +
        "so the walk ends after page 1; each kept entry's event-detail response as served.",
      trim: (req, text) =>
        new URL(req.url).pathname.endsWith("/api/events")
          ? json<{ total_records?: number; data?: { alias?: string }[] }>(text, (d) => {
              d.data = (d.data ?? []).filter((e) => KEEP.includes(e.alias ?? ""));
              d.total_records = d.data.length;
            })
          : text,
    };
  })(),
  eventbrite: (() => {
    type Result = { id?: string };
    type Search = {
      event_search?: { q?: string };
      events?: {
        results?: Result[];
        pagination?: { continuation?: string; object_count?: number };
      };
    };
    // From the place search's first page: a multi-week course (#266's shape),
    // a date range in the title, a month in the title, two 2-day events, a
    // party past midnight, a Cyrillic title and a quarter in the title.
    const PLACE = [
      "2004884696096", // 8-Week Mindfulness Based Cognitive Therapy
      "1999067716353", // 25-27 Dec Trauma & Deep Pain Healing
      "2002984633959", // SOSD Shelter Tour Dec 2026
      "2003386041580", // FitXpo Bootcamp Registration - Jan'27 (9-10 Jan)
      "2004018833277", // Art of Awakening Visual Facilitation Lab (8-9 Jan)
      "2005529420484", // MONTI'S NEW YEARS EVE PARTY! (to 03:00)
      "2005125752101", // Юрий Стоянов - Творческий вечер в Сингапуре
      "1999651934766", // LIT Board Games Day! (Q4 2026)
    ];
    const kept = new Set<string>();
    return {
      hosts: ["www.eventbriteapi.com"],
      note:
        "Each search's first page with its continuation dropped and object_count set to its results " +
        "(1,728 and 10,000 as served), so each search reads one page: the " +
        "place search cut to 8 chosen results, the keyword search to its first 2 results the place " +
        "search did not return. Media, event and ticket-class responses as served.",
      trim: (req, text) => {
        if (!req.url.includes("/destination/search/")) return text;
        const keyword = (JSON.parse(req.body ?? "{}") as Search).event_search?.q !== undefined;
        return json<Search>(text, (d) => {
          const results = d.events?.results ?? [];
          let picked: Result[];
          if (!keyword) {
            picked = results.filter((r) => PLACE.includes(String(r.id)));
          } else {
            picked = results.filter((r) => !kept.has(String(r.id))).slice(0, 2);
          }
          for (const r of picked) kept.add(String(r.id));
          if (d.events) {
            d.events.results = picked;
            if (d.events.pagination) {
              delete d.events.pagination.continuation;
              d.events.pagination.object_count = picked.length;
            }
          }
        });
      },
    };
  })(),
  natgallery: (() => {
    // One of each event kind the URL filter keeps, a room-sheet page and the
    // home page (both filtered out).
    const KEEP = [
      "/sg/en.html",
      "/exhibitions/teo-eng-seng-we-are-happy-are-you-happy.html",
      "/exhibitions/teo-eng-seng-we-are-happy-are-you-happy/teo-eng-seng-room-sheets.html",
      "/exhibitions/Lai-Foong-Moi",
      "/talks/asian-artists-in-paris-new-narratives.html",
      "/workshops/art-in-motion-discover-music-with-dots-and-lines.html",
      "/festivals/light-to-night-2026.html",
      "/guided-tours/back-of-house-tour.html",
    ];
    return {
      hosts: ["www.nationalgallery.sg"],
      note:
        "The sitemap cut to 8 of its 1,345 <url> entries: 6 event pages (2 exhibitions, a talk, a " +
        "workshop, a festival, a guided tour), a room-sheet page and the home page. Event pages less " +
        "style/svg/comments/link, code scripts (JSON-LD stays), header, nav and footer.",
      trim: (req, text) =>
        req.url.endsWith("/sitemap.xml")
          ? keepElements(text, "url", /<url>/, (u) => KEEP.some((k) => u.includes(k)))
          : process.env.RECORD_FULL_PAGES
            ? text
            : dropSiteChrome(dropCodeScripts(shrinkHtml(text))),
    };
  })(),
  esplanade: (() => {
    // Plain and festival pages for this month and next year, a past year's
    // page and a non-event page (both filtered out).
    const KEEP = [
      "https://www.esplanade.com/visit",
      "/whats-on/2025/2025-luka-sulic-life-world-tour-singapore",
      "/whats-on/2026/sso-christmas-concert",
      "/whats-on/2026/crazy-christmas-jam",
      "/whats-on/festivals-and-series/come-together/2026/countdown-to-2027",
      "/whats-on/festivals-and-series/come-together/2026/i-cant-wait-for-christmas",
      "/whats-on/2027/beauty-and-the-beast",
      "/whats-on/2027/hannu-lintu-and-inmo-yang-sibelius-violin-concerto",
    ];
    return {
      hosts: ["www.esplanade.com"],
      note:
        "The sitemap cut to 8 of its 3,589 <url> entries: 6 event pages (plain and festival, December " +
        "2026 and 2027), a 2025 page and the Visit page (both filtered out). Event pages less " +
        "style/svg/comments/link, code scripts (JSON-LD stays), header, nav and footer; __NEXT_DATA__ " +
        "keeps only the componentProps nodes whose fields.content carries DateAndTimeItems.",
      trim: (req, text) =>
        req.url.endsWith("/sitemap.xml")
          ? keepElements(text, "url", /<url>/, (u) =>
              KEEP.some((k) =>
                k.startsWith("http") ? u.includes(`<loc>${k}</loc>`) : u.includes(k),
              ),
            )
          : process.env.RECORD_FULL_PAGES
            ? text
            : dropSiteChrome(dropCodeScripts(shrinkHtml(text))).replace(
                /(<script id="__NEXT_DATA__"[^>]*>)([\s\S]*?)(<\/script>)/,
                (_m, open: string, blob: string, close: string) => {
                  // Only the component nodes whose fields.content carries
                  // DateAndTimeItems, the shape findContentNode looks for.
                  type Node = { fields?: { content?: Record<string, unknown> } };
                  const data = JSON.parse(blob) as {
                    props?: { pageProps?: { componentProps?: Record<string, Node> } };
                  };
                  const nodes = data.props?.pageProps?.componentProps ?? {};
                  const componentProps = Object.fromEntries(
                    Object.entries(nodes).filter(
                      ([, n]) => n?.fields?.content && "DateAndTimeItems" in n.fields.content,
                    ),
                  );
                  return (
                    open + JSON.stringify({ props: { pageProps: { componentProps } } }) + close
                  );
                },
              ),
    };
  })(),
  meetup: (() => {
    const KEEP = [
      "317896879", // pickleball every mon
      "317721671", // Asian Background Social: Lounge Asia, a Singapore venue at +10:00
      "317800422", // (Online/Free) English conversation, +07:00
      "317535295", // New Year Eve Celebration! (to midnight)
      "317637702", // New Year, New Friends! | Ladies FREE
      "317294120", // Stock Meet Dec 2026
    ];
    return {
      hosts: ["api.meetup.com", "www.meetup.com"],
      note:
        "The recommendedEvents first page cut to 6 of its 19 nodes (by id) with hasNextPage set false; " +
        "the online event's page reduced to its JSON-LD, less organizer and performer (the page " +
        "lists attendees).",
      trim: (req, text) =>
        req.method === "POST"
          ? json<{
              data?: {
                recommendedEvents?: {
                  pageInfo: { hasNextPage: boolean };
                  edges: { node: { id: string } }[];
                };
              };
            }>(text, (d) => {
              const re = d.data?.recommendedEvents;
              if (!re) return;
              re.edges = re.edges.filter((e) => KEEP.includes(e.node.id));
              re.pageInfo.hasNextPage = false;
            })
          : process.env.RECORD_FULL_PAGES
            ? text
            : jsonLdOnly(text),
    };
  })(),
  mandai: (() => {
    // Ranges across a year, a multi-range and a date list, a time with no
    // date, "Daily" with two venues' hours, a free-admission tag, and cards
    // with no date at all.
    const KEEP = [
      "BTS THE CITY ARIRANG at the Mandai Wildlife Reserve",
      "Zoolympix: Stars of Mandai Festive Challenge",
      "Curiosity Cove Birthday",
      "Dog Playground",
      "Kickstart Your 2027 with the Cutest New Year",
      "Night Photography E-Guide",
      "Ranger Buddies Quest",
      "Say Hi to Our New Resident",
      "Selfie Stations",
    ];
    return {
      hosts: ["www.mandai.com"],
      note:
        'The events listing cut to 9 of its 16 <li class="card-item"> cards (by data-sort-title), ' +
        "less style/svg/comments/link, code scripts, header, nav and footer.",
      trim: (_req, text) => {
        const cards = keepElements(text, "li", /<li class="card-item\b/, (card) =>
          KEEP.some((t) => card.includes(`data-sort-title="${t}`)),
        );
        return process.env.RECORD_FULL_PAGES
          ? cards
          : dropSiteChrome(dropCodeScripts(shrinkHtml(cards)));
      },
    };
  })(),
};
