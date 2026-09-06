/**
 * Build the annotated screenshots for the /concerts feature-launch post.
 *
 * Annotations are drawn IN THE PAGE (a DOM overlay) rather than composited
 * afterwards, so an arrow always lands on the element it points at — the
 * coordinates come from `getBoundingClientRect()` at capture time. A crop
 * pipeline that hardcodes pixel offsets breaks the moment the page reflows.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Resolved through apps/web, the package that declares the dependency. This
// folder has no package.json, so a bare import fails from here — which is why
// this originally carried a hardcoded absolute path into one machine's pnpm
// store, pinned to playwright@1.59.1. That ran nowhere but the laptop that
// wrote it and would have broken on the next dependency bump.
//
// `@playwright/test`, not `playwright`: apps/web declares the former and it
// re-exports `chromium`. The bare `playwright` package is only present as a
// hoisted transitive, so resolving it would depend on the store layout rather
// than on a dependency anyone declared.
const pw = await import(
  pathToFileURL(
    createRequire(new URL("../../../../web/package.json", import.meta.url)).resolve(
      "@playwright/test",
    ),
  ).href
);
// `@playwright/test` is CJS, so under ESM interop the exports land on `default`
// rather than as named bindings — destructuring `{ chromium }` directly yields
// undefined and fails later at `.launch()`. Read both shapes so this keeps
// working if the package ever ships real ESM.
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("could not resolve chromium from @playwright/test");

// 🚨 Anchored to THIS FILE, not the caller's cwd — the same bug make-covers.mjs
// documents. The previous relative path only resolved when run from one
// specific directory and otherwise wrote the shots somewhere else entirely
// while still reporting success.
const OUT = join(dirname(fileURLToPath(import.meta.url)), "images");
mkdirSync(OUT, { recursive: true });

/**
 * Locale. `node make-shots.mjs zh` captures the Chinese UI for the RedNote
 * post; no argument keeps the English set for IG / FB / Threads.
 *
 * The whole point is that RedNote readers see the interface they will actually
 * land on — an English screenshot under a Chinese caption is the same class of
 * mismatch as a mockup under a "here's the feature" post.
 */
const LOCALE = process.argv[2] === "zh" ? "zh" : "en";
const BASE = LOCALE === "zh" ? "http://localhost:3000/zh" : "http://localhost:3000";
const SUFFIX = LOCALE === "zh" ? "-zh" : "";

/**
 * Annotation labels per locale.
 *
 * Not machine-translated: these mirror the wording the site itself uses in
 * `messages/zh.json` ("开售" for the sale state, "筛选" for the chips) so the
 * annotation vocabulary and the UI vocabulary agree.
 */
const L = {
  en: { badge: "Sale status", price: "Real price range", filter: "Filter by release" },
  zh: { badge: "开票状态", price: "真实票价区间", filter: "按开票筛选" },
}[LOCALE];

/**
 * Annotation colour — deliberately OUTSIDE the site's own palette.
 *
 * 🚨 THE FIRST VERSION USED THE SITE'S ANNO (#FF6B35) AND THAT WAS WRONG
 * TWICE OVER. The page already spends orange on links, the active filter chip,
 * price pills and section rules, so an orange arrow read as part of the UI it
 * was supposed to be pointing at — the annotation disappeared into its own
 * subject. And #FF6B35 measures 2.84:1 on white, which FAILS WCAG AA (4.5:1)
 * for text at this size.
 *
 * Violet is chosen by measurement, not taste. Against the two colours the page
 * uses to mean something (orange #ff6b35, green #16a34a) it is the candidate
 * furthest from BOTH in hue, and it clears AA on white:
 *
 *   candidate        white contrast   min hue distance from UI colours
 *   magenta #d6009a       4.85:1        59°   (too close to orange)
 *   violet  #7c3aed       5.70:1       114°   <- chosen
 *   blue    #1d4ed8       6.70:1        82°   (closer to green)
 *   cyan    #0891b2       3.68:1       176°   (fails AA on white)
 *
 * Nothing in the product is violet, so violet can only mean "we added this".
 */
const ANNO = "#7c3aed";

/**
 * Halo behind label text.
 *
 * Labels land on white page chrome AND on dark concert posters, so a single
 * text colour cannot carry both. The halo is what makes the violet readable on
 * artwork; without it "Sale status" sat unreadable over a black poster in an
 * earlier render.
 */
const HALO = "#ffffff";

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 620, height: 775 },
  deviceScaleFactor: 2,
});
await page.goto(`${BASE}/concerts`, { waitUntil: "networkidle" });

