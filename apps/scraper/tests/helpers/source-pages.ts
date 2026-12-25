/**
 * The smallest page of every site that its source reads an event from, and a site
 * made of such pages. Event number `n` of a site is `<site>Event(n)`, `<site>Card(n)`
 * or the like, so a test can ask for as many as it needs.
 */
import { page, type Answer } from "./stub-site.js";

/** What a site sends: a text, or an object sent as JSON. */
export type Body = string | object;

/**
 * A site that answers each request with what its address starts with, the longest
 * start first.
 */
export function siteWith(pages: Record<string, Body | Answer>): Answer {
  const starts = Object.keys(pages).sort((a, b) => b.length - a.length);
  // `also` and `fine` stood among the pages once, and their answers never ran.
  const stray = starts.find((start) => !start.startsWith("https:"));
  if (stray !== undefined) throw new Error(`"${stray}" is not an address`);
  return (url, limit, sent) => {
    const start = starts.find((s) => url.startsWith(s));
    if (start === undefined) throw new Error(`the test has no page for ${url}`);
    const body = pages[start];
    return typeof body === "function" ? (body as Answer)(url, limit, sent) : page(body, url);
  };
}

export const numbers = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);
export const day = (n: number) => String(n).padStart(2, "0");
export const jsonLd = (event: object) =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": "Event", ...event })}</script>`;
export const nextData = (pageProps: object) =>
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`;
export const sitemap = (urls: string[]) =>
  `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;

export const HERITAGE = "https://www.heritage.sg";
export const museumCard = `<a class="title" href="/changichapelmuseum/whats-on/exhibitions/dislocations">Dislocations</a>`;
export const festCard = (n: number) =>
  `<div class="card-body"><h4>Trail ${n}</h4><p><strong>${n} May 2027 • 03:30pm</strong></p>` +
  `<a class="btn" href="/sgheritagefest/programmes/trail-${n}">More</a></div>`;

export const ESPLANADE = "https://www.esplanade.com";
export const esplanadeUrl = (n: number) => `${ESPLANADE}/whats-on/2027/show-${n}`;
export const esplanadePage = (n: number) =>
  jsonLd({
    name: `Show ${n}`,
    startDate: `3/${n}/2027 7:30:00 PM +08:00`,
    endDate: `3/${n}/2027 9:30:00 PM +08:00`,
  });

export const NATGALLERY = "https://www.nationalgallery.sg";
export const natgalleryUrl = (n: number) => `${NATGALLERY}/sg/en/exhibitions/show-${n}.html`;
export const natgalleryPage = (n: number) =>
  jsonLd({
    name: `Show ${n}`,
    startDate: `2027-03-${day(n)}T10:00:00+08:00`,
    endDate: `2027-04-${day(n)}T19:00:00+08:00`,
  });

export const LUMA = "https://luma.com";
export const lumaEntry = (n: number) => ({
  api_id: `evt-${n}`,
  start_at: `2027-01-${day(n)}T11:00:00.000Z`,
  ticket_info: { is_free: true, price: null, max_price: null, is_sold_out: false },
  event: {
    api_id: `evt-${n}`,
    name: `Meetup ${n}`,
    url: `meetup-${n}`,
    start_at: `2027-01-${day(n)}T11:00:00.000Z`,
    end_at: `2027-01-${day(n)}T13:00:00.000Z`,
  },
});

export const ONEPA = "https://www.onepa.gov.sg/-api";
export const onepaList = `${ONEPA}/carousels/recommendation-commerce-tile?productType=event&tiles=48&UpcomingEvents=true&page=`;
export const onepaItem = {
  ID: "pa-1",
  Name: "Durian Tour",
  shareUrl: "events/durian-tour-e1",
  xp: {
    StartDate: "2027-01-05T09:00:00+00:00",
    EndDate: "2027-01-05T12:00:00+00:00",
    TicketEndDate: "2027-01-05T12:00:00+00:00",
    MinPrice: 5,
  },
};

