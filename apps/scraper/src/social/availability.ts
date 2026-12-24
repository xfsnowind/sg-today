import { sgtMidnightMs } from "../lib/dates/sgt-time.js";
import { isNonSingapore } from "./event-facts.js";
import { sisticAlias } from "./live-music.js";

/**
 * Can a reader still get in? Checked on the source page at selection time.
 *
 * The 2026-10-04..09 batch selected 13 distinct events that the main thread
 * then dropped by hand after the slides were designed; 10 were knowable from
 * the source page when Phase A ran (the other 3 were judgement calls: a
 * not-for-Singapore-residents crypto event, a members-only walk, an overseas
 * online meetup). NLB is the bulk of it: its listing API carries
 * no seat field and the scraper writes `is_sold_out: false` for every row, so
 * a session with "no seats available" ranks like any other. Checking the
 * scraper side would mean ~400 libcal detail fetches a day; checking the
 * ~50 candidates of a Phase A job costs a few seconds and is fresher.
 *
 * Each rule reads only a signal that is specific to the event. Template text
 * that appears on every page of a source is not a signal — see the tests.
 */

/**
 * What one source page says, before any theme rule. `online` is not about
 * seats: the event runs on a stream, so it is not a Singapore outing. It is
 * read here only because this is where the source page is already fetched.
 */
export interface PageReading {
  state: "open" | "full" | "gone" | "online" | "unknown";
  reason: string;
  /** NLB's structured audience tiers, e.g. "Children (7-12 yo)". */
  audiences?: string[];
  /** When registration closes (Meetup `rsvpCloseTime`), ISO with offset. */
  closesAt?: string;
  /**
   * Registration closes this many days before the event starts (NParks:
   * "Registration will close 3 days before the event"). The page has no start
   * time to anchor it, so dropUnavailable resolves it against the event's own.
   */
  closesDaysBefore?: number;
  /**
   * The youngest age admitted (SISTIC admission rules: "children below the
   * age of 11 shall not be admitted" → 11). Read for the family theme.
   */
  minAge?: number;
}

export interface FetchedPage {
  /** Final URL after redirects. */
  url: string;
  status: number;
  html: string;
}

/** How to read one source's event page. */
interface SourceRule {
  /** The URL to fetch, or null for the default: `source_url` without its query string. */
  probeUrl?: (sourceUrl: string) => string | null;
  /** Why the page says the event is deleted. Asked before the HTTP status, since some answer 4xx. */
  gone?: (page: FetchedPage) => string | null;
  /** Reads the body of a page that answered below 400. */
  read: (page: FetchedPage) => PageReading;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};
const MONTH_RE = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";

/** "8", "November", "2026" -> "2026-11-08", or null. */
function isoDate(day: string, month: string, year: string): string | null {
  const mm = MONTHS[month.slice(0, 3).toLowerCase()];
  return mm ? `${year}-${mm}-${day.padStart(2, "0")}` : null;
}

/** "11.59pm" / "10am" / "12am" -> "23:59" / "10:00" / "00:00", or null. */
function hhmm(time: string): string | null {
  const m = /^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)$/i.exec(time.trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "pm") h += 12;
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