const gotIt = page.getByRole("button", { name: /Got it|知道了|好的/i });
if (await gotIt.count()) await gotIt.first().click();
await page.waitForTimeout(600);

/**
 * Draw a ring around each target plus a labelled arrow.
 *
 * `specs` = [{ pick, label, side }] where `pick` runs in the page and returns
 * an element. Drawn as one absolutely-positioned overlay so a full-page
 * screenshot captures it.
 */
async function annotate(specs) {
  await page.evaluate(
    ({ specs, ANNO, HALO }) => {
      document.getElementById("__anno")?.remove();
      const layer = document.createElement("div");
      layer.id = "__anno";
      Object.assign(layer.style, {
        position: "absolute",
        inset: "0",
        pointerEvents: "none",
        zIndex: "99999",
      });
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("width", String(document.documentElement.scrollWidth));
      svg.setAttribute("height", String(document.documentElement.scrollHeight));
      Object.assign(svg.style, { position: "absolute", left: "0", top: "0", overflow: "visible" });

      const defs = document.createElementNS(svgNS, "defs");
      defs.innerHTML =
        `<marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">` +
        `<path d="M 0 0 L 10 5 L 0 10 z" fill="${ANNO}"/></marker>`;
      svg.appendChild(defs);

      for (const s of specs) {
        const el = eval(s.pick);
        if (!el) continue;
        const b = el.getBoundingClientRect();
        const x = b.x + window.scrollX;
        const y = b.y + window.scrollY;
        const pad = 6;

        const ring = document.createElementNS(svgNS, "rect");
        ring.setAttribute("x", String(x - pad));
        ring.setAttribute("y", String(y - pad));
        ring.setAttribute("width", String(b.width + pad * 2));
        ring.setAttribute("height", String(b.height + pad * 2));
        ring.setAttribute("rx", "12");
        ring.setAttribute("fill", "none");
        // Double ring: a white outer stroke keeps the violet visible where it
        // crosses a dark poster, which a single stroke did not.
        const halo = ring.cloneNode();
        halo.setAttribute("stroke", HALO);
        halo.setAttribute("stroke-width", "6");
        svg.appendChild(halo);
        ring.setAttribute("stroke", ANNO);
        ring.setAttribute("stroke-width", "3");
        svg.appendChild(ring);

        // Label ABOVE the target, not beside it. At this width there is no
        // horizontal room, and a side label collided with the neighbouring
        // card's title in the first render.
        // `right` exists because the chip strip sits directly above a section
        // heading — a below-label overlapped "National Stadium" no matter how
        // far it was pushed, and an above-label would collide with the page
        // subtitle. Sideways is the only free space there.
        const side = s.place === "right";
        const below = s.place === "below";
        const lift = below ? 74 : 46;
        // Clamp the label inside the frame. Centring on a target near an edge
        // pushed "Real price range" off the right side in the first render.
        const half = s.label.length * 6.2;
        const vw = document.documentElement.clientWidth;
        // A side label must clear the whole ROW, not just the ringed element:
        // the chip strip continues to the right, so `x + width` landed the
        // label on top of the neighbouring "Tickets available" chip.
        const rowRight = s.clearTo
          ? (eval(s.clearTo)?.getBoundingClientRect().right ?? b.right) + window.scrollX
          : x + b.width;
        const cx = side
          ? rowRight + pad + 40
          : Math.min(Math.max(x + b.width / 2, half + 12), vw - half - 12);
        const ly = side ? y + b.height / 2 + 7 : below ? y + b.height + pad + lift : y - pad - lift;

        const line = document.createElementNS(svgNS, "path");
        const tx = x + b.width / 2;
        if (side) {
          const ay = y + b.height / 2;
          line.setAttribute("d", `M ${cx - 10} ${ay} L ${x + b.width + pad + 4} ${ay}`);
        } else {
          const ey = below ? y + b.height + pad + 4 : y - pad - 4;
          const sy = below ? ly - 16 : ly + 10;
          // Elbow: drop from under the (possibly clamped) label, then run
          // across to the target's centre, so the head lands on the element.
          const midY = (sy + ey) / 2;
          line.setAttribute("d", `M ${cx} ${sy} L ${cx} ${midY} L ${tx} ${midY} L ${tx} ${ey}`);
        }
        const lineHalo = line.cloneNode();
        lineHalo.setAttribute("stroke", HALO);
        lineHalo.setAttribute("stroke-width", "7");
        lineHalo.setAttribute("fill", "none");
        svg.appendChild(lineHalo);
        line.setAttribute("stroke", ANNO);
        line.setAttribute("stroke-width", "3");
        line.setAttribute("fill", "none");
        line.setAttribute("marker-end", "url(#ah)");
        svg.appendChild(line);

        // White halo behind the label so it stays readable over artwork.
        const label = document.createElementNS(svgNS, "text");
        label.setAttribute("x", String(cx));
        label.setAttribute("y", String(ly));
        label.setAttribute("text-anchor", side ? "start" : "middle");
        label.setAttribute("stroke", HALO);
        label.setAttribute("stroke-width", "7");
        label.setAttribute("stroke-linejoin", "round");
        label.setAttribute("font-size", "22");
        label.setAttribute("font-weight", "800");
        label.setAttribute(
          "font-family",
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        );
        label.textContent = s.label;
        svg.appendChild(label);

        const text = document.createElementNS(svgNS, "text");
        text.setAttribute("x", String(cx));
        text.setAttribute("y", String(ly));
        text.setAttribute("text-anchor", side ? "start" : "middle");
        text.setAttribute("fill", ANNO);
        text.setAttribute("font-size", "22");
        text.setAttribute("font-weight", "800");
        text.setAttribute(
          "font-family",
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        );
        text.textContent = s.label;
        svg.appendChild(text);
      }
      layer.appendChild(svg);
      document.body.appendChild(layer);
    },
    { specs, ANNO, HALO },
  );
}

