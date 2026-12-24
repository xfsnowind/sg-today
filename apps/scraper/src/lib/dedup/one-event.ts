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
import { MONTH_MAP } from "../dates/date-utils.js";
import { MONTH, WEEKDAY } from "../dates/schedule-parser.js";
import { sgtDate } from "../dates/sgt-time.js";
import {
  alikeInOtherLetters,
  jaccard,
  normalise,
  oneHasAll,
  wordSet,
  wordsNotInLatin,
} from "./dedup-utils.js";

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

const FOR_SOME = [
  String.raw`\b(?:residents?|members?)\b(?!\s+(?:can|may|are|will)\b)[^.\n]{0,80}\bonly\b`,
  String.raw`\b(?:only|strictly|exclusive(?:ly)?)\b[^.\n]{0,30}\b(?:for|to)\b[^.\n]{0,60}\b(?:residents?|members?)\b`,
].map((pattern) => new RegExp(pattern, "i"));

/** "The Criterion Residents Only", "Exclusively for residents of Regent Grove": not everybody can go. */
export function isForSome({ title, description }: Showing): boolean {
  return FOR_SOME.some((re) => re.test(title) || re.test(description ?? ""));
}

/**
 * What SISTIC writes in front of the exhibitions that a ticket of ArtScience Museum is for.
 * It reads as the place that ends a title, so that all of them were one event (#849).
 */
const MUSEUM = /^ArtScience Museum at Marina Bay Sands\W+(?:The Museum Ticket\W+)?/i;

export const withoutMuseum = (title: string) => title.replace(MUSEUM, "");

/**
 * The exhibitions that a row can be the card of, or the ticket for: "<museum> ® - teamLab Future
 * World + Es Devlin: A Memory Palace" is for two. A row of VisitSG is one of a museum when it has
 * the name of one.
 */
export function exhibitionsOf({ title, source }: Showing): string[] {
  if (source === "visitsg") return [normalise(title)];
  if (source !== "sistic" || !MUSEUM.test(title)) return [];
  return withoutMuseum(title).split(" + ").map(normalise);
}

