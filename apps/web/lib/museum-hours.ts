/**
 * Known museum/venue operating hours in Singapore.
 * Used to determine if an exhibition is currently "open" at display time.
 * Format: { [keyword]: { open: hour (SGT), close: hour (SGT), closedDays: number[] (0=Sun) } }
 */

interface VenueHours {
  open: number; // Opening hour in SGT (e.g., 10 = 10am)
  close: number; // Closing hour in SGT (e.g., 19 = 7pm)
  closedDays: number[]; // Days of week when closed (0=Sun, 6=Sat)
  fridayClose?: number; // Extended hours on Fridays
}

const VENUE_HOURS: Record<string, VenueHours> = {
  // National Heritage Board museums
  acm: { open: 10, close: 19, closedDays: [], fridayClose: 21 },
  "asian civilisations": { open: 10, close: 19, closedDays: [], fridayClose: 21 },
  "peranakan museum": { open: 10, close: 19, closedDays: [], fridayClose: 21 },
  "national gallery": { open: 10, close: 19, closedDays: [] },
  "national museum": { open: 10, close: 19, closedDays: [] },

  // Gardens by the Bay
  "flower dome": { open: 9, close: 21, closedDays: [] },
  "cloud forest": { open: 9, close: 21, closedDays: [] },
  "gardens by the bay": { open: 9, close: 21, closedDays: [] },

  // Others
  esplanade: { open: 10, close: 22, closedDays: [] },
  "artscience museum": { open: 10, close: 19, closedDays: [] },
  "science centre": { open: 10, close: 17, closedDays: [1] }, // Closed Mondays

  // Default for unknown venues
  default: { open: 10, close: 18, closedDays: [] },
};

/**
 * Check if an exhibition/venue is currently open based on SGT time.
 * Returns: "open" | "opening_soon" (before today's open) | "closing_soon" (within 1h of close) | "closed" (after close, or closed all day)
 */
export type OpenStatus = "open" | "opening_soon" | "closing_soon" | "closed";

export function getOpenStatus(
  title: string,
  sourceUrl: string | null,
  description: string | null,
  mockNow?: Date,
  venueName?: string | null,
): OpenStatus {
  const now = mockNow ?? new Date();
  const sgt = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const hour = sgt.getHours();
  const day = sgt.getDay(); // 0=Sun
  const isFriday = day === 5;

  // Find matching venue hours
  const searchText =
    `${venueName || ""} ${title} ${sourceUrl || ""} ${description || ""}`.toLowerCase();
  let hours = VENUE_HOURS["default"];

  for (const [keyword, venueHours] of Object.entries(VENUE_HOURS)) {
    if (keyword !== "default" && searchText.includes(keyword)) {
      hours = venueHours;
      break;
    }
  }

  // Check if closed today
  if (hours.closedDays.includes(day)) return "closed";

  // Check hours
  const closeHour = isFriday && hours.fridayClose ? hours.fridayClose : hours.close;

  if (hour < hours.open) return "opening_soon";
  if (hour >= closeHour) return "closed";
  if (hour >= closeHour - 1) return "closing_soon";

  return "open";
}