const nlb: SourceRule = {
  gone({ status, html }) {
    // libcal answers a deleted event with 400 + "Event not found." — not transient.
    if (status === 400 && /Event not found/i.test(html)) return "event not found";
    // libcal also answers a deleted event with 200 + its "Whoops!" 404 page
    // (From Paper to Procreate, 2026-11-08 batch).
    if (
      /<title>\s*Whoops! - LibCal\s*<\/title>/i.test(html) &&
      /The page you are trying to access does not exist/i.test(html)
    )
      return "libcal 404 page";
    return null;
  },
  read(page) {
    // A cancellation lives only on the libcal page; the listing API row the
    // DB description comes from is never updated.
    // "Please note that this programme is cancelled." (2026-10-17 batch) —
    // not the standing "In the event that this programme is cancelled" line.
    if (
      // "[Updated on 20 October 2026: Programme has been cancelled]" (Storytime
      // at Punggol Library, 2026-11-22 batch).
      /This programme has been cancelled|Please note that this programme is cancelled|\bProgramme has been cancelled\b/i.test(
        page.html,
      )
    )
      return { state: "gone", reason: "programme cancelled" };
    const audiences = [...page.html.matchAll(/audience%5B%5D=\d+">([^<]+)</g)].map((m) =>
      m[1].trim(),
    );
    // libcal: "There are no seats available but a waiting list is available."
    if (/There are no seats available|Registrations are fully booked/i.test(page.html))
      return { state: "full", reason: "no seats available", audiences };
    // An alert on the page, not template text (2026-10-23 batch, a tai chi series).
    if (/Registration has closed/i.test(page.html))
      return { state: "full", reason: "registration closed", audiences };
    return { state: "open", reason: "seats or walk-in", audiences };
  },
};

/**
 * The youngest age an Eventbrite event admits: the structured
 * `"ageRestriction":"18+"` (Pokemon Trivia Night, a Keong Saik bar), else the
 * copy's "Individuals below the age of 16 are not permitted within the
 * premises" — which a structured "all_ages" can sit beside (NTU Alumni Club
 * White Christmas). Both from the 2026-12-06..12 family post.
 */
function eventbriteMinAge(html: string): number | undefined {
  const structured = /"ageRestriction":"(\d{1,2})\+"/.exec(html);
  if (structured) return Number(structured[1]);
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m =
    /\b(?:individuals|children|persons|anyone|guests|those) (?:aged )?(?:below|under) (?:the age of )?(\d{1,2})(?: years?(?: old)?)? (?:are|is|will be|shall be|will) not (?:be )?(?:permitted|admitted|allowed)\b/i.exec(
      text,
    );
  if (m) return Number(m[1]);
  // "This course is suitable for youths aged 15 to 19 years old." (Bridges to
  // Flourishing (Youth), 2026-12-13..19 family post) — an age band, whose lower
  // bound is the youngest admitted.
  const band =
    /\bsuitable for (?:youths?|teens?|teenagers|children|kids|students|participants) aged (\d{1,2}) ?(?:to|-|–) ?\d{1,2}\b/i.exec(
      text,
    );
  return band ? Number(band[1]) : undefined;
}

const eventbrite: SourceRule = {
  read(page) {
    // Every Eventbrite page carries "Sold out" / "Sales ended" in template
    // strings; only the structured status is specific to the event.
    const m = /"salesStatus":\{"salesStatus":"(\w+)"/.exec(page.html);
    if (!m) return { state: "unknown", reason: "no salesStatus on page" };
    if (m[1] === "sold_out" || m[1] === "sales_ended")
      return { state: "full", reason: `salesStatus ${m[1]}` };
    // The structured attendance mode, not the "Online event" template label.
    if (/"isOnline":true|OnlineEventAttendanceMode/.test(page.html))
      return { state: "online", reason: "online attendance mode" };
    const minAge = eventbriteMinAge(page.html);
    // The JSON-LD offers' end of sales, latest across ticket types: "on_sale"
    // at selection time says nothing about the day the post goes out (Tasca
    // d'Almerita Wine Dinner, sales end 9 Dec 00:00 SGT, a 11 Dec post).
    const ends = [...page.html.matchAll(/"availabilityEnds":"([^"]+)"/g)]
      .map((x) => x[1])
      .filter((s) => !Number.isNaN(Date.parse(s)));
    const closesAt = ends.length
      ? ends.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
      : undefined;
    return {
      state: "open",
      reason: `salesStatus ${m[1]}`,
      ...(minAge !== undefined ? { minAge } : {}),
      ...(closesAt ? { closesAt } : {}),
    };
  },
};

const meetup: SourceRule = {
  // Meetup renders a deleted event through its own /404 route — not transient.
  gone: ({ status, html }) =>
    status === 404 && /"page":"\/404"/.test(html) ? "event not found" : null,
  read(page) {
    // A cancelled event still answers 200; only the structured status keyed
    // to THIS event's URL says so — related events share the page state, and
    // the "This event was canceled" banner text is an i18n string
    // ("Staying Relevant in the Age of AI", 2026-11-15 batch).
    const id = /\/events\/(\d+)/.exec(page.url)?.[1];
    if (id && new RegExp(`"eventUrl":"[^"]*/events/${id}/","status":"CANCELLED"`).test(page.html))
      return { state: "gone", reason: "event cancelled" };
    // A comment board whose date is rolled forward "to keep the event alive"
    // (alpine-trekkers-sg's travel-companion listing, 2026-11-06 batch).
    if (/keep (?:the|this) event alive/i.test(page.html))
      return { state: "gone", reason: "placeholder listing" };
    // A venue outside Singapore. The row carries no venue, so phase-a's
    // venue-only isNonSingapore cannot see it; the JSON-LD Place can
    // (Global AI Philippines at Microsoft Philippines, Makati, 2026-11-22 batch).
    const place =
      /"@type":"Place","name":"([^"]*)","address":\{"@type":"PostalAddress"[^}]*"addressCountry":"(\w+)"/.exec(
        page.html,
      );
    if (place && place[2].toLowerCase() !== "sg")
      return { state: "gone", reason: `overseas venue: ${place[1]} (${place[2]})` };
    // No seat rule: Meetup is probed only for the structured attendance mode.
    if (/"eventType":"ONLINE"|OnlineEventAttendanceMode/.test(page.html))
      return { state: "online", reason: "online attendance mode" };
    // Anyone on the waitlist means the RSVP limit is reached.
    const waiting = /"waitingCount":\{"__typename":"RsvpConnection","totalCount":(\d+)\}/.exec(
      page.html,
    );
    if (waiting && Number(waiting[1]) > 0)
      return { state: "full", reason: `${waiting[1]} on the waitlist` };
    const closes = /"rsvpCloseTime":"([^"]+)"/.exec(page.html);
    return closes
      ? { state: "open", reason: "physical or hybrid", closesAt: closes[1] }
      : { state: "open", reason: "physical or hybrid" };
  },
};

