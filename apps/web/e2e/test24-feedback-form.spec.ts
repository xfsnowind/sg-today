import { test, expect } from "@playwright/test";
import { openPage } from "./gate";

/**
 * The `/feedback` form (desktop): attachment size check, the submit gate, and
 * what reaches `/api/feedback`, which is stubbed. E2E-27 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * In CI the real route answers 503 (no Resend key), so only the stub can show
 * the done state.
 */

const MB = 1024 * 1024;
const big = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.alloc(11 * MB),
});
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test("E2E-27 oversize files are named and skipped, submit sends multipart", async ({ page }) => {
  const sent: { contentType: string; body: string }[] = [];
  await page.route(
    (url) => url.pathname === "/api/feedback",
    (route) => {
      sent.push({
        contentType: route.request().headers()["content-type"] ?? "",
        body: route.request().postData() ?? "",
      });
      return route.fulfill({ status: 200, json: { ok: true } });
    },
  );
  await openPage(page, "/feedback");
  const submit = page.getByRole("button", { name: "Send Feedback" });
  const files = page.locator('input[type="file"]');
  const attached = page.getByRole("listitem");

  await test.step("submit waits for email and message", async () => {
    await expect(submit).toBeDisabled();
    await page.getByLabel("Name").fill("E2E Tester");
    await page.getByLabel("Email").fill("tester@example.com");
    await expect(submit).toBeDisabled();
    await page.getByLabel("Subject").fill("E2E subject");
    await page.getByLabel("Message").fill("E2E message body");
    await expect(submit).toBeEnabled();
  });

  await test.step("an oversize file is named and not listed", async () => {
    await files.setInputFiles([big("huge.pdf")]);
    await expect(page.getByText('"huge.pdf" exceeds 10 MB — skipped')).toBeVisible();
    await expect(attached).toHaveCount(0);
  });

  await test.step("two oversize files in one pick share one message", async () => {
    await files.setInputFiles([big("first.pdf"), big("second.pdf")]);
    await expect(page.getByText('"first.pdf, second.pdf" exceed 10 MB — skipped')).toBeVisible();
    await expect(attached).toHaveCount(0);
  });

  await test.step("a small image is listed and can be removed", async () => {
    await files.setInputFiles([{ name: "shot.png", mimeType: "image/png", buffer: PNG }]);
    await expect(attached).toHaveText([/shot\.png/]);
    await attached.getByRole("button", { name: "×" }).click();
    await expect(attached).toHaveCount(0);
  });

  await test.step("submit posts the fields and the kept file as multipart", async () => {
    await files.setInputFiles([
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("e2e notes") },
    ]);
    await submit.click();
    await expect(page.getByRole("heading", { name: "Got it — thanks." })).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0].contentType).toMatch(/^multipart\/form-data; boundary=/);
    for (const [field, value] of [
      ["name", "E2E Tester"],
      ["email", "tester@example.com"],
      ["subject", "E2E subject"],
      ["message", "E2E message body"],
    ]) {
      expect(sent[0].body).toContain(`name="${field}"\r\n\r\n${value}\r\n`);
    }
    expect(sent[0].body).toContain('name="files"; filename="notes.txt"');
    expect(sent[0].body).not.toContain("shot.png");
  });
});