const clearAnno = () => page.evaluate(() => document.getElementById("__anno")?.remove());

const CARD = `[...document.querySelectorAll('a')].find(a => a.querySelector('h3') && /On sale|在售|刚开售/.test(a.innerText) && /\\$\\d/.test(a.innerText))`;

// ── Image 2: the sale badge ────────────────────────────────────────────────
await annotate([
  {
    pick: `(() => { const c = ${CARD}; return c && [...c.querySelectorAll('span')].find(s=>/^(On sale|Just on sale|在售|刚开售|即将开售)$/.test(s.textContent.trim())); })()`,
    label: L.badge,
    place: "right",
    // Clear the poster AND the date line — this card is dense on every side,
    // so the label needs the empty gutter past the artwork.
    clearTo: `(() => { const c = ${CARD}; return c && c.querySelector('img'); })()`,
  },
]);
await page.evaluate((sel) => {
  const c = eval(sel);
  c?.scrollIntoView({ block: "center" });
}, CARD);
await page.waitForTimeout(300);
await annotate([
  {
    pick: `(() => { const c = ${CARD}; return c && [...c.querySelectorAll('span')].find(s=>/^(On sale|Just on sale|在售|刚开售|即将开售)$/.test(s.textContent.trim())); })()`,
    label: L.badge,
    place: "right",
    // Clear the poster AND the date line — this card is dense on every side,
    // so the label needs the empty gutter past the artwork.
    clearTo: `(() => { const c = ${CARD}; return c && c.querySelector('img'); })()`,
  },
]);
await page.screenshot({ path: `${OUT}/anno-02-badge${SUFFIX}.png` });
await clearAnno();

// ── Image 3: the price range ───────────────────────────────────────────────
await annotate([
  {
    pick: `(() => { const c = ${CARD}; return c && [...c.querySelectorAll('span')].find(s=>/^\\$[\\d,]+[–-]\\$?[\\d,]+$/.test(s.textContent.trim())); })()`,
    label: L.price,
    place: "above",
  },
]);
await page.screenshot({ path: `${OUT}/anno-03-price${SUFFIX}.png` });
await clearAnno();

// ── Image 4: the filter chips ──────────────────────────────────────────────
//
// 🚨 WIDER VIEWPORT ON PURPOSE. The chip strip is `hidden sm:flex`, so below
// the `sm` breakpoint it collapses to a single `All · 252` dropdown and the
// "Just on sale · 31" button does not exist. The first render at 620px
// therefore found no target and drew the arrow on the site logo instead —
// a wrong annotation, which is worse than no annotation.
await page.setViewportSize({ width: 1000, height: 720 });
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(500);

const chipTarget = `[...document.querySelectorAll('button')].find(b => /(Just on sale|刚开售) · \\d+/.test(b.textContent))`;
const chipExists = await page.evaluate(`!!(${chipTarget})`);
if (!chipExists) throw new Error("chip target missing — refusing to draw a misplaced arrow");

await annotate([
  {
    pick: chipTarget,
    label: L.filter,
    place: "right",
    clearTo: `[...document.querySelectorAll('button')].find(b => /(Tickets available|有票)/.test(b.textContent))`,
  },
]);
await page.screenshot({ path: `${OUT}/anno-04-filters${SUFFIX}.png` });
await clearAnno();

await browser.close();
console.log("done");