/**
 * "Sign-up deadline: December 13" — the first line of a Luma event's copy
 * (Physical AI Hackathon, 2026-12-13..19 tech post), while the structured
 * `registration_availability` still says "open". The copy gives no year: take
 * the event's own JSON-LD startDate year, or the year before when the deadline
 * month falls after the event's month. Only sign-up / registration deadlines —
 * a hackathon's "Submission deadline" is not one.
 */
function lumaSignupDeadline(html: string): string | undefined {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m = new RegExp(
    `\\b(?:sign[- ]?up|registration) deadline:?\\s*${MONTH_RE}\\s+(\\d{1,2})\\b`,
    "i",
  ).exec(text);
  const start = /"startDate":"(\d{4})-(\d{2})-/.exec(html);
  if (!m || !start) return undefined;
  const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (!month) return undefined;
  const year = month > start[2] ? String(Number(start[1]) - 1) : start[1];
  const date = isoDate(m[2], m[1], year);
  return date ? `${date}T23:59:59+08:00` : undefined;
}

const luma: SourceRule = {
  // luma.com answers a deleted event with 404 + "Page Not Found · Luma"
  // (AI & Robotics Demo Night, 2026-12-05 batch) — not transient.
  gone: ({ status, html }) =>
    status === 404 && /Page Not Found · Luma/.test(html) ? "event not found" : null,
  read(page) {
    // Not the "Registration Closed" heading: the structured field is what
    // the page renders it from, and it is per event (2026-10-17 batch).
    const m = /"registration_availability":"([\w-]+)"/.exec(page.html);
    if (!m) return { state: "unknown", reason: "no registration_availability on page" };
    // "waitlist": sold out, only a waitlist left (WALK IT OUT, 2026-11-01 batch).
    if (m[1] === "sold-out" || m[1] === "waitlist")
      return { state: "full", reason: `registration_availability ${m[1]}` };
    // "[Closed event (OGP + partners). Approval required.]" — the HFPG
    // learning journeys, 2026-12-13..19 next-week. Only the bracketed /
    // "Note:" notice, not prose that mentions a closed event.
    if (/\[\s*(?:Note:\s*)?Closed event\b/i.test(page.html))
      return { state: "full", reason: "closed event (participants only)" };
    const closesAt = lumaSignupDeadline(page.html);
    return {
      state: "open",
      reason: `registration_availability ${m[1]}`,
      ...(closesAt ? { closesAt } : {}),
    };
  },
};

const natgallery: SourceRule = {
  read(page) {
    // The row carries no venue; the page's JSON-LD names it. An exhibition
    // the Gallery tours abroad (Lim Tze Peng at the Shanghai Art Museum,
    // 2026-11-01 batch) is listed like a Singapore one.
    const m = /"location":\{"@type":"Place","name":"([^"]+)"/.exec(page.html);
    if (m && isNonSingapore({ venue: m[1] }))
      return { state: "gone", reason: `overseas venue: ${m[1]}` };
    // "Suitable For: Adults, Young Adults, ..." — the family theme reads it
    // like NLB's tiers (Singapore Writers Festival, 2026-11-08 batch).
    const suitable = /<b>Suitable For:<\/b>\s*([^<]+)</.exec(page.html);
    const audiences = suitable
      ? suitable[1]
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    return audiences.length
      ? { state: "open", reason: "no rule", audiences }
      : { state: "open", reason: "no rule" };
  },
};