export const SISTIC = "https://cms.sistic.com.sg/sistic/docroot/api";
// Longer than 14 days, so the pass for its session dates wants the detail as well.
export const sisticEvent = (n: number) => ({
  title: `Musical ${n}`,
  alias: `musical-${n}`,
  event_date: "Sat, 06 Mar - Sun, 28 Mar 2027",
  start_date: "Sat, 6 Mar 2027",
  end_date: "Sun, 28 Mar 2027",
  min_price: "45",
  max_price: "120",
});
export const sisticDetail = {
  event_date: "Sat, 06 Mar - Sun, 28 Mar 2027",
  event_date_notes: "<p>Every Saturday, 2PM - 3PM</p>",
};

export const KALLANG = "https://www.thekallang.com.sg";
export const kallangUrl = (n: number) => `${KALLANG}/en/things-to-do/events/show-${n}.html`;
/** A listing of shows, each with its days. */
export const kallangShows = (...shows: string[][]) => {
  const cardList = shows.map((dates, i) => ({
    title: `Show ${i + 1}`,
    dates,
    displayDate: `${i + 1} Mar 2027`,
    webDetailPath: `/en/things-to-do/events/show-${i + 1}.html`,
  }));
  const props = JSON.stringify({ cardList }).replaceAll('"', "&quot;");
  return `<div data-cmp-is="cardListing" data-component="cardListing" data-props="${props}"></div>`;
};
export const kallangListing = (count: number) =>
  kallangShows(...numbers(count).map((n) => [`2027-03-${day(n)}`]));
export const kallangCard = `
  <div class="event-card col-lg-4">
    <a class="event-card__title" href="/events/old-show">Old Show</a>
    <div class="event-card__time">5 Mar 2027</div>
  </div>`;
/** The end of every event page: cards of other events, here with ENHYPEN's price and hour (#836). */
export const kallangOthers = `
  <div class="cardcarousel panelcontainer">
    <p>Another show will be held at National Stadium at 7pm! Tickets are priced from $168 to $388.</p>
  </div>`;
export const kallangPage = `
  <div class="tkg-detail-card__group-info">
    <p class="group-label">Date</p>
    <ul class="tkg-icon-text">
      <li><i class="icon icon-calendar"></i><span><p>6 Mar 2027</p></span></li>
      <li><i class="icon icon-clock"></i><span>6PM - 10PM</span></li>
    </ul>
  </div>
  <p>Price S$48 - S$88</p>${kallangOthers}`;

export const NLB_API = "https://www.nlb.gov.sg/main/api/Event/EventFilter";
export const nlbList = {
  Total: 1,
  Results: [
    {
      eventId: "nlb-1",
      title: "Story Time",
      link: "https://www.nlb.gov.sg/main/whats-on/event/story-time",
      eventDate: { startDateTime: "2027-01-05T10:00:00", endDateTime: "2027-01-05T11:00:00" },
    },
  ],
};

export const GBTB = "https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events";
export const gbtbItem = (n: number) => ({
  title: `Flower Show ${n}`,
  info: `<span class="gbb-event">${n} Mar 2027</span> <span class="gbb-hours">9.00am - 9.00pm</span>`,
  url: `/en/things-to-do/calendar-of-events/flower-show-${n}.html`,
});

