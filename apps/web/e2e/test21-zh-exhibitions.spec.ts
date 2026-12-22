import { test, expect } from "@playwright/test";

/**
 * `/zh/exhibitions` grid cards label a free exhibition in Chinese (desktop).
 * E2E-22 of docs/test-plans/e2e-completion-plan.md.
 *
 * The grid variant of ExhibitionCard once printed the literal "Free" (#101).
 * Live data: the test counts badges in either language, so a badge that falls
 * back to English fails instead of being missed, and it skips only when no
 * free exhibition runs today.
 *
 * Sister: test21-mobile-exhibitions-filter.spec.ts.
 */

const TYPE_SECTIONS =
  /^(艺术与画廊|剧场与表演|花园、步道与户外|野生动物与自然|历史文化遗产|灯光、声音与沉浸体验|亲子与主题乐园|其他体验)$/;

test("E2E-22 free badges on /zh/exhibitions grid cards read 免费, never Free", async ({ page }) => {
  await page.goto("/zh/exhibitions");
  const sections = page.getByRole("region", { name: TYPE_SECTIONS });
  await expect(sections.first()).toBeVisible();

  const chinese = await sections.getByText("免费", { exact: true }).count();
  const english = await sections.getByText("Free", { exact: true }).count();
  test.skip(chinese + english === 0, "no free exhibition runs today");
  expect(english).toBe(0);
  expect(chinese).toBeGreaterThan(0);
});