/**
 * "Registration will close 3 days before the event or when registration is
 * full." (Heritage Guided Walk at Rail Corridor, 2026-11-15 batch) — a
 * deadline relative to the event, which the dated-form rule cannot see.
 */
function nparksDaysBefore(html: string): number | undefined {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  // "…before the tour" (Chinese Garden Guided Tour, 2026-11-22 batch).
  const m =
    /\bregistration (?:will )?close[sd]? (\d{1,2}) days? before the (?:event|tour|walk|programme|session|workshop)\b/i.exec(
      text,
    ) ??
    // "the closing date for registration is 10 calendar days before the
    // programme begins" (Gardens-A-Glow Evolution Garden Tour, 2026-12-05 batch).
    /\bclosing date for registration is (\d{1,2}) (?:calendar )?days? before the (?:event|tour|walk|programme|session|workshop)\b/i.exec(
      text,
    );
  return m ? Number(m[1]) : undefined;
}

/**
 * A registration-form deadline stated in an NParks event's copy: "please
 * complete this registration form by 8 November 2026" (Festive Tree
 * Decoration, 2026-11-08 batch). The page itself shows no closed notice.
 */
function nparksFormDeadline(html: string): string | undefined {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m = new RegExp(
    `\\bregist(?:ration form|er)\\b[^.]{0,60}?\\bby (\\d{1,2}) ${MONTH_RE} (\\d{4})`,
    "i",
  ).exec(text);
  const date = m ? isoDate(m[1], m[2], m[3]) : null;
  return date ? `${date}T23:59:59+08:00` : undefined;
}

