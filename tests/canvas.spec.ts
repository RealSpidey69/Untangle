import { test, expect } from "@playwright/test";

test("save, edit, search, export, import and delete a bookmark", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Save your first link" }).click();
  await page.getByLabel("Title", { exact: true }).fill("Motion inspiration");
  await page.getByLabel("Link", { exact: true }).fill("https://motion.dev");
  await page.getByLabel("Emoji", { exact: true }).fill("⚡");
  await page.getByLabel("Tags").fill("Important, Animation");
  await page.getByLabel("Your note").fill("Try spring transitions");
  await page.getByRole("button", { name: "Save idea" }).click();
  await expect(
    page.getByRole("heading", { name: "Motion inspiration" }),
  ).toBeVisible();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.getByText("Try spring transitions")).toBeVisible();
  await page.getByRole("heading", { name: "Motion inspiration" }).dblclick();
  await page.getByLabel("Title", { exact: true }).fill("Motion reference");
  await page.getByRole("button", { name: "Save idea" }).click();
  await page.getByLabel("Search cards").fill("not-found");
  await expect(page.locator(".react-flow__node")).toHaveCSS("opacity", "0.16");
  await page.getByLabel("Clear search").click();
  const download = page.waitForEvent("download");
  await page.getByLabel("Export backup").click();
  const backup = await download;
  const path = await backup.path();
  await page.getByRole("heading", { name: "Motion reference" }).dblclick();
  await page.getByRole("button", { name: "Delete card" }).click();
  await expect(
    page.getByRole("button", { name: "Save your first link" }),
  ).toBeVisible();
  await page.locator("input[type=file]").setInputFiles(path!);
  await expect(
    page.getByRole("heading", { name: "Motion reference" }),
  ).toBeVisible();
});

test("connect cards, label the relationship, drag and persist", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Or explore an example canvas" })
    .click();
  const from = page.locator('[data-id="c"] .react-flow__handle-bottom');
  const to = page.locator('[data-id="b"] .react-flow__handle-top');
  await from.click();
  await to.click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await page.locator(".react-flow__edge").last().click();
  await page.getByLabel("Connection label").fill("inspired by");
  await page.getByRole("button", { name: "Save connection" }).click();
  await expect(page.getByText("inspired by")).toBeVisible();
  const node = page.locator('[data-id="a"]');
  const before = await node.boundingBox();
  await page.mouse.move(before!.x + 100, before!.y + 70);
  await page.mouse.down();
  await page.mouse.move(before!.x + 170, before!.y + 110, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("untangle.board.v1")!),
  );
  expect(
    saved.nodes.find((n: { id: string }) => n.id === "a").position.x,
  ).not.toBe(100);
  await page.reload();
  await expect(page.getByText("inspired by")).toBeVisible();
  await page.locator('[data-id="b"]').click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("reject unsafe imported URLs and preserve existing board", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          version: 1,
          nodes: [
            {
              id: "1",
              position: { x: 0, y: 0 },
              data: {
                title: "bad",
                url: "javascript:alert(1)",
                note: "",
                emoji: "",
                tags: [],
                kind: "bookmark",
              },
            },
          ],
          edges: [],
        }),
      ),
    });
  await expect(page.getByRole("alert")).toContainText("Invalid card content");
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
});

test("mobile side note and reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Side note", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("A small thought");
  await page.getByLabel("Your note").fill("Connect this later");
  await page.getByRole("button", { name: "Save idea" }).click();
  await expect(
    page.getByRole("heading", { name: "A small thought" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
