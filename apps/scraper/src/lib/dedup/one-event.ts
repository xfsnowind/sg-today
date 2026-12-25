/**
 * Rows that are one event for a reader although `areDuplicates` finds their
 * titles too different, or their starts differ (#742). And rows of one source that
 * are two events although their titles are alike, because each is at a place of its
 * own: the owner decided on 2026-12-25 that the site shows them all (#852).
 *
 * A wrong answer here hides an event and nobody is told. So each rule names the
 * sources it was checked on, and a pair that no rule knows shows twice.
 */
import { spells } from "../category/category-anchor.js";
import { MONTH_MAP } from "../dates/date-utils.js";
import { MONTH, WEEKDAY } from "../dates/schedule-parser.js";
import { sgtDate } from "../dates/sgt-time.js";
import { withoutPlace } from "../handlers/onepa-description.js";
import { PLACES, TOWNS } from "../handlers/singapore-towns.js";
import {
  alikeInOtherLetters,
  jaccard,
  normalise,
  oneHasAll,
  stripVenueSuffix,
  wordSet,
  wordsNotInLatin,
} from "./dedup-utils.js";

export interface Showing {
  title: string;
  source: string;
  start_time: string;
  end_time?: string | null;
  /** Known for the sources in `DESCRIBED`, and for a meetup that `isOnEventbrite` finds. */
  description?: string | null;
  source_url?: string | null;
  /**
   * What its cheapest ticket costs. Only for the rows of `pricesToRead`, and only when the source
   * gave a price.
   */
  lowest?: { price: number; currency: string | null };
}

/**
 * The sources whose descriptions the rules below read: onePA's name the community
 * that runs an event, NLB's the library, SISTIC's are the hall, and Eventbrite's are one
 * text under several names. The others have 2 MB of text that no rule needs.
 */
export const DESCRIBED = ["onepa", "nlb", "eventbrite", "sistic"];

const FOR_SOME = [
  String.raw`\b(?:residents?|members?)\b(?!\s+(?:can|may|are|will)\b)[^.\n]{0,80}\bonly\b`,
  String.raw`\b(?:only|strictly|exclusive(?:ly)?)\b[^.\n]{0,30}\b(?:for|to)\b[^.\n]{0,60}\b(?:residents?|members?)\b`,
].map((pattern) => new RegExp(pattern, "i"));

/** "The Criterion Residents Only", "Exclusively for residents of Regent Grove": not everybody can go. */
export function isForSome(row: Showing): boolean {
  // The place can be a "Residents' Network Centre".
  const text = withoutPlace(row);
  return FOR_SOME.some((re) => re.test(row.title) || re.test(text));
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
  if (a.source === "onepa" && b.source === "onepa") {
    return isOneActivity(a, b) ? "one event with several sign-up pages" : null;
  }
  if (isTicketOfConference(a, b)) return "two tickets with one text";
  if (isTicketOfShow(a, b)) return "a ticket for a show of the Esplanade";
  if (isOneEvening(a, b)) return "one evening that two sell";
  return null;
}

/** What a onePA page says of an activity besides when it is. */
interface Activity {
  /** What people do there: the title without its community and its dates. */
  words: Set<string>;
  /** The community that holds it, or "" when the page does not say. */
  host: string;
  /** The words of its text, without that community at the end. */
  text: Set<string>;
  /** The numbers and dates in the title: "Session 2" is "2", "11 September" is "09-11". */
  numbers: Set<string>;
  /** The days that the title names, or the day it starts. */
  days: string[];
}

const LAST_BRACKETS = /\(([^()]*)\)\s*$/;

/**
 * The community in the brackets that end a onePA description, "(Tampines West CC)".
 * An event without a text has a 📍 line instead, and in that line a room can
 * follow the name: "📍 Limbang CC MPH (Level 2)" (`onepa-description.ts`).
 */
