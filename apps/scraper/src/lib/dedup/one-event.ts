/**
 * Rows that are one event for a reader although `areDuplicates` finds their
 * titles too different, or their starts differ. The site shows one card for them,
 * also when several communities each hold the same activity at the same time: the
 * owner decided that on 2026-12-24 (#742).
 *
 * A wrong answer here hides an event and nobody is told. So each rule names the
 * sources it was checked on, and a pair that no rule knows shows twice.
 */
import { spells } from "../category/category-anchor.js";
import { MONTH, WEEKDAY } from "../dates/schedule-parser.js";
import { alikeInOtherLetters, jaccard, normalise, oneHasAll, wordSet } from "./dedup-utils.js";

export interface Showing {
  title: string;
  source: string;
  start_time: string;
  end_time?: string | null;
  /** Known for the sources in `DESCRIBED` only. */
  description?: string | null;
}

/**
 * The sources whose descriptions the rules below read: onePA's name the community
 * that runs an event, and Eventbrite's are one text under several names. The others
 * have 4 MB of text that no rule needs.
 */
export const DESCRIBED = ["onepa", "eventbrite"];

/** Why the two rows are one event, or null when no rule says so. */
export function whyOneEvent(a: Showing, b: Showing): string | null {
  if (a.source === b.source && ACTIVITY[a.source]) {
    return isOneActivity(a, b) ? "one activity of several communities" : null;
  }
  if (isOnePosting(a, b)) return "one time, alike titles";
  if (isTicketOfShow(a, b)) return "a ticket for a show of the Esplanade";
  return null;
}

/** What a listing says of an activity besides when it is. */
interface Activity {
  /** What people do there: the title without its community and its dates. */
  words: Set<string>;
  /** Who holds it, or "" when the listing does not say. */
  host: string;
  /** The numbers and months in the title: "Session 2", "11 September". */
  numbers: Set<string>;
}

/** The sources where many hosts hold the same activity, and how each names the host. */
const ACTIVITY: Record<string, (row: Showing) => string> = {
  onepa: ({ description }) => communityOf(description ?? ""),
  nlb: ({ title }) => normalise(/(?:@|\bat\b|\|)\s*([^@|]*? Library)\b/i.exec(title)?.[1] ?? ""),
};

/**
 * The community in the brackets that end a onePA description, "(Tampines West CC)".
 * An event without a text has a 📍 line instead, and in that line a room can
 * follow the name: "📍 Limbang CC MPH (Level 2)" (`onepa.ts`).
 */
function communityOf(description: string): string {
  const brackets = /\(([^()]*)\)\s*$/.exec(description)?.[1] ?? "";
  const isRoom = description.startsWith("📍") && !/\b(?:CC|RN|RC|NC)$/.test(brackets);
  return normalise((isRoom ? description : brackets).replace(/\b(CC|RN|RC|NC)\b.*$/s, "$1"));
}

/**
 * The names that a title may give its community, besides the one that runs the
 * event: "[MYT GRC - WOODGROVE]" is an outing of the Woodgrove division. A name
 * that is missing here shows a pair twice; it never hides an event.
 */
const TOWNS = `Admiralty|Aljunied|AMK|Anchorvale|Ang Mo Kio|Ayer Rajah|Bedok|Bendemeer|Bidadari
  |Bishan|Boon Lay|Braddell Heights|Brickland|Buangkok|Bukit Batok|Bukit Gombak|Bukit Panjang
  |Bukit Timah|Buona Vista|Cairnhill|Canberra|Cashew|CCK|Changi|Changkat|Cheng San|Choa Chu Kang
  |Chong Pang|Chua Chu Kang|Ci Yuan|Clementi|Compassvale|Eunos|Fengshan|Fernvale|Fuchun|Gek Poh
  |Geylang Serai|Geylang|Harbourfront|Henderson|Hillview|Hong Kah|Hougang|Hwi Yoh|Jalan Besar
  |Jalan Kayu|Joo Chiat|Jurong Spring|Jurong|Kaki Bukit|Kallang|Kampong Chai Chee|Kampong Glam
  |Kampong Ubi|Katong|Keat Hong|Kebun Baru|Kembangan|Kim Seng|Kolam Ayer|Kovan|Kreta Ayer|Leng Kee
  |Limbang|MacPherson|Marine Parade|Marsiling|Marymount|Mountbatten|Nanyang|Naval Base|Nee Soon
  |Novena|Pasir Ris|Paya Lebar|Pek Kio|Pioneer|Potong Pasir|Punggol|Queenstown|Radin Mas|Rivervale
  |Sembawang|Seletar|Sengkang|Senja|Serangoon|Siglap|Simei|Taman Jurong|Tampines Boulevard|Tampines
  |Tanglin|Tanjong Pagar|Teck Ghee|Telok Blangah|Tengah|Thomson|Tiong Bahru|Toa Payoh|Ulu Pandan
  |West Coast|Whampoa|Woodgrove|Woodlands|YCK|Yew Tee|Yio Chu Kang|Yishun|Yuhua|Zhenghua`;