/** Why the two rows are one event, or null when no rule says so. */
export function whyOneEvent(a: Showing, b: Showing): string | null {
  if (a.source === b.source && ACTIVITY[a.source]) {
    return isOneActivity(a, b) ? "one activity of several communities" : null;
  }
  if (isTicketOfConference(a, b)) return "two tickets with one text";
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
  /** The days in the title as "12-19", or the day it starts on when the title has none. */
  days: string[];
  /** Whether it lets a room or a stall, and is no activity to come to. */
  isForHire: boolean;
  /** "5-12", the ages it is for, or "" when the text gives no range. */
  ages: string;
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

/** The days that a title names, each as "12-19". In `year`, "26" for 2026, "(May 26)" names none. */
function daysIn(title: string, year: string): string[] {
  const two = (n: string | number) => String(n).padStart(2, "0");
  const inDigits = [...title.matchAll(WHEN[0])].map(([date]) => {
    const [, month, day] =
      /^20\d\d(\d\d)(\d\d)$/.exec(date) ?? /^20\d\d\D(\d+)\D(\d+)$/.exec(date) ?? [];
    const [d, m] = day ? [day, month] : date.split(/\D/);
    return `${two(m)}-${two(d)}`;
  });
  const inWords = [...title.matchAll(WHEN[1])].flatMap(([date]) => {
    const month = new RegExp(MONTH, "i").exec(date)![0].slice(0, 3).toLowerCase();
    const days = date.match(/(?<!\d)\d{1,2}(?!\d)/g) ?? [];
    if (days[0] === year && /^\D+\d+$/.test(date)) return [];
    return days.map((day) => `${two(MONTH_MAP[month] + 1)}-${two(day)}`);
  });
  return [...new Set([...inDigits, ...inWords])];
}
const withoutDates = (title: string) => WHEN.reduce((text, out) => text.replace(out, " "), title);
const NUMBER = new RegExp(String.raw`\d+|(?<![a-z])${MONTH}(?![a-z])`, "gi");

/**
 * Words that do not tell one activity from another: "Mid-Autumn Celebration" is the
 * festival, and "Karaoke IG" is the karaoke session. "Booking" does tell one, but by
 * `isForHire`, so that two rooms for hire are still one activity.
 */
const NO_ACTIVITY = new Set(
  `a an the at in on of and or for to by with from our your s x celebration celebrations
  celebrating festival party event session sessions booking interest group ig hpb singapore
  strictly only`.split(/\s+/),
);

/** Each row is compared with many others, and its title is read once. */
const activities = new WeakMap<Showing, Activity>();

/** "KARAOKE BOOKING FOR OCTOBER", and the texts that say it where the title does not. */
const HIRE_TITLE = /\b(?:booking|rental|for hire)\b/i;
const HIRE_TEXT = new RegExp(
  String.raw`\b(?:(?:before|group|make a|successful|available for)\s+booking|booking\s+(?:of\s+karaoke|fee)|` +
    String.raw`rental|vendor\s+fee|(?:per|each|your|own)\s+(?:stall|booth)|stall\s*(?:holder|owner|lot|allocation)s?|` +
    String.raw`booth\s+(?:number|space|holder)s?)\b`,
  "i",
);
const AGES = /\bage[ds]?\b(?:\s+group)?\s*:?\s*(\d{1,2})\s*(?:[-–]|to)\s*(\d{1,2})\b/i;

function activityOf(row: Showing): Activity {
  let activity = activities.get(row);
  if (!activity) {
    const title = row.title.normalize("NFKC");
    const host = ACTIVITY[row.source](row);
    const name = host.split(" ");
    const namesHost = (word: string) => name.some((_, i) => spells(word, name.slice(i)));
    const words = normalise(withoutDates(title.replace(COMMUNITY, " "))).split(" ");
    const start = sgtDate(row.start_time);
    const days = daysIn(title, start.slice(2, 4));
    activity = {
      words: new Set(words.filter((word) => !NO_ACTIVITY.has(word) && !namesHost(word))),
      host,
      numbers: new Set(
        [...title.matchAll(NUMBER)].map(([n]) =>
          /\d/.test(n) ? String(Number(n)) : n.slice(0, 3).toLowerCase(),
        ),
      ),
      days: days.length > 0 ? days : [start.slice(5)],
      isForHire: HIRE_TITLE.test(title) || HIRE_TEXT.test(row.description ?? ""),
      ages:
        AGES.exec(`${title}\n${row.description ?? ""}`)
          ?.slice(1)
          .join("-") ?? "",
    };
    activities.set(row, activity);
  }
  return activity;
}

const HOUR_MS = 60 * 60 * 1000;
const msBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));
const endOf = (row: Showing) => row.end_time ?? row.start_time;

/**
 * Whether the later one begins before the earlier one is over. A weekly class ends on
 * its last day, so what counts is the time of day of that end. Without an end only one
 * start is an overlap.
 */
function overlap(a: Showing, b: Showing): boolean {
  const gap = msBetween(a.start_time, b.start_time);
  if (gap === 0) return true;
  if (!a.end_time || !b.end_time) return false;
  const first = Date.parse(a.start_time) < Date.parse(b.start_time) ? a : b;
  return gap < msBetween(first.start_time, endOf(first)) % (24 * HOUR_MS);
}

/**
 * One activity, held at the same time in several communities or with several
 * sign-up pages.
 *
 * - Two communities may start an hour apart, as long as the two overlap: a coach leaves
 *   one 15 minutes after the other. Who misses the storytime of 14:00 to 14:30 can still
 *   go to the one of 15:00. In one community another start is another session.
 * - The runs end within two days of each other. Else the flea market of one day
 *   would hide the one that is open for the rest of the month.
 * - One community can store two sessions with one start while their titles name two
 *   days ("11 September", "19 August"), so there the numbers must agree too.
 * - A title can name another day than the one the source starts it on: "19 Dec" for a run
 *   from the 18th. A reader who wants the 18th would see only that card.
 * - A room or a stall for hire is no visit to the event, and never hides it.
 */