function communityOf(description: string): string {
  const brackets = LAST_BRACKETS.exec(description)?.[1] ?? "";
  const isRoom = description.startsWith("📍") && !/\b(?:CC|RN|RC|NC)$/.test(brackets);
  return normalise((isRoom ? description : brackets).replace(/\b(CC|RN|RC|NC)\b.*$/s, "$1"));
}

/**
 * The names that a title may give its community, besides the one that runs the
 * event: "[MYT GRC - WOODGROVE]" is an outing of the Woodgrove division. A name
 * that is missing here shows a pair twice; it never hides an event.
 */
const BODIES =
  "RN|RCs?|NC|CCs?|CSN|CCC|CCMC|CACC|MAEC|IAECs?|SCEC|AAC|WEC|YN|C2E|GRC|SMC|Community (?:Club|Centre)|" +
  "Residents.{0,3} Network|residents?|constituency|division|zones?|north|south|east|west|central";
const COMMUNITY = new RegExp(String.raw`\b(?:${TOWNS}|${BODIES})\b`, "gi");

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

/**
 * The dates that a title names, however it writes them: a day as "12-19", and a month
 * without a day as "12". In `year`, "26" for 2026, "(May 26)" is a month.
 */
function datesIn(title: string, year: string): string[] {
  const two = (n: string | number) => String(n).padStart(2, "0");
  const inDigits = [...title.matchAll(WHEN[0])].map(([date]) => {
    const [, month, day] =
      /^20\d\d(\d\d)(\d\d)$/.exec(date) ?? /^20\d\d\D(\d+)\D(\d+)$/.exec(date) ?? [];
    const [d, m] = day ? [day, month] : date.split(/\D/);
    return `${two(m)}-${two(d)}`;
  });
  const inWords = [...title.matchAll(WHEN[1])].flatMap(([date]) => {
    const name = new RegExp(MONTH, "i").exec(date)![0].slice(0, 3).toLowerCase();
    const month = two(MONTH_MAP[name] + 1);
    const days = date
      .replace(new RegExp(String.raw`(?<=\D)${year}$`), "")
      .match(/(?<!\d)\d{1,2}(?!\d)/g);
    return days?.map((day) => `${month}-${two(day)}`) ?? [month];
  });
  return [...new Set([...inDigits, ...inWords])];
}

const withoutDates = (title: string) => WHEN.reduce((text, out) => text.replace(out, " "), title);

/**
 * Words that do not tell one activity from another: "Mid-Autumn Celebration" is the
 * festival, and "Karaoke IG" is the karaoke session. "Karaoke Booking" is a room for hire.
 */
const NO_ACTIVITY = new Set(
  `a an the at in on of and or for to by with from our your s x celebration celebrations
  celebrating festival party event session sessions interest group ig hpb singapore
  strictly only`.split(/\s+/),
);

/** Each row is compared with many others, and its title is read once. */
const activities = new WeakMap<Showing, Activity>();

