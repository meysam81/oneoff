// Typing into a job's configuration on the Create Job form must not hang the
// page. Each config component re-read its v-model whenever it changed and
// emitted its config back, so every keystroke started an endless loop.
// Run with `e2e/run.sh e2e/job-config.spec.ts` (a production build).
import { expect, test } from "@playwright/test";

const FIELDS = [
  {
    type: "HTTP",
    placeholder: "https://api.example.com/endpoint",
    text: "https://example.com/hooks/trial-ended",
  },
  { type: "Shell", placeholder: "echo", text: "echo done" },
  { type: "Docker", placeholder: "nginx:latest", text: "alpine:3" },
];

// A hung page never finishes the keystrokes, so fail fast instead of waiting 90s.
test.setTimeout(30_000);

for (const field of FIELDS) {
  test(`typing into the ${field.type} config keeps the page responsive`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create Job" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .locator(".n-form-item", { hasText: "Job Type" })
      .locator(".n-base-selection")
      .first()
      .click();
    await page
      .locator(".n-base-select-option", { hasText: field.type })
      .click();

    const input = dialog
      .getByPlaceholder(field.placeholder, { exact: false })
      .first();
    await input.pressSequentially(field.text, { timeout: 15_000 });

    await expect(input).toHaveValue(field.text);
    // The main thread still answers.
    expect(await page.evaluate(() => document.title.length >= 0)).toBe(true);
  });
}

test("the typed config is what the form sends", async ({ page }) => {
  // Catch the create request instead of running the job.
  const sent = new Promise<{ config: string }>((resolve) =>
    page.route("**/api/jobs**", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      resolve(route.request().postDataJSON());
      return route.abort();
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Create Job" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Enter job name").fill("Expire a trial");
  await dialog
    .locator(".n-form-item", { hasText: "Job Type" })
    .locator(".n-base-selection")
    .first()
    .click();
  await page.locator(".n-base-select-option", { hasText: "HTTP" }).click();
  await dialog
    .getByPlaceholder("https://api.example.com/endpoint")
    .pressSequentially("https://example.com/hooks/trial-ended");
  await dialog.getByRole("button", { name: /Create/ }).click();

  expect(JSON.parse((await sent).config)).toMatchObject({
    url: "https://example.com/hooks/trial-ended",
    method: "GET",
  });
});
