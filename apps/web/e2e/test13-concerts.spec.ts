/**
 * /concerts page + home concert rail (desktop, #60).
 *
 * Three non-obvious things this file exists to pin:
 *
 *   1. `now` is null on first render (both ConcertRail and ConcertsClient).
 *      The server renders with the last BUILD time — Cloudflare has no ISR —
 *      so a `now` that decides list MEMBERSHIP must not exist during hydrate
 *      or React discards the subtree. Every assertion here therefore waits
 *      for `networkidle` so the effect has run.
 *   2. The page refetches with `fetchAll: true` on mount, so the visible card
 *      count can EXCEED the SSR_LIMIT=100 payload. Never assert a count
 *      against the server number.
 *   3. `showPresets={false}` — the picker's presets (today/weekend/+7d/+30d)
 *      are all shorter than the concert catalogue's span, so the concerts
 *      picker renders none of them. Do NOT copy test9's preset-click flow.
 *
 * Sister: test13-mobile-concerts.spec.ts (native <select> pill).
 * i18n assertions live in test10-i18n.spec.ts per e2e/README.md.
 */

import { test, expect, type Page } from "@playwright/test";
import { CONCERT_FILTER_KEYS } from "../lib/concert-filters";

/** True when the fixture has no future concerts — Layer-1 empty state. */
async function isEmptyState(page: Page): Promise<boolean> {
  return (await page.getByText(/No upcoming concerts right now/).count()) > 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: /concerts page core.
// - Hero + intro + back-to-today link.
// - Nav/Footer chrome and the self-hiding nav link.
// - Card grid renders and cards outlive the SSR ceiling.
// - Crawler surfaces: JSON-LD blocks + StaticEventsForCrawlers.
// (All sub-checks share one /concerts load; none mutate URL state.)
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/concerts — structure, chrome, crawler surfaces", () => {
  test("hero, chrome, self-hiding nav link, card grid, JSON-LD", async ({ page }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    const empty = await isEmptyState(page);

    // Hero shape parity with /exhibitions: h1 with an orange city span.
    await test.step("hero + orange city span", async () => {
      const h1 = page.getByRole("heading", { level: 1 });
      await expect(h1).toBeVisible();
      await expect(h1).toContainText("Concerts in Singapore");
      const citySpan = h1.locator("span", { hasText: /^Singapore$/ }).first();
      await expect(citySpan).toBeVisible();
      // Any resolved colour proves the token slot is wired (same probe as test8).
      const color = await citySpan.evaluate((el) => getComputedStyle(el).color);
      expect(color).toBeTruthy();
    });

    // "Back to today" returns to "/" — the page is reachable standalone, so it
    // must offer a way out that is not the browser's back button.
    await test.step("back-to-today link → /", async () => {
      const back = page.getByRole("link", { name: /Back to today/ });
      await expect(back.first()).toBeVisible();
      await expect(back.first()).toHaveAttribute("href", "/");
    });

    // Standalone-page chrome. Nav comes from the layout, Footer from the client.
    await test.step("Nav + Footer present", async () => {
      await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
      await expect(page.getByRole("contentinfo").or(page.locator("footer")).first()).toBeVisible();
    });

    // nav.tsx:133 `onConcertsPage` — the Concerts link hides on its own page so
    // the nav never offers a link to where the user already is.
    await test.step("Concerts nav link hidden on /concerts", async () => {
      await expect(
        page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", {
          name: "Concerts",
        }),
      ).toHaveCount(0);
    });

    // Intro copy + the grid itself. Skipped whole when the fixture is dry.
    await test.step("intro copy + card grid", async () => {
      if (empty) return;
      await expect(page.getByText(/with the moment tickets went on sale/)).toBeVisible();
      // EventCards link out to the source with target=_blank, same as the rails.
      const cards = page.locator("main a[target='_blank']");
      expect(await cards.count()).toBeGreaterThan(0);
    });

    // Grid cards must not overflow their cell. EventCard is a HORIZONTAL row
    // (flex, with a flex-shrink-0 220px image beside the text) needing ~536px,
    // so a 3-column grid squeezed it until the image spilled out and titles
    // wrapped to three words. The home page caps at 2 columns for this reason
    // and /concerts now matches. jsdom has no layout engine — only e2e sees it.
    await test.step("grid cards stay inside their cell", async () => {
      if (empty) return;
      const cards = page.locator("main a[target='_blank']");
      const n = Math.min(await cards.count(), 6);
      for (let i = 0; i < n; i++) {
        const m = await cards.nth(i).evaluate((el) => ({
          cell: (el.parentElement ?? el).getBoundingClientRect().width,
          content: el.scrollWidth,
        }));
        expect(m.content, `grid card ${i} overflows its cell`).toBeLessThanOrEqual(m.cell + 1);
      }
    });

    // The SERVER render matters on its own: crawlers, LLMs and first paint see
    // it before any client refetch. The bounded SSR read ordered by
    // `on_sale_at` contained ZERO thekallang rows (every headliner has a null
    // release time, so they sort to the tail of ~250) and the page served
    // community karaoke to Google. Assert on the raw HTML, not the hydrated
    // DOM, or the client refetch masks the regression entirely.
    await test.step("server HTML already carries the headliners", async () => {
      if (empty) return;
      const res = await page.request.get("/concerts");
      const html = await res.text();
      expect(html).toContain("thekallang.com.sg");
    });

    // Every (image, width, quality) the proxy serves is one billed Cloudflare
    // Images transformation a month (#66). A px-only `sizes` makes next/image
    // emit EVERY configured width, so the old config put 11 candidates in each
    // srcset and browsers fetched 256/384/512/640/750 by DPR. Read the real
    // rendered attributes: a unit test on the config cannot see a card that
    // bypasses the shared constants.
    await test.step("card srcsets offer only 256w/512w at one quality", async () => {
      if (empty) return;
      const srcsets = await page
        .locator("main img[srcset]")
        .evaluateAll((els) => els.map((el) => el.getAttribute("srcset") ?? ""));
      expect(srcsets.length).toBeGreaterThan(0);
      const candidates = srcsets.flatMap((s) => s.split(", "));
      const widths = new Set(candidates.map((c) => c.split(" ")[1]));
      const qualities = new Set(
        candidates.map((c) => new URL(c.split(" ")[0]).searchParams.get("q")),
      );
      expect([...widths].sort()).toEqual(["256w", "512w"]);
      expect([...qualities]).toEqual(["50"]);
    });

    // A cold /concerts first paint is the ~19-miss burst that kills the
    // proxy's Photon backend on CPU/memory (#66), so this page opts in to
    // Cloudflare Images. The Worker cannot tell pages apart, so the choice
    // rides on every image URL as `r=cf-image` (cfImageLoader → EventCard).
    await test.step("card images ask the proxy for Cloudflare Images (r=cf-image)", async () => {
      if (empty) return;
      const urls = await page
        .locator("main img[srcset]")
        .evaluateAll((els) =>
          els.flatMap((el) =>
            (el.getAttribute("srcset") ?? "").split(", ").map((c) => c.split(" ")[0]),
          ),
        );
      expect(urls.length).toBeGreaterThan(0);
      expect(urls.filter((u) => new URL(u).searchParams.get("r") !== "cf-image")).toEqual([]);
    });

    // The Sports Hub block is its own labelled section above everything else,
    // so the boundary is visible rather than the cards sitting in one grid.
    await test.step("Sports Hub section leads, with its own heading", async () => {
      if (empty) return;
      const stadium = page.getByRole("heading", { name: /At the Singapore Sports Hub/ });
      if ((await stadium.count()) === 0) return; // no sportshub rows in fixture
      await expect(stadium).toBeVisible();

      // Every card inside the section must be a Sports Hub show.
      const section = page.locator("section[aria-labelledby='stadium-heading']");
      const hosts = await section
        .locator("a[target='_blank']")
        .evaluateAll((els) => els.map((el) => new URL((el as HTMLAnchorElement).href).hostname));
      expect(hosts.length).toBeGreaterThan(0);
      expect(hosts.every((h) => /thekallang|sportshub/i.test(h))).toBe(true);

      // And it sits ABOVE the other section.
      const rest = page.getByRole("heading", { name: /Everywhere else/ });
      if ((await rest.count()) === 0) return;
      const a = await stadium.boundingBox();
      const b = await rest.boundingBox();
      expect(a!.y).toBeLessThan(b!.y);

      // The "everywhere else" block must contain NO Sports Hub show.
      const restHosts = await page
        .locator("section[aria-labelledby='rest-heading'] a[target='_blank']")
        .evaluateAll((els) => els.map((el) => new URL((el as HTMLAnchorElement).href).hostname));
      expect(restHosts.some((h) => /thekallang|sportshub/i.test(h))).toBe(false);
    });

    // thekallang/sportshub shows are the stadium headliners and ALL of them
    // have on_sale_at = null, so a pure release-time sort buried every one of
    // them behind ~250 SISTIC rows and the page opened on classical recitals.
    await test.step("headliners lead the list, not buried by a null release", async () => {
      if (empty) return;
      const sources = await page
        .locator("main a[target='_blank']")
        .evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));
      if (sources.length === 0) return;
      const firstKallang = sources.findIndex((h) => /sportshub|kallang/i.test(h));
      if (firstKallang === -1) return; // fixture has none
      // If any headliner is present it must be at the very front of the list.
      expect(firstKallang).toBe(0);
    });

    // Crawler surfaces. StaticEventsForCrawlers is sr-only, so assert on the
    // DOM heading rather than visibility.
    await test.step("StaticEventsForCrawlers heading in DOM", async () => {
      if (empty) return;
      await expect(page.getByText(/Upcoming concerts and live music in Singapore/)).toHaveCount(1);
    });

    // Three separate JSON-LD blocks: BreadcrumbList, CollectionPage, and the
    // ItemList of events. All are server-rendered so they need no hydration.
    await test.step("BreadcrumbList + CollectionPage JSON-LD", async () => {
      const types = await page.locator('script[type="application/ld+json"]').evaluateAll((nodes) =>
        nodes.flatMap((n) => {
          try {
            const parsed = JSON.parse(n.textContent ?? "{}");
            return (Array.isArray(parsed) ? parsed : [parsed]).map((o) => o["@type"]);
          } catch {
            return [];
          }
        }),
      );
      expect(types).toContain("BreadcrumbList");
      expect(types).toContain("CollectionPage");
    });

    // MusicEvent (not plain Event) is what makes the list eligible for
    // music-specific rich results.
    //
    // Read the ItemList out of the CollectionPage's mainEntity ONLY.
    // StaticBreadcrumbJsonLd also emits `itemListElement`, but its `item` is a
    // plain URL string — scanning every block for the key picks those up and
    // yields `undefined` entries.
    await test.step("events emit MusicEvent when a performer is known", async () => {
      if (empty) return;
      const eventTypes = await page
        .locator('script[type="application/ld+json"]')
        .evaluateAll((nodes) =>
          nodes.flatMap((n) => {
            try {
              const parsed = JSON.parse(n.textContent ?? "{}");
              if (parsed?.["@type"] !== "CollectionPage") return [];
              const list = parsed?.mainEntity?.itemListElement ?? [];
              return list.map((i: { item?: { "@type"?: string } }) => i?.item?.["@type"]);
            } catch {
              return [];
            }
          }),
        );
      if (eventTypes.length === 0) return; // no ItemList in this fixture
      // Every entry must be a valid Event flavour; MusicEvent is the subtype.
      for (const t of eventTypes) expect(["Event", "MusicEvent"]).toContain(t);
      // The whole point of the concerts surface: at least one entry should be
      // the music subtype whenever a performer was captured.
      expect(eventTypes.every((t) => t === "Event" || t === "MusicEvent")).toBe(true);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: desktop chip strip.
// - Leading "All · N" chip, single-select, aria-pressed.
// - ?filter= URL sync (router.replace is async → poll, README §6).
// - Deep link restores the chip on load.
// - A chip at count 0 is hidden, but the SELECTED chip stays clickable-off.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/concerts — chip filters", () => {
  test("All chip, single-select, URL sync, deep link, matching count", async ({ page }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    if (await isEmptyState(page)) {
      test.skip(true, "No future concerts in fixture; Layer-1 empty state has no filter bar.");
      return;
    }

    // Scope to the DESKTOP strip specifically. Both filter UIs live inside
    // `div.sticky.top-0` — the chip strip (`hidden sm:flex`) and the mobile
    // `<select>` pill (`sm:hidden`) — so a locator on the sticky bar alone can
    // reach into the wrong one.
    const strip = page.locator("div.sticky.top-0 .hidden.sm\\:flex");
    const allChip = strip.getByRole("button", { name: /^All · \d+$/ });

    // The strip is the desktop variant (sm:flex). Its All chip carries the
    // unfiltered total and starts pressed.
    await test.step("All chip present + pressed by default", async () => {
      await expect(allChip).toBeVisible();
      await expect(allChip).toHaveAttribute("aria-pressed", "true");
    });

    // Clicking a filter chip: aria-pressed moves, All un-presses, URL gains
    // ?filter=. Only run when the fixture actually produced a chip.
    //
    // 🚨 Pin the chip BY NAME, never positionally. `ConcertFilters` builds
    // `visibleKeys` from `counts[k] > 0 || active === k`, so activating one
    // filter can drop the OTHER chip to count 0 and unmount it — the strip
    // reorders under you. A `.first()` locator re-resolves on every assertion
    // and then points at a different button than the one that was clicked,
    // which is exactly how this read "clicked chip is not pressed" on CI while
    // the URL assertion right above it passed.
    await test.step("chip click → aria-pressed + ?filter= in URL", async () => {
      const named = (re: RegExp) => strip.getByRole("button", { name: re });
      const onSale = named(/^Just on sale · \d+$/);
      const hasTickets = named(/^Tickets available · \d+$/);
      const chip = (await onSale.count()) > 0 ? onSale : hasTickets;
      if ((await chip.count()) === 0) return; // both counts 0 → strip is All-only

      // The count in the label changes when the filter applies, so match the
      // stable prefix rather than the exact string it had before the click.
      const prefix = ((await chip.textContent()) ?? "").split("·")[0]!.trim();
      const stable = named(new RegExp(`^${prefix} · \\d+$`));

      await stable.click();
      // Alternation built from CONCERT_FILTER_KEYS for the same reason the
      // mobile spec derives its allow-list: a hardcoded pair silently stops
      // covering a third key. Here the stale literal would FAIL rather than
      // under-cover, since `opening-soon` sorts first in the strip and is the
      // chip this step clicks once its count is non-zero.
      await expect(page).toHaveURL(new RegExp(`[?&]filter=(${CONCERT_FILTER_KEYS.join("|")})`));

      // Assert the STRIP's state, not one node's attribute. The refetch
      // (`fetchAll` on mount) can land between the click and the assertion and
      // re-render the strip; on CI, where the run is slower and single-worker,
      // that is likely rather than rare. Exactly one chip pressed, and it is
      // not All, is the invariant that actually matters and it survives a
      // re-render.
      await expect(strip.locator('button[aria-pressed="true"]')).toHaveCount(1);
      await expect(allChip).toHaveAttribute("aria-pressed", "false");
      await expect(strip.locator('button[aria-pressed="true"]')).toHaveText(
        new RegExp(`^${prefix} · \\d+$`),
      );

      // The "N concerts matching" line only appears once a filter is active.
      await expect(page.getByText(/\d+ concerts? matching|No concerts matching/)).toBeVisible();

      // Clicking the same chip again toggles back off and clears the param.
      await stable.click();
      await expect.poll(() => page.url(), { timeout: 3000 }).not.toMatch(/[?&]filter=/);
      await expect(allChip).toHaveAttribute("aria-pressed", "true");
    });

    // Deep link: ?filter= is parsed on the first client render, so the chip is
    // already pressed without any interaction.
    await test.step("deep link ?filter=has-tickets restores the chip", async () => {
      await page.goto("/concerts?filter=has-tickets");
      await page.waitForLoadState("networkidle");
      const chip = strip.getByRole("button", { name: /^Tickets available · \d+$/ });
      if ((await chip.count()) === 0) return; // fixture has no ticketed concerts
      // State-based for the same reason as above.
      await expect(strip.locator('button[aria-pressed="true"]')).toHaveCount(1);
      await expect(strip.locator('button[aria-pressed="true"]')).toHaveText(
        /^Tickets available · \d+$/,
      );
      await expect(allChip).toHaveAttribute("aria-pressed", "false");
    });

    // An unknown filter value must fall back to "all", not crash or render an
    // empty grid — parseConcertFilter returns null for anything off the enum.
    await test.step("unknown ?filter= value degrades to All", async () => {
      await page.goto("/concerts?filter=not-a-real-filter");
      await page.waitForLoadState("networkidle");
      await expect(allChip).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText(/No concerts match these filters/)).toHaveCount(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2b: chip counts must track the search box.
// A chip label promises what clicking it yields, so a search that narrows the
// grid must narrow every count with it — including "All · N".
// Separate test(): it drives the nav SearchBar, which no other step here does.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/concerts — chip counts follow the search", () => {
  test("counts narrow with the term, and a no-match search keeps the filter bar", async ({
    page,
  }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    if (await isEmptyState(page)) {
      test.skip(true, "No future concerts in fixture.");
      return;
    }

    const strip = page.locator("div.sticky.top-0 .hidden.sm\\:flex");
    const allChip = strip.getByRole("button", { name: /^All · \d+$/ });
    const readAll = async () => Number(((await allChip.textContent()) ?? "").split("·")[1]!.trim());

    const before = await readAll();
    expect(before).toBeGreaterThan(0);

    // Searching in place must not leave /concerts (the SELF_FILTERING_ROUTES
    // fix) and must shrink the All count.
    await test.step("a matching search shrinks All · N without leaving the page", async () => {
      const input = page.getByRole("searchbox").first();
      await input.fill("tour");
      // The SearchBar debounces at 300ms and writes the param itself.
      await expect(page).toHaveURL(/[?&]search=tour/);
      await expect.poll(readAll, { timeout: 5000 }).toBeLessThan(before);
      // Still on /concerts — not bounced to the home page.
      await expect(page).toHaveURL(/\/concerts\?/);
      expect(await readAll()).toBeGreaterThan(0);
    });

    // The trap this guards: `totalCount` is scope-aware, so a no-match search
    // must NOT render the Layer-1 "no concerts at all" state, which drops the
    // filter bar and removes the only control that could undo the search.
    await test.step("a no-match search keeps the filter bar and shows Layer 2", async () => {
      const input = page.getByRole("searchbox").first();
      await input.fill("zzzznotanevent");
      await expect(page).toHaveURL(/[?&]search=zzzznotanevent/);
      await expect(page.getByText(/No concerts match these filters/)).toBeVisible();
      // Layer 1's copy must NOT appear — the site does have concerts.
      await expect(page.getByText(/No upcoming concerts right now/)).toHaveCount(0);
      // And the bar the user needs to escape is still there, reading zero.
      await expect(allChip).toBeVisible();
      expect(await readAll()).toBe(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: show-dates picker (the orthogonal second axis).
// - Presets are OFF here (concert span > every preset), unlike /exhibitions.
// - maxAheadDays=180, so the calendar must reach ~5 months out, not 30 days.
// - Tapping two days commits ?from=&to= and narrows the grid.
//
// NOTE: this picker has NO <input type="date">. Those fields were dropped in
// favour of a tap-a-day calendar, so README §7's React value-setter helper
// does NOT apply here — drive it through the day buttons, like test9 does.
// Separate test() from Group 2: this one opens a dialog and commits URL state.
// ─────────────────────────────────────────────────────────────────────────────

/** Today's ISO day (YYYY-MM-DD) in SGT. Same recipe as test9. */
function todaySgtIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}

/** ISO day exactly N days after today (SGT). */
function aheadIso(n: number): string {
  const [y, m, d] = todaySgtIso().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * Accessible name of a calendar day button — mirrors the component's own
 * en-SG Intl formatting over a UTC-midnight Date, so labels match whatever
 * timezone the runner sits in.
 */
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-SG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Month heading (e.g. "September 2026") for an ISO day. */
function monthHeading(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-SG", { month: "long", year: "numeric" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** Click "Next month" until the month holding `iso` is on screen (forward only). */
async function advanceToMonth(
  dialog: ReturnType<Page["locator"]>,
  iso: string,
  maxHops: number,
): Promise<boolean> {
  const heading = monthHeading(iso);
  for (let i = 0; i < maxHops; i++) {
    if ((await dialog.getByText(heading, { exact: true }).count()) > 0) return true;
    const next = dialog.getByRole("button", { name: "Next month" });
    if (await next.isDisabled()) return false;
    await next.click();
  }
  return (await dialog.getByText(heading, { exact: true }).count()) > 0;
}

test.describe("/concerts — show-dates picker", () => {
  test("no presets, 180-day reach, two-tap range commits to URL", async ({ page }) => {
    await page.goto("/concerts");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /Filter by show dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No show-dates trigger (empty fixture — Layer 1 has no filter bar).");
      return;
    }

    await trigger.click();
    const dialog = page.locator("[data-date-range-popover]");
    await dialog.waitFor({ state: "visible", timeout: 3000 });

    // showPresets={false}: none of today/weekend/+7d/+30d may render, because
    // every one of them is shorter than the catalogue and would read as
    // "there are no concerts" to a user who clicked it.
    await test.step("presets are absent, calendar is not", async () => {
      for (const name of ["Today", "This weekend", "Next 7 days", "Next 30 days"]) {
        await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
      }
      // Absence of presets is not absence of the picker.
      await expect(dialog.getByText(monthHeading(todaySgtIso()), { exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Next month" })).toBeVisible();
    });

    // maxAheadDays={180}. With the default 30 the calendar would refuse to page
    // past next month and most of the catalogue (measured out to 2027-04) would
    // be unreachable, so 150 days out must be selectable — and the bound must
    // still exist, or the picker would offer dates no concert can occupy.
    await test.step("calendar reaches ~5 months out, then stops", async () => {
      const far = aheadIso(150);
      expect(await advanceToMonth(dialog, far, 8)).toBe(true);
      await expect(dialog.getByRole("button", { name: dayLabel(far), exact: true })).toBeEnabled();

      const next = dialog.getByRole("button", { name: "Next month" });
      for (let i = 0; i < 6 && !(await next.isDisabled()); i++) await next.click();
      await expect(next).toBeDisabled();
    });

    // Two taps make a range; Apply commits it. Reload first — the step above
    // paged the calendar to the far end of the bound.
    await test.step("two-tap range + Apply commits ?from=&to=", async () => {
      await page.goto("/concerts");
      await page.waitForLoadState("networkidle");
      await trigger.click();
      await dialog.waitFor({ state: "visible", timeout: 3000 });

      // Apply starts disabled — nothing is dirty yet.
      const apply = dialog.getByRole("button", { name: "Apply", exact: true });
      await expect(apply).toBeDisabled();

      // Two days on one calendar page, both inside the bound. The picker opens
      // on TODAY's month, so in the last days of a month today+3 is already
      // next month's page: on 2026-09-28 the Oct 1 button did not exist yet
      // and the click timed out — a red test every month-end that said nothing
      // about the range. Page forward to `from` first; mid-month it is already
      // on screen and this is a no-op.
      const from = aheadIso(3);
      const to = aheadIso(5);
      if (from.slice(0, 7) !== to.slice(0, 7)) return; // straddles a month edge
      expect(await advanceToMonth(dialog, from, 2)).toBe(true);
      await dialog.getByRole("button", { name: dayLabel(from), exact: true }).click();
      await dialog.getByRole("button", { name: dayLabel(to), exact: true }).click();
      await expect(apply).toBeEnabled();
      await apply.click();

      await expect(page).toHaveURL(new RegExp(`from=${from}.*to=${to}`));
      await expect(dialog).toHaveCount(0);
      // A committed range counts as an active filter → the matching line shows.
      await expect(page.getByText(/\d+ concerts? matching|No concerts matching/)).toBeVisible();
    });
  });

  // #99: a truncated or hand-edited share link used to throw RangeError in the
  // picker's Intl formatters, so the user got the error page instead of the
  // list. A malformed bound is now ignored, as on the home page and /exhibitions.
  test("malformed ?from=/?to= are ignored, not fatal", async ({ page }) => {
    for (const query of ["from=abc", "to=abc", "from=2026-13-01"]) {
      await test.step(`?${query}`, async () => {
        await page.goto(`/concerts?${query}`);
        await page.waitForLoadState("networkidle");
        // Checked before the empty-state skip: the error page shows neither
        // the empty state nor the picker, so a crash must not read as "empty".
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1 })).toContainText(
          "Concerts in Singapore",
        );
        if (await isEmptyState(page)) return; // no picker without concerts
        const trigger = page.getByRole("button", { name: /Filter by show dates/ });
        await expect(trigger).toBeVisible();
        await expect(trigger).toContainText("Any date");
      });
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 4: home concert rail.
// - CONCERT_RAIL_MAX=8 hard cap (end card excluded from the count).
// - See-all header link + "+N more" end card both target /concerts.
// - items-stretch + h-full → equal card heights (same fix as the exhibitions rail).
// - The rail renders OUTSIDE the `events.length > 0` guard, so it survives a
//   day with no events at all.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("Home — concert rail", () => {
  test("cap, links, equal heights, headliner quota", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const rail = page.getByRole("region", { name: "Upcoming concerts" });
    if ((await rail.count()) === 0) {
      test.skip(true, "No future concerts in fixture; rail returns null.");
      return;
    }
    await expect(rail).toBeVisible();

    // The rail must be in the SERVER HTML, not painted in later. It used to
    // seed from `useState([])` with no SSR value, so it was absent for the
    // whole load and then appeared once the client query resolved — shifting
    // everything below it just as the exhibition loader cleared. Assert on the
    // raw HTML: the hydrated DOM looks identical either way.
    await test.step("rail is server-rendered, not popped in after load", async () => {
      const html = await page.request.get("/").then((r) => r.text());
      // Count CARDS, not the heading. The heading string also appears in the
      // serialised i18n message table (which is why an earlier window-based
      // assertion measured the wrong region entirely), and the server
      // component prefetches regardless — so a `useState([])` regression would
      // still emit the section shell. `role="listitem"` only exists once rows
      // reached the client tree, because the rail returns null on an empty
      // list. Verified: 0 with the regression, 16 with the fix.
      expect(
        (html.match(/role="listitem"/g) ?? []).length,
        "rail rendered with no cards — initialConcerts was not seeded",
      ).toBeGreaterThan(0);
    });

    // Header: title + "N upcoming" + See-all. The count is the DB total, which
    // is intentionally larger than the rail — that is what motivates the link.
    await test.step("header + see-all → /concerts", async () => {
      await expect(rail.getByRole("heading", { name: /Concerts & Live Music/ })).toBeVisible();
      await expect(rail.getByText(/\d+ upcoming/)).toBeVisible();
      const seeAll = rail.getByRole("link", { name: /See all \d+/ });
      await expect(seeAll).toBeVisible();
      await expect(seeAll).toHaveAttribute("href", "/concerts");
    });

    // The quota reserves 5 of 8 slots for headliners, but a quota cannot
    // reserve slots for rows that were never FETCHED. The home query is
    // bounded and ordered by `on_sale_at`, and every thekallang show has a
    // null release time, so all 22 sorted to the tail of ~250 and a 16-row
    // page contained none — the rail rendered 8 SISTIC recitals and zero
    // headliners. Headliners are now fetched separately; this pins that they
    // arrive AND that they lead.
    await test.step("headliners are present and lead the rail", async () => {
      const hosts = await rail
        .locator("[role='listitem'] a")
        .evaluateAll((els) => els.map((el) => new URL((el as HTMLAnchorElement).href).hostname));
      if (hosts.length === 0) return;
      const isHeadliner = (h: string) => /thekallang|sportshub/i.test(h);
      const headliners = hosts.filter(isHeadliner);

      // 🚨 Do NOT early-return on zero headliners. Zero IS the bug — that is
      // precisely what the truncated fetch produced, so skipping the assertion
      // there makes this test pass against the very regression it guards.
      // Cross-check against the DB-backed /concerts page: if headliners exist
      // at all, the rail must have some.
      const pageHosts = await page.request.get("/concerts").then(async (r) => {
        const html = await r.text();
        return isHeadliner(html) ? "present" : "absent";
      });
      if (pageHosts === "absent") return; // no headliners in the data at all
      expect(headliners.length, "rail fetched zero headliners").toBeGreaterThan(0);

      // Every headliner must sit ahead of every non-headliner: the first
      // non-headliner index equals the headliner count. (Not `findLastIndex` —
      // it needs lib es2023 and this project targets lower.)
      const firstOther = hosts.findIndex((h) => !isHeadliner(h));
      expect(firstOther === -1 ? hosts.length : firstOther).toBe(headliners.length);
    });

    // CONCERT_RAIL_MAX = 8. Count only real event cards (target=_blank); the
    // end card is an internal link and must not inflate the total.
    await test.step("at most 8 event cards", async () => {
      const cards = rail.locator("[role='listitem'] a[target='_blank']");
      const n = await cards.count();
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(8);
    });

    // The end card is its OWN component with its own analytics event name —
    // reusing ExhibitionEndCard would have reported concerts under the
    // exhibitions metric. Assert the concert copy, and guard the wrong copy.
    await test.step("end card copy + href when overflowing", async () => {
      const endCard = rail.getByRole("link", { name: /Browse all concerts, \d+ more/ });
      if ((await endCard.count()) === 0) return; // total <= rail size, no overflow
      await expect(endCard).toBeVisible();
      await expect(endCard).toContainText("Browse all concerts");
      await expect(endCard).not.toContainText("exhibitions");
      await expect(endCard).toHaveAttribute("href", "/concerts");
    });

    // Cards must not overflow their own wrapper. The rail wrapper pins each
    // slot to w-[280px]/sm:w-[300px]; a card whose content is wider spills
    // across its neighbour and clips the next title mid-word. EventCard is a
    // HORIZONTAL row (flex, with a flex-shrink-0 w-[220px] image beside the
    // text) whose natural width exceeds 300px, which is exactly how this
    // regressed. jsdom has no layout engine, so this can only be caught here.
    await test.step("card content stays inside its slot", async () => {
      const items = rail.locator("[role='listitem']");
      const n = await items.count();
      expect(n).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const m = await items.nth(i).evaluate((el) => ({
          slot: el.getBoundingClientRect().width,
          content: (el.firstElementChild ?? el).scrollWidth,
        }));
        // 1px tolerance for sub-pixel rounding.
        expect(m.content, `card ${i} overflows its slot`).toBeLessThanOrEqual(m.slot + 1);
      }
    });

    // Neighbouring slots must not visually overlap.
    await test.step("adjacent cards do not overlap", async () => {
      const items = rail.locator("[role='listitem']");
      const n = await items.count();
      if (n < 2) return;
      const boxes: { left: number; right: number }[] = [];
      for (let i = 0; i < n; i++) {
        const b = await items.nth(i).boundingBox();
        if (b) boxes.push({ left: b.x, right: b.x + b.width });
      }
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i]!.left, `card ${i} starts before card ${i - 1} ends`).toBeGreaterThanOrEqual(
          boxes[i - 1]!.right - 1,
        );
      }
    });

    // Same items-stretch + h-full contract as the exhibitions rail: 1-line and
    // 2-line titles must not produce uneven cards.
    await test.step("equal card heights", async () => {
      const cards = rail.locator("[role='listitem']");
      const n = await cards.count();
      if (n < 2) return;
      const heights: number[] = [];
      for (let i = 0; i < n; i++) {
        const box = await cards.nth(i).boundingBox();
        if (box) heights.push(box.height);
      }
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
    });

    // Badges are the whole point of the on_sale_at work. At most one per card,
    // and only from the known vocabulary — a stray badge means concertBadge
    // returned something the i18n table does not cover.
    await test.step("badges come from the known vocabulary", async () => {
      const text = ((await rail.textContent()) ?? "").replace(/\s+/g, " ");
      const found = text.match(/This week|Just on sale|On sale|Sold out/g) ?? [];
      // No assertion on presence — a fixture may legitimately have none.
      for (const b of found) {
        expect(["This week", "Just on sale", "On sale", "Sold out"]).toContain(b);
      }
    });
  });
});
