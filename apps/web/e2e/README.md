# E2E test conventions

Rules to keep these tests fast, readable, and easy to review.
Apply when writing new specs or auditing existing ones.

---

## 1. Group by shared external condition

Pack as many assertions as possible into **one `test()`** when they share the
same setup (`page.goto`, `mockDate`, viewport, fixture data shape).

- Setup runs once per `test()` — repeating it 5× across 5 sibling `test()`s
  costs 5× the dev-server hits, hydration, and Playwright fixture spin-up.
- Run-time win is real: 18 → 7 tests cut test8 wall-clock from ~30s → ~11s.

Split into **separate `test()`** only when:

- Setup URL/query is genuinely different (e.g. `?mockDate=2026-04-25` vs
  `?mockDate=2026-04-26`).
- Viewport is different (mobile vs desktop) — Playwright projects already
  enforce this via `testMatch: /test\d+-mobile/`.
- One scenario commits state and the next needs a clean slate AND going via
  `test.step` with an inline reload would be confusing.

If a sub-scenario only differs in URL after an interaction (e.g. one clicks
Apply, another clicks Cancel), do them as `test.step()` blocks inside one
test and reload between with `await page.goto(...)`.

---

## 2. Use `test.step()` for sub-sections

Inside a consolidated test, wrap each logical sub-check in `await test.step()`.

```ts
test("scaffold + anchor + scroll", async ({ page }) => {
  await page.goto("/exhibitions");
  await page.waitForLoadState("networkidle");
  const { dialog } = await openPopover(page);

  // Scaffold smoke test.
  await test.step("renders header + presets + footer", async () => {
    await expect(dialog.getByRole("heading", ...)).toBeVisible();
    // ...
  });

  // Anchor contract: dialog.top ≈ trigger.bottom + 8.
  await test.step("anchored to trigger", async () => {
    // ...
  });
});
```

**Why steps over inline blocks:**

- Playwright's HTML report shows steps as collapsible nodes — you can spot
  exactly which sub-check failed without reading the test code.
- Trace viewer breaks each step into its own timeline, making debugging
  state-dependent failures much easier.

**Don't** wrap a single assertion in a step; the noise outweighs the signal.
Use steps when a sub-section has 3+ lines or a coherent purpose.

---

## 3. Section delimiter style

Inside any file, use the **bold horizontal rule** for top-level groupings
(usually a `test.describe` boundary):

```ts
// ─────────────────────────────────────────────────────────────────────────────
// Group N: short title.
// - Bullet point 1.
// - Bullet point 2.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("Group N", () => {
  // ...
});
```

Inside a `test()`, use a **plain comment block** above each `test.step()`:

```ts
// 1-line "why this step exists".
// Optional 2nd line for non-obvious selector / timing detail.
await test.step("step name", async () => {
  // ...
});
```

Use **multi-line list comments** when one comment carries multiple points:

```ts
// Group X: chip filters.
// - Single-select with leading "All · N".
// - ?filter= URL sync (router.replace is async — use expect.poll).
// - Active filter must NOT collapse type sections to a flat grid.
```

Never join multiple points with `;` — newlines read more clearly:

```ts
// BAD:  Renders fine; All chip is on; URL has filter=.
// GOOD:
//   Renders fine.
//   All chip is on.
//   URL has filter=.
```

---

## 4. File-level docstring

Each spec file starts with a JSDoc block that names:

- What surface it covers.
- Sister files (mobile vs desktop counterparts).
- Any non-obvious context (portal, draft pattern, async router, etc.).

```ts
/**
 * Visit-date popover on /exhibitions (desktop).
 *
 * Why a portal: trigger lives inside a sticky strip with backdrop-blur,
 * which creates a containing block for fixed children — without portal,
 * the bottom-sheet would float halfway up the page on mobile.
 *
 * Sister: test4-mobile-exhibitions.spec.ts.
 */
```

---

## 5. An empty page fails; a missing data shape may skip

The `gate` project (`gate.setup.ts`, E2E-01) runs before `desktop` and
`mobile`. It fails the run when `/` or `/exhibitions` renders its empty state,
which is also what a dev server without `NEXT_PUBLIC_SUPABASE_*` renders. So
a spec may assume the database returns events and exhibitions. The gate does not
read `/concerts`, so test13 opens it through its own `openConcerts`, which fails
when the page lists no concert:

- A step that finds no cards, no sections or no "View all" where the live
  data always has them FAILS. Assert it (`await expect(cards.first()).toBeVisible()`),
  never `if ((await cards.count()) === 0) return;`. Those returns were how the
  suite used to pass against an empty page.
- `test.skip(condition, "reason")` at the top of a test, or an early return
  inside a `test.step()`, is only for a data shape the live data can lack on
  a given day (no exhibition closing this week → no Last chance rail, no
  headliner on sale). A step-level `test.skip()` skips the rest of the test,
  so inside a step prefer the early return.
- A one-shot read (`count()`, `isVisible()`) right after `goto` sees the
  server's HTML, before a filter in the URL is applied. Open the page with
  `openPage` or `refetched` from `gate.ts` first (§8b).

A skip still passes, so CI's "E2E skip count" step
(`scripts/e2e-skip-report.mjs`) lists every skipped test with its reason in
the job summary and warns when any skipped. Give every skip a reason: it is
the only explanation that reaches the summary.

```ts
test("rail behaviours", async ({ page }) => {
  await openPage(page, "/exhibitions");
  const section = page.getByRole(...);
  if ((await section.count()) === 0) {
    test.skip(true, "No exhibition closes within 7 days; rail omitted.");
    return;
  }

  await test.step("step that needs a special data shape", async () => {
    if ((await someLocator.count()) === 0) return; // skip just this step
    await expect(...).toBeVisible();
  });
});
```

---

## 6. URL assertions: poll, don't read

Next.js's `router.replace`/`router.push` are async. Reading `page.url()`
synchronously after a click is racy and produces flakes.

```ts
// BAD: race
await chip.click();
expect(page.url()).toMatch(/filter=/); // may read pre-update URL

// GOOD options:
await chip.click();
await page.waitForURL(/filter=/, { timeout: 3000 });

// or:
await chip.click();
await expect.poll(() => page.url(), { timeout: 3000 }).toMatch(/filter=/);

// expect(page).toHaveURL also polls internally:
await chip.click();
await expect(page).toHaveURL(/filter=/);
```

---

## 7. Controlled date inputs need a React-aware setter

`<input type="date">` controlled by React state ignores `Playwright.fill()`
sometimes — React's value-tracker sees no change and skips onChange. Use a
helper that pulls the prototype value setter:

```ts
async function setDateInput(page: Page, input: Locator, iso: string) {
  const handle = await input.elementHandle();
  await page.evaluate(
    ({ el, value }) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(el as HTMLInputElement, value);
      (el as HTMLInputElement).dispatchEvent(new Event("input", { bubbles: true }));
      (el as HTMLInputElement).dispatchEvent(new Event("change", { bubbles: true }));
    },
    { el: handle!, value: iso },
  );
}
```

No spec uses a date input today: the date pickers are calendars, driven
through their day buttons (test9, test12, test13).

---

## 8. Match by shape, not by literal data

Fixture data changes over time (events come and go). Tests must not
hard-code specific event titles or counts:

```ts
// BAD
await expect(page.getByText("Roald Dahl's BFG")).toBeVisible();

// GOOD
await expect(page.getByRole("region", { name: "Exhibitions and Attractions" })).toBeVisible();
await expect(page.getByText(/See all \d+/)).toBeVisible();
await expect(page.getByText(/^All · \d+$/)).toBeVisible();
```

---

## 8b. Wait for STATE, not for the network

`page.waitForLoadState("networkidle")` is not "the page is ready" — it is
"the network went quiet for 500ms", which is neither what a test means nor
something a page with a dozen remote images guarantees. Playwright's own docs
discourage it.

It looks harmless while a page renders nothing. On 2026-09-05 the dev server
started without env (see `docs/deployment-and-ops.md` §4), every page rendered
its empty state, and every network-quiet wait resolved instantly. The moment
the server had data, two specs began flaking:

- `test3` weekend — two `goto` + networkidle pairs pushed the test past its
  30s budget at ~1 run in 4. A request probe found ZERO pending requests 8s
  after load: nothing was hanging, it was just slow waiting.
- `test2` scroll-to-top — read `window.scrollY` once as a PREMISE and asserted
  afterwards, so a re-render landing between those two lines changed the
  document height, clamped the scroll under the button's 400px threshold, and
  invalidated the premise the assertion still trusted.