export const SENTOSA_API = "https://apim.sentosa.com.sg/event/v1/eventlisting";
export const SENTOSA_PAGE = "https://www.sentosa.com.sg/en/things-to-do/events/";
export const sentosaEvent = {
  id: "sen-1",
  eventName: "Beach Party",
  startDate: "2027-03-05T00:00:00",
  endDate: "2027-03-06T00:00:00",
  description: "On the beach",
  detailPageUrl: "/en/things-to-do/events/beach-party/",
};
export const sentosaRefuses = { code: 500, success: false };
export const SENTOSA_SITEMAP = "https://www.sentosa.com.sg/sitemap.xml";
export const sentosaUrl = (n: number) => `${SENTOSA_PAGE}show-${n}/`;
/** An event page. Its `fields` are the values of `pageData.dataSourceFields`. */
export const sentosaEventPage = (fields: Record<string, unknown> = {}) => {
  const values = {
    eventName: "Beach Countdown",
    description: "<p>Dance by the sea.</p>",
    startDate: "2027-03-05T10:00:00Z",
    endDate: "2027-03-06T15:30:00Z",
    ...fields,
  };
  const dataSourceFields = Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, { value }]),
  );
  const state = { sitecore: { context: { pageData: { dataSourceFields } } } };
  return `<script id="__JSS_STATE__" type="application/json">${JSON.stringify(state)}</script>`;
};
const sentosaState = JSON.stringify({
  sitecore: {
    route: {
      placeholders: {
        "jss-main": [
          {
            componentName: "EventListing",
            fields: { eventsResults: { events: [sentosaEvent], resultCount: 1 } },
          },
        ],
      },
    },
  },
});

/** The events page, which lists one event. */
export const sentosaListing = `<script id="__JSS_STATE__" type="application/json">${sentosaState}</script>`;

export const VISITSG = "https://www.visitsingapore.com/whats-happening/all-happenings/";
export const visitsgCard = JSON.stringify({
  cardTitle_t: "Light Festival",
  eventStartDate: "03-05-2027",
  eventEndDate: "03-06-2027",
  ctaUrl: `${ESPLANADE}/whats-on/light-festival`,
});

export const NPARKS = "https://www.nparks.gov.sg/visit/events";
export const nparksUrl = (n: number) => `${NPARKS}/event-detail/walk-${n}`;
// The parser reads 1,200 characters before each title, so the cards are padded apart.
export const nparksCard = (n: number) => `
  <div class="card-wrapper event-card">
    <div class="event-card-type-cost"><p>GUIDED TOURS | ONE-OFF <span>Free</span></p></div>
    <a class="event-card-title" href="/visit/events/event-detail/walk-${n}" title="Guided Walk ${n}">Guided Walk ${n}</a>
    <div class="event-card-particular">Fri, ${day(n)} Mar 2027 09:00AM - 11:00AM</div>
  </div><!-- ${"x".repeat(1500)} -->`;
/** The pager under the cards, which names the last page. */
export const nparksPager = (last: number) =>
  `<li class="page-item next-last " data-pagerindex="${last}"></li>`;
export const nparksPage = `<img src="/icons/ticket.png" alt="ticket"/><div><strong>$8.00</strong></div>`;

export const MANDAI = "https://www.mandai.com/en/discover-mandai/events.html";
export const mandaiPage = `
  <ul><li class="card-item" data-sort-title="Night Safari Run">
    <div class="card-item__info-date"><span class="sr-only">Date:</span> 5 Mar 2027</div>
  </li></ul><!-- ${"x".repeat(500)} -->`;

export const MEETUP = "https://www.meetup.com/g/events/1/";
export const MEETUP_API = "https://api.meetup.com/gql-ext";
export const meetupList = {
  data: {
    recommendedEvents: {
      pageInfo: { hasNextPage: false, endCursor: null },
      edges: [
        {
          node: {
            id: "1",
            title: "Online Talk",
            dateTime: "2027-01-05T19:00:00+08:00",
            endTime: "2027-01-05T21:00:00+08:00",
            eventUrl: MEETUP,
            eventType: "ONLINE",
          },
        },
      ],
    },
  },
};

export const EVENTBRITE = "https://www.eventbriteapi.com/v3";
export const eventbriteEvent = (n: number) => ({
  id: `${n}`,
  name: `Workshop ${n}`,
  start_date: `2027-03-${day(n)}`,
  start_time: "19:00",
  end_date: `2027-03-${day(n)}`,
  end_time: "21:00",
  timezone: "Asia/Singapore",
  is_free: false,
  image_id: `9${n}`,
  locations: [{ type: "country", name: "Singapore" }],
});
