/**
 * Directory and share images from the real app: `bun run store` boots OneOff on
 * a fresh database (e2e/run.sh), creates the jobs below through its API and
 * writes 1280x800 screenshots, the 512px logo and the 1200x630 share image (both
 * drawn from the SVGs in assets/) to
 * store/ (git-ignored). The data is made up; the jobs run for real, so their
 * output is what the app itself recorded.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

const ROOT = path.join(import.meta.dirname, "..");
const OUT = path.resolve(process.env.STORE_DIR ?? path.join(ROOT, "store"));

test.skip(process.env.STORE !== "1", "STORE=1 only");
test.use({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });

type Job = { id: string; name: string; status: string };

const inHours = (h: number) =>
  new Date(Date.now() + h * 3_600_000).toISOString();
const DATE = "2026-12-18 09:00:00";
const sh = (script: string) => JSON.stringify({ script });

async function api<T>(
  request: APIRequestContext,
  method: "post" | "get",
  url: string,
  data?: object,
): Promise<T> {
  const res = await request[method](url, { data });
  expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBe(true);
  return (await res.json()).data as T;
}

// Created oldest first: the list shows the newest on top.
async function seed(request: APIRequestContext) {
  const project = async (name: string, color: string) =>
    (
      await api<{ id: string }>(request, "post", "/api/projects", {
        name,
        color,
      })
    ).id;
  const [billing, platform, ops] = [
    await project("Billing", "#10b981"),
    await project("Platform", "#6366f1"),
    await project("Operations", "#f59e0b"),
  ];
  const tags = Object.fromEntries(
    (
      await api<{ id: string; name: string }[]>(request, "get", "/api/tags")
    ).map((t) => [t.name, t.id]),
  );
  const job = (body: object) =>
    api<Job>(request, "post", "/api/jobs", { timezone: "UTC", ...body });

  await job({
    name: "Drop PR-482 preview",
    type: "docker",
    project_id: ops,
    tag_ids: [tags.cleanup, tags.staging],
    scheduled_at: inHours(52),
    priority: 3,
    config: JSON.stringify({
      image: "example.org/ops/preview-cli:2.4",
      command: ["destroy", "pr-482", "--yes"],
      auto_remove: true,
    }),
  });
  await job({
    name: "Migrate schema 0042",
    type: "shell",
    project_id: platform,
    tag_ids: [tags.migration, tags.production],
    scheduled_at: inHours(30),
    priority: 9,
    config: JSON.stringify({
      script: "./bin/migrate up --to 0042",
      workdir: "/srv/app",
      timeout: 900,
    }),
  });
  await job({
    name: "Postgres backup",
    type: "docker",
    project_id: ops,
    tag_ids: [tags.backup, tags.production],
    scheduled_at: inHours(14),
    priority: 6,
    config: JSON.stringify({
      image: "postgres:16",
      command: [
        "pg_dump",
        "-h",
        "db.example.org",
        "-U",
        "backup",
        "-Fc",
        "shop",
        "-f",
        "/backup/shop.dump",
      ],
      volumes: { "/srv/backups": "/backup" },
      auto_remove: true,
    }),
  });
  await job({
    name: "Warm CDN cache",
    type: "http",
    project_id: platform,
    tag_ids: [tags.deployment],
    scheduled_at: inHours(5),
    priority: 5,
    config: JSON.stringify({
      url: "https://cdn.example.com/purge-and-warm",
      method: "POST",
      body: '{"paths":["/","/pricing"]}',
      timeout: 30,
    }),
  });
  await job({
    name: "Expire Acme trial",
    type: "http",
    project_id: billing,
    tag_ids: [tags.production],
    scheduled_at: inHours(3),
    priority: 8,
    config: JSON.stringify({
      url: "https://billing.example.com/api/trials/acme-co/expire",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"reason":"trial_ended"}',
      timeout: 15,
    }),
  });

  // These run now, in this order, so each one's output is the app's own record.
  const done = await job({
    name: "Archive Q3 invoices",
    type: "shell",
    project_id: billing,
    tag_ids: [tags.backup],
    immediate: true,
    priority: 6,
    config: sh(
      [
        'echo "Archiving invoices from 2026-07-01 to 2026-09-30"',
        'echo "Found 1,284 invoices (212 MB)"',
        "sleep 1",
        'echo "Compressed to invoices-2026-q3.tar.zst (38 MB)"',
        'echo "Uploaded to s3://example-archive/billing/invoices-2026-q3.tar.zst"',
        'echo "Checksum verified: 9f2c41ab07d3"',
      ].join("\n"),
    ),
  });
  const failed = await job({
    name: "Purge old sessions",
    type: "shell",
    project_id: platform,
    tag_ids: [tags.cleanup],
    immediate: true,
    priority: 4,
    config: sh(
      [
        'echo "Connecting to cache.example.org:6379"',
        'echo "ERROR: dial tcp cache.example.org:6379: connection refused" >&2',
        'echo "Purge aborted: 0 of 18,402 expired sessions removed" >&2',
        "exit 1",
      ].join("\n"),
    ),
  });
  const running = await job({
    name: "Rebuild search index",
    type: "shell",
    project_id: platform,
    tag_ids: [tags.maintenance],
    immediate: true,
    priority: 7,
    config: sh('echo "Reindexing 48,210 documents"\nexec sleep 300'),
  });
  return { done, failed, running };
}

// The app scrolls inside its layout, not the page.
const scrollContent = (page: Page, to: "top" | "bottom") =>
  page
    .locator(".n-layout-scroll-container:visible")
    .evaluateAll((boxes, where) => {
      for (const box of boxes)
        if (box.scrollHeight > box.clientHeight)
          box.scrollTop = where === "top" ? 0 : box.scrollHeight;
    }, to);

let runningId = "";

test("store images", async ({ page, request }) => {
  await mkdir(OUT, { recursive: true });
  const { done, failed, running } = await seed(request);
  runningId = running.id;
  const status = async (id: string) =>
    (await api<Job>(request, "get", `/api/jobs/${id}`)).status;
  await expect
    .poll(() => status(done.id), { timeout: 40_000 })
    .toBe("completed");
  await expect
    .poll(() => status(failed.id), { timeout: 40_000 })
    .toBe("failed");
  await expect
    .poll(() => status(running.id), { timeout: 40_000 })
    .toBe("running");

  // The repo's own drawings, rendered by the browser: it takes the system-ui font the
  // way the app does, where rsvg-convert falls back silently.
  const draw = async (
    svg: string,
    size: { width: number; height: number },
    file: string,
    transparent = false,
  ) => {
    const art = await page.context().newPage();
    await art.setViewportSize(size);
    await art.goto(pathToFileURL(path.join(ROOT, svg)).href);
    await art.screenshot({
      path: path.join(OUT, file),
      omitBackground: transparent,
    });
    await art.close();
  };
  await draw(
    "assets/logo/oneoff-logo.svg",
    { width: 512, height: 512 },
    "logo-512.png",
    true,
  );
  await draw(
    "assets/social/og-image.svg",
    { width: 1200, height: 630 },
    "og.png",
  );

  const shot = async (p: Page, file: string) => {
    await p.mouse.move(0, 0);
    await p.screenshot({ path: path.join(OUT, file) });
  };

  await page.goto("/jobs");
  await expect(
    page.getByRole("cell", { name: "Rebuild search index" }),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: "running" })).toBeVisible();
  await shot(page, "01-jobs.png");

  await page.getByRole("button", { name: "Create Job" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Enter job name").fill("Expire Globex trial");
  const pick = async (label: string, option: string) => {
    await dialog
      .locator(".n-form-item", { hasText: label })
      .locator(".n-base-selection")
      .first()
      .click();
    await page.locator(".n-base-select-option", { hasText: option }).click();
  };
  await pick("Job Type", "HTTP");
  await pick("Project", "Billing");
  await dialog.getByText("Schedule for Later").click();
  await dialog.getByPlaceholder("Select date and time").click();
  await dialog.getByPlaceholder("Select date and time").fill(DATE);
  await dialog.getByPlaceholder("Select date and time").press("Enter");
  await dialog.locator(".n-card-header__main").click(); // closes the date panel
  const rail = (await dialog.locator(".n-slider").boundingBox())!;
  await page.mouse.click(
    rail.x + (rail.width * 7) / 9,
    rail.y + rail.height / 2,
  ); // priority 8
  await pick("Tags", "production");
  await page.keyboard.press("Escape"); // closes the tag list, not the dialog
  await expect(page.locator(".n-base-select-menu:visible")).toHaveCount(0);
  // Typing into the configuration fields below hangs the page (see the PR), so they stay untouched.
  await dialog
    .locator(".n-scrollbar-container")
    .first()
    .evaluate((box) => (box.scrollTop = 0));
  await shot(page, "02-create-job.png");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const settled = () =>
    expect(page.locator(".n-base-loading:visible")).toHaveCount(0);
  const detail = async (job: Job, file: string) => {
    await page.goto(`/jobs/${job.id}`);
    await expect(
      page.getByRole("heading", { name: job.name, exact: true }),
    ).toBeVisible();
    await page.locator(".n-data-table-expand-trigger").first().click();
    await expect(page.getByText("Output", { exact: true })).toBeVisible();
    await settled();
    await scrollContent(page, "bottom");
    await shot(page, file);
  };
  await detail(done, "03-job-output.png");

  await page.goto("/executions");
  await page
    .getByRole("row")
    .filter({ hasText: "failed" })
    .locator(".n-data-table-expand-trigger")
    .click();
  await expect(page.getByText("Error", { exact: true })).toBeVisible();
  await settled();
  await scrollContent(page, "top");
  await shot(page, "04-executions.png");
});

// The running job would outlive the run, and the server waits for it on exit.
test.afterAll(async ({ request }) => {
  if (runningId) await request.post(`/api/jobs/${runningId}/cancel`);
});