const nparks: SourceRule = {
  gone: ({ url }) => (/page-not-found/i.test(url) ? "redirected to page-not-found" : null),
  read(page) {
    // Not "Event has been cancelled." — that is a JS alert on every page —
    // and not "Fully subscribed", which Welcome Waders uses for one of its
    // sub-sessions while the event itself is open.
    if (/This event is full/i.test(page.html))
      return { state: "full", reason: "this event is full" };
    // The registration button, not the "Event registration has been
    // closed." JS alert every page carries (2026-11-08 batch: Mushroom
    // Spotting Walks, Edible Garden Tour).
    if (/class="[^"]*\bclosed\b[^"]*">\s*Registration has closed\s*</i.test(page.html))
      return { state: "full", reason: "registration has closed" };
    const closesAt = nparksFormDeadline(page.html);
    const closesDaysBefore = nparksDaysBefore(page.html);
    return {
      state: "open",
      reason: "no full notice",
      ...(closesAt ? { closesAt } : {}),
      ...(closesDaysBefore !== undefined ? { closesDaysBefore } : {}),
    };
  },
};

const SISTIC_DETAIL_API = "https://cms.sistic.com.sg/sistic/docroot/api/event-detail";

/**
 * When SISTIC stops selling, from the detail API's "Start Sales Date" block:
 * "All Channels: 21 Aug 2026, 10am - 10 Nov 2026, 11.59pm". Only the LAST
 * sale phase counts — an ended presale followed by a general sale "onwards"
 * (keichan1126) or one with no end (sp1126) is still on sale.
 */
function sisticSalesEnd(detail: {
  tabs?: Array<{ description?: string | null }> | null;
}): string | undefined {
  for (const tab of detail.tabs ?? []) {
    const html = tab.description ?? "";
    const at = html.search(/Start Sales Date/i);
    if (at < 0) continue;
    const lines = html
      .slice(at)
      .split(/<br\s*\/?>|<\/p>/i)
      .map((l) =>
        l
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " ")
          .trim(),
      )
      .filter(Boolean);
    const phases: string[] = [];
    for (const line of lines.slice(1)) {
      if (/^(?:Language|Duration|Rating|Admission)/i.test(line)) break;
      if (new RegExp(`^\\d{1,2} ${MONTH_RE} \\d{4}`).test(line)) phases.push(line);
    }
    const last = phases.at(-1);
    if (!last) return undefined;
    const end = new RegExp(
      `-\\s*(\\d{1,2}) ${MONTH_RE} (\\d{4}),\\s*([\\d.:]+\\s*[ap]m)\\s*$`,
      "i",
    ).exec(last);
    if (!end) return undefined;
    const date = isoDate(end[1], end[2], end[3]);
    const time = hhmm(end[4]);
    return date && time ? `${date}T${time}:00+08:00` : undefined;
  }
  return undefined;
}

/**
 * The youngest age a SISTIC event admits, from its admission-rules tab:
 * "children below the age of 11 shall not be admitted" (Esplanade, Voices
 * Festival singers' workshop, 2026-11-28 batch) or "No admission for infant in
 * arms and children aged below 3 years old" (kiki1226).
 */
function sisticMinAge(detail: { tabs?: Array<{ description?: string | null }> | null }) {
  const text = (detail.tabs ?? [])
    .map((t) => t.description ?? "")
    .join(" ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");
  const m =
    /\bchildren (?:aged )?below (?:the age of )?(\d{1,2})(?: years?(?: old)?)? (?:shall|will|may) not be admitted/i.exec(
      text,
    ) ??
    /\bno admission for [^.]{0,40}?children (?:aged )?below (?:the age of )?(\d{1,2})\b/i.exec(
      text,
    );
  return m ? Number(m[1]) : undefined;
}

