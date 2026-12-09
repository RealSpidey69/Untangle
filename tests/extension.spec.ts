import { test, expect, chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
// oxlint-disable-next-line no-empty-pattern -- This test owns a persistent extension browser context.
test("unpacked extension opens a review tab using actual extension APIs", async ({}, testInfo) => {
  const folder = resolve("extension");
  const id = createHash("sha256")
    .update(folder)
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  const manifest = JSON.parse(
    await readFile(resolve(folder, "manifest.json"), "utf8"),
  );
  expect(manifest.permissions).toEqual(["activeTab", "storage"]);
  expect(manifest.host_permissions).toBeUndefined();
  const context = await chromium.launchPersistentContext(
    testInfo.outputPath("extension-profile"),
    {
      headless: true,
      channel: "chromium",
      executablePath: process.env.PLAYWRIGHT_EXTENSION_EXECUTABLE_PATH,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        `--disable-extensions-except=${folder}`,
        `--load-extension=${folder}`,
      ],
    },
  );
  try {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.locator("#app").fill("http://127.0.0.1:3000");
    await popup.locator("#url").fill("https://example.com/extension");
    await popup.locator("#title").fill("Extension integration");
    const tabPromise = context.waitForEvent("page");
    await popup.getByRole("button", { name: "Review in Untangle" }).click();
    const tab = await tabPromise;
    await tab.waitForLoadState();
    await expect(
      tab.getByRole("heading", { name: "Review captured link" }),
    ).toBeVisible();
    await expect(tab.getByLabel("Captured title")).toHaveValue(
      "Extension integration",
    );
    await tab.getByRole("button", { name: "Save captured link" }).click();
    await popup.reload();
    await expect(popup.locator("#app")).toHaveValue("http://127.0.0.1:3000");
  } finally {
    await context.close();
  }
});