const BODIES =
  "RN|RCs?|NC|CCs?|CSN|CCC|CCMC|CACC|MAEC|IAECs?|SCEC|AAC|WEC|YN|C2E|GRC|SMC|Community (?:Club|Centre)|" +
  "Residents.{0,3} Network|residents?|constituency|division|zones?|north|south|east|west|central";
const COMMUNITY = new RegExp(String.raw`\b(?:${TOWNS.replace(/\s*\n\s*/g, "")}|${BODIES})\b`, "gi");

const DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
/** "11 September 2026", "5 - 26 Dec", "9Sept2026", "July 2026", "20261224", "27/12/2026", "Sat", "9am". */
const WHEN = [
  String.raw`(?<!\d)(?:20\d{6}|\d{1,4}[./-]\d{1,2}[./-]\d{2,4})(?!\d)`,
  String.raw`(?<!\w)(?:${DAY}(?:\s*[,&–-]\s*|\s+(?:to|and)\s+|\s+))*(?:${DAY}\s*)?${MONTH}(?![a-z])` +
    String.raw`(?:[\s,&'’.–-]*${DAY}(?!\d))*(?:[\s,'’]*20\d\d(?!\d))?`,
  String.raw`(?<!\d)20[23]\d(?!\d)`,
  String.raw`\b${WEEKDAY}\b`,
  String.raw`\b\d{1,2}(?:[.:]\d\d)?\s*[ap]m\b`,
].map((pattern) => new RegExp(pattern, "gi"));
const NUMBER = new RegExp(String.raw`\d+|(?<![a-z])${MONTH}(?![a-z])`, "gi");

/**
 * Words that do not tell one activity from another: "Mid-Autumn Celebration" is the
 * festival, and "Karaoke IG" and "Karaoke Booking" are the room with the microphones.
 */
const NO_ACTIVITY = new Set(
  `a an the at in on of and or for to by with from our your s x celebration celebrations
  celebrating festival party event session sessions booking interest group ig hpb singapore
  strictly only`.split(/\s+/),
);

/** Each row is compared with many others, and its title is read once. */
const activities = new WeakMap<Showing, Activity>();

function activityOf(row: Showing): Activity {
  let activity = activities.get(row);
  if (!activity) {
    const title = row.title.normalize("NFKC");
    const host = ACTIVITY[row.source](row);
    const name = host.split(" ");
    const namesHost = (word: string) => name.some((_, i) => spells(word, name.slice(i)));
    const rest = [COMMUNITY, ...WHEN].reduce((text, out) => text.replace(out, " "), title);
    const words = normalise(rest).split(" ");
    activity = {
      words: new Set(words.filter((word) => !NO_ACTIVITY.has(word) && !namesHost(word))),
      host,
      numbers: new Set(
        [...title.matchAll(NUMBER)].map(([n]) =>
          /\d/.test(n) ? String(Number(n)) : n.slice(0, 3).toLowerCase(),
        ),
      ),
    };
    activities.set(row, activity);
  }
  return activity;
}

const HOUR_MS = 60 * 60 * 1000;
const msBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));
const endOf = (row: Showing) => row.end_time ?? row.start_time;

/**
 * One activity, held at the same time in several communities or with several
 * sign-up pages.
 *
 * - Two communities may start an hour apart: a coach leaves one 15 minutes after
 *   the other. In one community another start is another session.
 * - The runs end within two days of each other. Else the flea market of one day
 *   would hide the one that is open for the rest of the month.
 * - One community can store two sessions with one start while their titles name two
 *   days ("11 September", "19 August"), so there the numbers must agree too.
 */