const sistic: SourceRule = {
  // SISTIC's event page is rendered client-side and carries none of its sale
  // facts; the detail API does (2026-11-08 batch).
  probeUrl(sourceUrl) {
    const alias = sisticAlias(sourceUrl);
    return alias && `${SISTIC_DETAIL_API}?client=1&code=${encodeURIComponent(alias)}`;
  },
  read(page) {
    // page.html is the detail API's JSON (probeUrl).
    let detail: {
      soldout_status?: number | null;
      tabs?: Array<{ description?: string | null }> | null;
      data?: unknown;
      header?: unknown;
    };
    try {
      detail = JSON.parse(page.html);
    } catch {
      return { state: "unknown", reason: "detail API payload is not JSON" };
    }
    if (!detail || typeof detail !== "object")
      return { state: "unknown", reason: "detail API payload is empty" };
    // GRAVITY [G], 2026-11-28 batch: an event SISTIC no longer has (also
    // gone from the listing) answers {"data":[],"header":[]}.
    if (Array.isArray(detail.data) && detail.data.length === 0 && !("tabs" in detail))
      return { state: "gone", reason: "detail API has no such event" };
    if (detail.soldout_status === 1) return { state: "full", reason: "soldout_status 1" };
    const closesAt = sisticSalesEnd(detail);
    const minAge = sisticMinAge(detail);
    return {
      state: "open",
      reason: "on sale",
      ...(closesAt ? { closesAt } : {}),
      ...(minAge !== undefined ? { minAge } : {}),
    };
  },
};

/** Every source with a rule. Others are not probed. ADD a source only after seeing its real markup. */
const AVAILABILITY_RULES = { nlb, eventbrite, meetup, luma, natgallery, nparks, sistic };

export const PROBED_SOURCES: ReadonlySet<string> = new Set(Object.keys(AVAILABILITY_RULES));

const ruleOf = (source: string | null | undefined): SourceRule | undefined =>
  source && PROBED_SOURCES.has(source)
    ? AVAILABILITY_RULES[source as keyof typeof AVAILABILITY_RULES]
    : undefined;

/** The URL to probe for an event. */
export function probeUrl(source: string | null | undefined, sourceUrl: string): string {
  return ruleOf(source)?.probeUrl?.(sourceUrl) ?? sourceUrl.split("?")[0];
}

export function readAvailability(
  source: string | null | undefined,
  page: FetchedPage,
): PageReading {
  const rule = ruleOf(source);
  if (!rule) return { state: "open", reason: "no rule" };
  const gone = rule.gone?.(page);
  if (gone) return { state: "gone", reason: gone };
  if (page.status >= 400) return { state: "unknown", reason: `HTTP ${page.status}` };
  return rule.read(page);
}

const CHILD_AUDIENCE = /child|preschool|toddler|bab(?:y|ies)|famil|kid|all ages/i;
/** A family pick may keep out children younger than this, but not older. */
const FAMILY_MAX_MIN_AGE = 10;
/** Tiers that make a programme a children's session when they are all it lists. */
const CHILDREN_SESSION_AUDIENCE = /child|preschool|toddler|bab(?:y|ies)|parent/i;

const daysBeforeStart = (days: number, startTime: string | null | undefined) =>
  startTime ? Date.parse(startTime) - days * 86_400_000 : NaN;

/**
 * Why registration is already closed when a post goes up on `publishDate`
 * (from 00:00 SGT), or null — "Men Don't Get It!", 2026-11-06 batch.
 */
export function closedBeforePost(
  v: Pick<PageReading, "closesAt" | "closesDaysBefore">,
  startTime: string | null | undefined,
  publishDate: string,
): string | null {
  const postDay = sgtMidnightMs(publishDate);
  if (v.closesAt && Date.parse(v.closesAt) < postDay)
    return `registration closes ${v.closesAt}, before the post`;
  if (v.closesDaysBefore !== undefined && daysBeforeStart(v.closesDaysBefore, startTime) < postDay)
    return `registration closes ${v.closesDaysBefore} days before the event, before the post`;
  return null;
}

/** When registration closes (epoch ms): the earlier of the two deadlines a page states, or null. */
export function signupClosesAt(
  v: Pick<PageReading, "closesAt" | "closesDaysBefore">,
  startTime: string | null | undefined,
): number | null {
  const at = [
    v.closesAt ? Date.parse(v.closesAt) : NaN,
    v.closesDaysBefore !== undefined ? daysBeforeStart(v.closesDaysBefore, startTime) : NaN,
  ].filter(Number.isFinite);
  return at.length ? Math.min(...at) : null;
}

