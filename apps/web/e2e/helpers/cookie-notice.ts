import type { Frame, Page } from "@playwright/test";

export function cookieNotice(page: Page) {
  return page.getByRole("region", { name: "Cookie notice" });
}

/**
 * Reloads `/` and resolves once the NEW page has hydrated. The notice decides
 * in a mount effect whether to show, so "not there" means nothing until then.
 * The home page's events read fires from an effect of the render after
 * hydration, by which time the notice's own effect has run and rendered.
 *
 * The old page can still send its own events read after "Got it" is clicked
 * (the read waits for a dynamic import), so only a request seen after the
 * reload commits counts.
 */
export async function reloadHome(page: Page) {
  let committed = false;
  const onNavigated = (frame: Frame) => {
    if (frame === page.mainFrame()) committed = true;
  };
  page.on("framenavigated", onNavigated);
  try {
    const fetched = page.waitForRequest(
      (req) => committed && /\/rest\/v1\/events\?/.test(req.url()),
    );
    await page.reload();
    await fetched;
  } finally {
    page.off("framenavigated", onNavigated);
  }
}
