// ActiveSG events are served by a HubSpot API (/_hcms/api/evnetsCalendarData) that
// requires the full page context (cookies, CSRF tokens) to return data. Direct HTTP
// requests from Node.js receive an empty or error response.
//
// Events from ActiveSG are populated manually via the agent-browser workflow.
// This file exists so the scraper pipeline doesn't break if ActiveSG is listed as
// a source — it simply returns 0 events and logs a diagnostic message.

export async function scrapeActiveSG(): Promise<{
  found: number;
  created: number;
  updated: number;
}> {
  console.log(
    "[activesg] ActiveSG requires browser context (HubSpot /_hcms API). " +
      "Skipping automated scrape — populate via agent-browser manually.",
  );
  return { found: 0, created: 0, updated: 0 };
}