interface Drop {
  state: "full" | "gone" | "online" | "adult" | "children";
  reason: string;
}

export interface AvailabilityVerdict<E> {
  kept: E[];
  dropped: Array<{ title: string } & Drop>;
  /** Kept because the page could not be read — the caller prints them. */
  unknown: Array<{ title: string; reason: string }>;
}

export interface AvailabilityOpts {
  /** Whom the post is for, when the theme is not for everyone. */
  readers?: "families" | "adults";
  /** The day the post goes out: a registration that closes before it is closed. */
  publishDate?: string;
}

/** Why a page that says "open" still keeps the event out of this post. The first match wins. */
const DROPS_AN_OPEN_EVENT: ReadonlyArray<
  (page: PageReading, startTime: string | null | undefined, opts: AvailabilityOpts) => Drop | null
> = [
  // Family theme: an NLB event that lists its audience with no child or
  // family tier is an adult programme, whatever its category says.
  ({ audiences }, _, { readers }) =>
    readers === "families" && audiences?.length && !audiences.some((a) => CHILD_AUDIENCE.test(a))
      ? { state: "adult", reason: audiences.join(", ") }
      : null,
  // Family theme: an event whose admission rules keep out children under 11
  // or older is not a family pick (Voices Festival singers' workshop,
  // 2026-11-28 batch: "children below the age of 11 shall not be admitted").
  ({ minAge }, _, { readers }) =>
    readers === "families" && minAge !== undefined && minAge > FAMILY_MAX_MIN_AGE
      ? { state: "adult", reason: `admits ages ${minAge} and up` }
      : null,
  // friday-night: an NLB event that lists only child and parent tiers is a
  // children's session (Storytime at Choa Chu Kang Library, 2026-11-06 batch).
  ({ audiences }, _, { readers }) =>
    readers === "adults" &&
    audiences?.length &&
    audiences.every((a) => CHILDREN_SESSION_AUDIENCE.test(a))
      ? { state: "children", reason: audiences.join(", ") }
      : null,
  (page, startTime, { publishDate }) => {
    const closed = publishDate ? closedBeforePost(page, startTime, publishDate) : null;
    return closed ? { state: "full", reason: closed } : null;
  },
];

function dropOf(
  page: PageReading,
  startTime: string | null | undefined,
  opts: AvailabilityOpts,
): Drop | null {
  if (page.state === "unknown") return null;
  if (page.state !== "open") return { state: page.state, reason: page.reason };
  for (const rule of DROPS_AN_OPEN_EVENT) {
    const drop = rule(page, startTime, opts);
    if (drop) return drop;
  }
  return null;
}

export async function dropUnavailable<
  E extends {
    title: string;
    source: string | null;
    source_url: string | null;
    start_time?: string | null;
  },
>(
  events: E[],
  probe: (e: E & { source_url: string }) => Promise<PageReading>,
  opts: AvailabilityOpts = {},
): Promise<AvailabilityVerdict<E>> {
  const out: AvailabilityVerdict<E> = { kept: [], dropped: [], unknown: [] };
  for (const e of events) {
    if (!e.source || !e.source_url || !PROBED_SOURCES.has(e.source)) {
      out.kept.push(e);
      continue;
    }
    let page: PageReading;
    try {
      page = await probe(e as E & { source_url: string });
    } catch (err) {
      page = { state: "unknown", reason: err instanceof Error ? err.message : String(err) };
    }
    const drop = dropOf(page, e.start_time, opts);
    if (drop) {
      out.dropped.push({ title: e.title, ...drop });
      continue;
    }
    out.kept.push(e);
    if (page.state === "unknown") out.unknown.push({ title: e.title, reason: page.reason });
  }
  return out;
}