function activityOf(row: Showing): Activity {
  let activity = activities.get(row);
  if (!activity) {
    const title = row.title.normalize("NFKC");
    const description = withoutPlace(row);
    const host = communityOf(description);
    const name = host.split(" ");
    const namesHost = (word: string) => name.some((_, i) => spells(word, name.slice(i)));
    const words = normalise(withoutDates(title.replace(COMMUNITY, " "))).split(" ");
    const start = sgtDate(row.start_time);
    const dates = datesIn(title, start.slice(2, 4));
    const days = dates.filter((date) => date.includes("-"));
    activity = {
      words: new Set(words.filter((word) => !NO_ACTIVITY.has(word) && !namesHost(word))),
      host,
      text: wordSet(normalise(description.replace(LAST_BRACKETS, ""))),
      numbers: new Set([
        ...(withoutDates(title).match(/\d+/g) ?? []).map((n) => `${Number(n)}`),
        ...dates,
      ]),
      days: days.length > 0 ? days : [start.slice(5)],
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

/** NLB writes the library in front of its text, and "Others" or "N/A" for any other place (`nlb.ts`). */
const LIBRARY_OF_TEXT = /^📍 (?!(?:Others|N\/A)(?: —|$))(.+?)(?: —|$)/;
/** In a title it can stand behind a bar: "Fantastical Tales | Bishan Library". */
const LIBRARY_OF_TITLE = /(?:@|\bat\b|\|)\s*([^@|]*? Library)\b/i;

function libraryOf({ title, source, description }: Showing): string {
  if (source !== "nlb") return "";
  const name = LIBRARY_OF_TEXT.exec(description ?? "") ?? LIBRARY_OF_TITLE.exec(title);
  // Titles call the National Library Building by its short name.
  return normalise(name?.[1] ?? "").replace(/^national library$/, "$& building");
}

/** The words of the place behind "@" or "at", up to a bracket, a bar or a dash. */
function placeBehind(name: string): Set<string> {
  const [suffix] = name
    .trim()
    .slice(stripVenueSuffix(name).length)
    .split(/[([|]|\s[-–—]\s/);
  return wordSet(normalise(withoutDates(suffix)));
}

/** A club can be called after its place: "PAssion Wave @ Sembawang". A long title is cut before it. */
const placeOfClub = ({ description }: Showing) =>
  placeBehind(LAST_BRACKETS.exec(description ?? "")?.[1] ?? "");

/** "Level 4", "#04-01", "2nd Floor": two pages can write one room in two ways. */
const ROOM =
  /#\s*\S+|\b(?:floor|hall|level|lvl|room|storey|studio|unit)\s*\d[\d-]*|\b\d+(?:st|nd|rd|th)\s+(?:floor|level|storey)\b/gi;

/** "BBQ Pit at Blk 75 and Blk 76 (Mulberry RN)" is 75 and 76, and no number in the brackets counts. */
const numbersOfPlace = ({ description }: Showing): string[] =>
  /^📍 ([^—(]*)/
    .exec(description ?? "")?.[1]
    .replace(ROOM, " ")
    .match(/\d+/g) ?? [];

/** Whether both 📍 lines have numbers, of a block or a bus stop, and share none. */
function areTwoAddresses(a: Showing, b: Showing): boolean {
  const [x, y] = [numbersOfPlace(a), numbersOfPlace(b)];
  return x.length > 0 && y.length > 0 && !x.some((number) => y.includes(number));
}

/** How many words two texts must share: a short one is a phrase that every community writes. */
const ONE_TEXT_WORDS = 30;

/**
 * Whether two communities have one text, so that both pages are for one event. A text that
 * names its own community is about what that community holds.
 */
function isOneText(a: Activity, b: Activity): boolean {
  const shared = [...a.text].filter((word) => b.text.has(word));
  if (shared.length < ONE_TEXT_WORDS || jaccard(a.text, b.text) < 0.8) return false;
  const [x, y] = [a, b].map(({ host }) => wordSet(host));
  const isOwn = (word: string) => x.has(word) !== y.has(word);
  return ![...a.text, ...b.text].some(
    (word) => isOwn(word) && a.text.has(word) !== b.text.has(word),
  );
}

const areTwoHosts = (a: Activity, b: Activity) =>
  a.host !== "" && b.host !== "" && a.host !== b.host;

/**
 * Whether two rows of ONE source are at two places, so that each has a card (#852): their
 * titles or their onePA addresses name two, or two libraries or communities hold them.
 * "Novena Square" and "Velocity Novena Square" are one place, but Jurong and Jurong West
 * are two libraries.
 */
export function isElsewhere(a: Showing, b: Showing): boolean {
  const [library, other] = [libraryOf(a), libraryOf(b)];
  if (library && other) return library !== other;
  if (!oneHasAll(placeBehind(a.title), placeBehind(b.title))) return true;
  if (a.source !== "onepa") return false;
  if (!oneHasAll(placeOfClub(a), placeOfClub(b)) || areTwoAddresses(a, b)) return true;
  const [x, y] = [activityOf(a), activityOf(b)];
  return areTwoHosts(x, y) && !isOneText(x, y);
}

/**
 * One activity with several sign-up pages, of one community or of several.
 *
 * - Two communities may start an hour apart, as long as the two overlap: a coach leaves
 *   one 15 minutes after the other. In one community another start is another session.
 * - The runs end within two days of each other. Else the flea market of one day
 *   would hide the one that is open for the rest of the month.
 * - The numbers and dates in the titles agree: one community can store two sessions with
 *   one start while their titles name two days ("11 September", "19 August"), and two zones
 *   that have one text each decorate their own blocks ("Z1", "Z4").
 * - A title can name another day than the one the source starts it on: "19 Dec" for a run
 *   from the 18th. A reader who wants the 18th would see only that card.
 */
function isOneActivity(a: Showing, b: Showing): boolean {
  const gap = msBetween(a.start_time, b.start_time);
  if (gap > HOUR_MS || !overlap(a, b)) return false;
  if (msBetween(endOf(a), endOf(b)) > 48 * HOUR_MS || isElsewhere(a, b)) return false;

  const [x, y] = [activityOf(a), activityOf(b)];
  if (gap > 0 && !areTwoHosts(x, y)) return false;
  if (x.days.length === 1 && y.days.length === 1 && x.days[0] !== y.days[0]) return false;
  if (!oneHasAll(x.numbers, y.numbers)) return false;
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
const FOR_WHOM = new Set(
  `senior seniors elderly adult adults family families parent parents kid kids child
  children youth youths teen teens toddler toddlers baby babies women ladies men couple couples
  single singles member members beginner beginners basic basics intermediate advanced novice`.split(
    /\s+/,
  ),
);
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
const APART = new Set([...FOR_WHOM, ...LANGUAGES, ...SIDE_WORDS]);

/** The languages that a title names, each mention. */
const languagesIn = (title: string) =>
  normalise(title)
    .replace(CHINESE_OF_NEW_YEAR, "")
    .split(" ")
    .filter((word) => LANGUAGES.includes(word));

/**
 * Whether two titles of ONE source name different languages: "National Orchid Garden Tour"
 * and "National Orchid Garden Japanese Tour" are two tours (#837). Each mention counts, for
 * the tour of a Japanese garden in Japanese.
 *
 * Another source can leave the word out of the same event: a library adds "| Read Chinese"
 * to the games afternoon that Meetup lists without it.
 */
export function isOtherLanguage(a: string, b: string): boolean {
  const [x, y] = [a, b].map((title) => languagesIn(title).sort().join(" "));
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
 * The conference that an Eventbrite page sells a ticket for: its start, its end, its text and
 * the name in front of the ticket. Null for a page without one of them.
 */
export function conferenceOf(page: Showing): string | null {
  const { source, title, start_time, end_time, description } = page;
  if (source !== "eventbrite" || !end_time || !description) return null;
  const name = normalise(withoutDates(title.split(/[|(]/)[0]));
  return name ? [start_time, end_time, name, description].join("\n") : null;
}

/**
 * Two Eventbrite pages of one conference, each with the ticket for another visitor:
 * "ADC Asia Congress (#ADCAsia) | Solution Provider" and "… | BioPharma | Outside Asia".
 *
 * Nothing less is enough. One organiser can hold two courses at one time and write one
 * text for both, and Meetup and Eventbrite have two texts for one walk, so that walk
 * shows twice.
 */
export function isTicketOfConference(a: Showing, b: Showing): boolean {
  if (a.start_time !== b.start_time || a.description !== b.description) return false;
  const conference = conferenceOf(a);
  if (!conference || conference !== conferenceOf(b)) return false;
  const [allOfA, allOfB] = [a, b].map(({ title }) => wordSet(normalise(withoutDates(title))));
  return !isForOthers(allOfA, allOfB);
}

/** The words of a title that any evening out can have. */
const ANY_EVENING = new Set([
  ...NO_ACTIVITY,
  ..."live music night nights evening evenings social socials show shows concert concerts".split(
    " ",
  ),
]);

/**
 * What a hall has on in one run of evenings: its start, its last end, the hall and the words of the
 * title besides those of any evening. Null for a title that does not name the hall, and for one that
 * says no more.
 */
export function eveningOf(page: Showing): string | null {
  const { source, title, start_time, end_time, description } = page;
  const hall = normalise(description ?? "");
  if (source !== "sistic" || !end_time || !hall) return null;
  const ofHall = new Set(hall.split(" "));
  const words = normalise(title)
    .split(" ")
    .filter((word) => !ANY_EVENING.has(word));
  if (!words.some((word) => ofHall.has(word)) || words.every((word) => ofHall.has(word)))
    return null;
  const all = new Set([...words, ...wordsNotInLatin(title)]);
  return [start_time, end_time, hall, ...[...all].sort()].join("\n");
}

/**
 * Two pages of SISTIC for one evening, one from the hotel and one from the organiser: "The Lobby
 * Lounge: Live Jazz Night" and "The Jazz Social at The Lobby Lounge" (#896). A studio has several
 * workshops at one time and at one price, so the titles must say the same too.
 */
function isOneEvening(a: Showing, b: Showing): boolean {
  if (!a.lowest || !b.lowest || a.lowest.currency !== b.lowest.currency) return false;
  if (a.lowest.price !== b.lowest.price) return false;
  const evening = eveningOf(a);
  return evening !== null && evening === eveningOf(b);
}

/** "loungeasia", from the address of a meetup. */
export const groupOf = ({ source_url }: Showing): string | null =>
  /\bmeetup\.com\/([\w-]+)\/events\//i
    .exec(source_url ?? "")?.[1]
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase() || null;

/**
 * Whether the one can be the page where the group of the other sells its meetup: one start, one end,
 * and the page has the name of the group in its title (#896). Whether it is, its text tells.
 */
export function isOnEventbrite(a: Showing, b: Showing): boolean {
  const meetup = [a, b].find(({ source }) => source === "meetup");
  const page = [a, b].find(({ source }) => source === "eventbrite");
  if (!meetup || !page || !a.end_time) return false;
  if (a.start_time !== b.start_time || a.end_time !== b.end_time) return false;
  const group = [...(groupOf(meetup) ?? "")].join(" ?");
  return group !== "" && new RegExp(`\\b${group}\\b`).test(normalise(page.title));
}

/**
 * Whether these meetups of one group are one kind: all have one title, on two days at least. The 26 of
 * Lounge Asia do. One that is known alone does not tell what else its group holds.
 */
export function holdsOneKind(meetups: Showing[]): boolean {
  const titles = new Set(meetups.map(({ title }) => normalise(withoutDates(title))));
  return titles.size === 1 && new Set(meetups.map(({ start_time }) => start_time)).size > 1;
}

const PLACE = new RegExp(String.raw`\b(?:${PLACES})\b`, "gi");
/** What the page of a group can add to the name of its meetup: these words say nothing of what it is. */
const ANY_MEETUP = new Set([...ANY_EVENING, "friendly", "international", "meetup"]);

/** The words of a title that tell for whom an event is, at which level and where. */
function whoAndWhere(title: string): Set<string> {
  const words = normalise(title).split(" ");
  return new Set([
    ...words.filter((word) => FOR_WHOM.has(word)),
    ...(title.match(PLACE) ?? []).map(normalise),
    ...placeBehind(title),
  ]);
}

const isSame = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((word) => b.has(word));

/**
 * Whether the page is for this meetup, of two for which `isOnEventbrite` holds:
 *
 * - It has the text of the meetup, in short: three in five of its words, and ten at least. In the
 *   catalogue of 2026-12-25 one pair has three in four, and no other pair of the two sources with one
 *   start and one end has more than one in three.
 * - A group can have one text for all that it holds. So the title of the page says nothing that the
 *   title of the meetup does not, both name what it is, and they agree on its number, for whom it is and where.
 */
export function isItsPage(a: Showing, b: Showing): boolean {
  const [meetup, page] = a.source === "meetup" ? [a, b] : [b, a];
  const [x, y] = [activityOf(meetup), activityOf(page)];
  const shared = [...x.text].filter((word) => y.text.has(word)).length;
  if (shared < 10 || shared < 0.6 * Math.min(x.text.size, y.text.size)) return false;

  const group = groupOf(meetup) ?? "";
  const [its, said] = [meetup, page].map(({ title }) => wordSet(normalise(withoutDates(title))));
  const isSaid = [...said].every((word) => its.has(word) || ANY_MEETUP.has(word));
  const isNamed = [...said].some(
    (word) => its.has(word) && !ANY_EVENING.has(word) && !group.includes(word),
  );
  return (
    isSaid &&
    isNamed &&
    isSame(x.numbers, y.numbers) &&
    oneHasAll(new Set(languagesIn(meetup.title)), new Set(languagesIn(page.title))) &&
    isSame(whoAndWhere(meetup.title), whoAndWhere(page.title))
  );
}

/**
 * SISTIC sells the shows of the Esplanade under longer titles: "SOLO" there is
 * "Esplanade Presents | Huayi 华艺节 SOLO 一部关于自由单身的音乐剧" here. One start and every
 * word of the shorter title make them one show. On a later day of a run the start says less,
 * and every word of "Us" is in many titles, so there the ticket has to name the show.
 */
function isTicketOfShow(a: Showing, b: Showing): boolean {
  const show = [a, b].find(({ source }) => source === "esplanade");
  const ticket = [a, b].find(({ source }) => source === "sistic");
  if (!show || !ticket) return false;
  const [x, y] = [show, ticket].map(({ title }) => wordSet(normalise(title)));
  const isAlike =
    x.size > 0 && y.size > 0 && oneHasAll(x, y) && alikeInOtherLetters(show.title, ticket.title);
  if (!isAlike || show.start_time === ticket.start_time) return isAlike;
  return isRestOfRun(show, ticket) && namesShow(ticket.title, show.title);
}

/**
 * Whether the ticket is for what is left of the show's run: it starts on a later day and ends on
 * the same one. SISTIC moves the start of a run to its next show, and the Esplanade keeps the
 * first one (#876). A ticket that ends before is for a part, such as the pass for a festival.
 */
export function isRestOfRun(show: Showing, ticket: Showing): boolean {
  if (show.source !== "esplanade" || ticket.source !== "sistic" || !show.end_time) return false;
  return (
    sgtDate(ticket.start_time) > sgtDate(show.start_time) &&
    sgtDate(ticket.end_time ?? ticket.start_time) === sgtDate(show.end_time)
  );
}

/**
 * Whether a ticket names the show: both titles are long, or a short one is a part of the ticket's
 * title or follows "Esplanade Presents" in it. "Jazz Insights with Gabrielle Cavassa" is a talk,
 * and not her concert.
 */
function namesShow(ticket: string, show: string): boolean {
  const name = normalise(show);
  const title = normalise(ticket);
  if ([name, title].every((text) => wordSet(text).size >= 3)) return true;
  if (ticket.split(/[|:]/).some((part) => normalise(part) === name)) return true;
  const isAbout = [" with ", " by ", " featuring "].some((word) => title.includes(word + name));
  return /^\W*Esplanade Presents\b/i.test(ticket) && !isAbout;
}