What to wait on instead, in order of preference:

```ts
// 1. The element the assertion is about (web-first, auto-retrying):
await expect(page.getByRole("button", { name: "Next Week" })).toBeVisible();

// 2. The app's own loading state — `home-client` renders role="status" while
//    fetching. Its absence alone proves nothing (it is also absent before the
//    fetch starts), so `refetched` waits for the read's reply, then for it:
await refetched(page, () => nextWeekPill.click());

// 3. Never a premise read once and asserted later. Settle the page first,
//    then drive the state absolutely so it holds while the assertion polls:
await page.evaluate(() => window.scrollTo(0, 800));
await expect(scrollTopButton).toHaveCSS("opacity", "1");
```

`e2e/gate.ts` packages the two waits most specs need:

- `openPage(page, path)`: `goto`, then the H1 is visible and the page is
  hydrated (`hydrated(page)`). `goto` returns at the load event, with the
  server's HTML on screen: a filter in the URL is not applied yet, and a value
  typed or selected is lost when the field hydrates. Playwright's own checks do
  not cover that, because the field is visible and enabled.
- `refetched(page, action)`: run a `goto` or a filter change on the home page,
  then wait for the Supabase read it starts to land and the spinner to clear.
  The spinner alone is no signal, because it is also absent before the read
  starts.

About 25 `networkidle` calls remain, in files not otherwise touched since
(test5, test9, test10-mobile-i18n) and in three places that keep it on
purpose: `/concerts` (test13, test13-mobile) refetches with no loading state to
wait for, and test14's third group counts requests, so network quiet is what it
measures. Convert the others when a file is next touched.

---

## 9. Run

```bash
# Default (auto-managed dev server on :3000). Runs `gate` and `prewarm` first.
cd apps/web && pnpm test:e2e

# Managed dev server on another port (a parallel worktree)
PLAYWRIGHT_PORT=3241 pnpm test:e2e

# Against an existing dev server (e.g. parallel git worktree on :3002)
PLAYWRIGHT_BASE_URL=http://localhost:3002 pnpm test:e2e

# Single file / project / grep
pnpm test:e2e --project=desktop e2e/test8-exhibitions.spec.ts
pnpm test:e2e --project=mobile -g "bottom sheet"

# Against a warm server, skipping the gate and prewarm projects
PLAYWRIGHT_BASE_URL=http://localhost:3002 pnpm test:e2e --no-deps e2e/test8-exhibitions.spec.ts
```

---

## 10. Naming

- Files: `testN-{slug}.spec.ts` for desktop, `testN-mobile{-suffix}.spec.ts`
  for mobile (Playwright project routing matches `/test\d+-mobile/`).
- Test names: imperative, summary of the WHOLE consolidated test
  (e.g. `"hero, structure, last-chance style, paths back to home"`).
- `test.step` names: short and concrete (`"Apply commits draft → URL"`,
  not `"verify URL after Apply"`).

---

## i18n locale conventions

- Default locale `en` serves bare paths (`/`, `/about`). Existing tests assert against English at bare paths and don't need locale parametrization.
- Chinese tests live in `test10-i18n.spec.ts` (desktop) and `test10-mobile-i18n.spec.ts` (mobile, auto-routed to mobile project via `testMatch: /test\d+-mobile/`) and visit `/zh/...` paths.
- When asserting Chinese text, prefer regex over literal strings to tolerate punctuation/whitespace variations: `expect(h1).toContainText(/新加坡|展览/)` rather than `toHaveText("新加坡 — 展览")`.
- `getByRole('link', { name: '展览' })` works because `useTranslations('nav').exhibitions` resolves to "展览" from `messages/zh.json`.
- `<LocaleSwitcher>` renders a `<button>` with `aria-label="Switch to Chinese"` (English) or `"Switch to English"` (Chinese). The switcher exists in BOTH nav and footer, so use `.first()` or `getByRole("contentinfo").getByRole("button", ...)` to disambiguate.
- The locale cookie (`sg-locale`) is informational; it does NOT trigger automatic redirects (Decision 2 of the i18n design spec). Tests confirm this in `test10-i18n.spec.ts` ("no auto-redirect even with locale cookie").