function isOneActivity(a: Showing, b: Showing): boolean {
  const gap = msBetween(a.start_time, b.start_time);
  if (gap > HOUR_MS || !overlap(a, b)) return false;
  if (msBetween(endOf(a), endOf(b)) > 48 * HOUR_MS) return false;

  const [x, y] = [activityOf(a), activityOf(b)];
  const twoHosts = x.host !== "" && y.host !== "" && x.host !== y.host;
  if (!twoHosts && (gap > 0 || !oneHasAll(x.numbers, y.numbers))) return false;
  if (x.days.length === 1 && y.days.length === 1 && x.days[0] !== y.days[0]) return false;
  if (x.isForHire !== y.isForHire || (x.ages && y.ages && x.ages !== y.ages)) return false;
  return isOneName(x.words, y.words) && isOneLanguage(a.title, b.title);
}

/** One talk in English and one with a Chinese name can be in two languages. */
function isOneLanguage(a: string, b: string): boolean {
  const [x, y] = [wordsNotInLatin(a), wordsNotInLatin(b)];
  return (x.size === 0) === (y.size === 0) && oneHasAll(x, y);
}

/** A word that numbers a thing: "3d", "u12", "2", "Group B", "Two-for-One". */
const COUNT = /^(?:.*\d.*|[a-z]|one|two|three|first|second|third)$/;
/** The words that say for whom an activity is, and at which level. */
const FOR_WHOM = `senior seniors elderly adult adults family families parent parents kid kids child
  children youth youths teen teens toddler toddlers baby babies women ladies men couple couples
  single singles member members beginner beginners basic basics intermediate advanced novice`;
const LANGUAGES =
  "english mandarin chinese malay tamil hindi japanese korean cantonese hokkien teochew".split(" ");
/** Where it is no language, and a title of the same event often leaves it out. */
const CHINESE_OF_NEW_YEAR = /\bchinese (?=(?:lunar )?new year\b)/g;

/** The words of a sign-up beside an event. */
const SIDE_WORDS = new Set(
  `photobooth photo booth booths flea market markets stall stalls vendor vendors volunteer
  volunteers hbb sign up signup registration`.split(/\s+/),
);
/** One of these in one title only makes two events, however long the titles are. */
const APART = new Set([...FOR_WHOM.split(/\s+/), ...LANGUAGES, ...SIDE_WORDS]);

/**
 * Whether two titles of ONE source name different languages: "National Orchid Garden Tour"
 * and "National Orchid Garden Japanese Tour" are two tours (#837). Each mention counts, for
 * the tour of a Japanese garden in Japanese.
 *
 * Another source can leave the word out of the same event: a library adds "| Read Chinese"
 * to the games afternoon that Meetup lists without it.
 */
export function isOtherLanguage(a: string, b: string): boolean {
  const [x, y] = [a, b].map((title) =>
    normalise(title)
      .replace(CHINESE_OF_NEW_YEAR, "")
      .split(" ")
      .filter((word) => LANGUAGES.includes(word))
      .sort()
      .join(" "),
  );
  return x !== y;
}

/** Whether only one of the names has a number or a word that keeps two events apart. */
function isForOthers(a: Set<string>, b: Set<string>): boolean {
  const differ = [...a, ...b].filter((word) => !a.has(word) || !b.has(word));
  return differ.some((word) => COUNT.test(word) || APART.has(word));
}

function isOneName(a: Set<string>, b: Set<string>): boolean {
  if (![...a].some((word) => word.length > 2 && b.has(word))) return false;
  return !isForOthers(a, b) && jaccard(a, b) >= 0.8;
}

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

/**
 * Two Eventbrite pages of one conference, each with the ticket for another visitor:
 * "ADC Asia Congress (#ADCAsia) | Solution Provider" and "… | BioPharma | Outside Asia".
 * They have one start, one end, one text and one name in front of the ticket.
 *
 * Nothing less is enough. One organiser can hold two courses at one time and write one
 * text for both, and Meetup and Eventbrite have two texts for one walk, so that walk
 * shows twice.
 */
function isTicketOfConference(a: Showing, b: Showing): boolean {
  if (a.source !== "eventbrite" || b.source !== "eventbrite") return false;
  if (a.start_time !== b.start_time || !a.end_time || a.end_time !== b.end_time) return false;
  if (!a.description || a.description !== b.description) return false;
  const [x, y] = [a, b].map(({ title }) => normalise(withoutDates(title.split(/[|(]/)[0])));
  const [allOfA, allOfB] = [a, b].map(({ title }) => wordSet(normalise(withoutDates(title))));
  return x !== "" && x === y && !isForOthers(allOfA, allOfB);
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