function isOneActivity(a: Showing, b: Showing): boolean {
  const gap = msBetween(a.start_time, b.start_time);
  if (gap > HOUR_MS) return false;
  if (msBetween(endOf(a), endOf(b)) > 48 * HOUR_MS) return false;

  const [x, y] = [activityOf(a), activityOf(b)];
  const twoHosts = x.host !== "" && y.host !== "" && x.host !== y.host;
  if (!twoHosts && (gap > 0 || !oneHasAll(x.numbers, y.numbers))) return false;
  return isOneName(x.words, y.words) && alikeInOtherLetters(a.title, b.title);
}

/** A word that numbers a thing: "3d", "2", "Group B", "Two-for-One". */
const COUNT = /^(?:\d.*|[a-z]|one|two|three)$/;

function isOneName(a: Set<string>, b: Set<string>): boolean {
  if (![...a].some((word) => word.length > 2 && b.has(word))) return false;
  const differ = [...a, ...b].filter((word) => !a.has(word) || !b.has(word));
  return !differ.some((word) => COUNT.test(word)) && jaccard(a, b) >= 0.8;
}

const SIDE_WORDS = new Set(
  "photobooth photo booth booths flea market markets stall stalls vendor vendors volunteer volunteers hbb only sign up signup registration".split(
    " ",
  ),
);

/**
 * Whether a onePA row is only a sign-up beside another one: for the stalls or the
 * photobooth of a party that has a page of its own.
 */
export function isSignUpFor(row: Showing, event: Showing): boolean {
  if (row.source !== "onepa" || event.source !== "onepa") return false;
  if (row.start_time !== event.start_time) return false;
  const [side, main] = [activityOf(row), activityOf(event)];
  if (side.host !== main.host || !oneHasAll(side.numbers, main.numbers)) return false;
  const more = [...side.words].filter((word) => !main.words.has(word));
  return (
    main.words.size > 0 &&
    more.length > 0 &&
    side.words.size === main.words.size + more.length &&
    more.every((word) => SIDE_WORDS.has(word))
  );
}

/** Where anybody can post an event, so that one organiser posts it here and there. */
const PLATFORMS = new Set(["meetup", "luma", "eventbrite"]);
/** These sell or list an organiser's event too, but have each of their own once. */
const PROGRAMMES = new Set(["sistic", "nlb"]);
const EVERY_POSTING = new Set(["singapore", "sg", "event", "meetup"]);

/**
 * One event that was posted twice. The start and the end are the same, and half of
 * the words: "Botanical Gardens Night Walk!" on Meetup, "Botanic Gardens Night Walk"
 * on Eventbrite. In the 5,000 rows of eight months, each pair like that was one event.
 */
function isOnePosting(a: Showing, b: Showing): boolean {
  const platforms = [a, b].filter(({ source }) => PLATFORMS.has(source)).length;
  const programmes = [a, b].filter(({ source }) => PROGRAMMES.has(source)).length;
  if (platforms === 0 || platforms + programmes < 2) return false;
  if (a.start_time !== b.start_time || !a.end_time || a.end_time !== b.end_time) return false;
  if (a.description && a.description === b.description) return true;

  const [x, y] = [postedWords(a.title), postedWords(b.title)];
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared >= 2 && jaccard(x, y) >= 0.5 && alikeInOtherLetters(a.title, b.title);
}

function postedWords(title: string): Set<string> {
  const singular = [...wordSet(normalise(title))].map((word) =>
    word.replace(/(?<=\w{3}[^s])s$/, ""),
  );
  return new Set(singular.filter((word) => !EVERY_POSTING.has(word)));
}

/**
 * SISTIC sells the shows of the Esplanade under longer titles: "SOLO" there is
 * "Esplanade Presents | Huayi 华艺节 SOLO 一部关于自由单身的音乐剧" here. One start and every
 * word of the shorter title make them one show.
 */
function isTicketOfShow(a: Showing, b: Showing): boolean {
  if (![a, b].some(({ source }) => source === "esplanade")) return false;
  if (![a, b].some(({ source }) => source === "sistic")) return false;
  if (a.start_time !== b.start_time) return false;
  const [x, y] = [a, b].map(({ title }) => wordSet(normalise(title)));
  return x.size > 0 && y.size > 0 && oneHasAll(x, y) && alikeInOtherLetters(a.title, b.title);
}
