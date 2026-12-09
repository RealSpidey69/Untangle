import { test, expect } from "@playwright/test";
import {
  parseBookmarkHtml,
  mergeBookmarks,
  decodeCapture,
} from "../src/capture/bookmarks";
import { readPortable, writePortable } from "../src/capture/portable";
import { emptyBoard, exampleBoard, parseBoard, boardText } from "../src/model";
import { destination } from "../extension/capture.js";
import { zipSync, strToU8 } from "fflate";
const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Research</H3><DL><p><DT><A HREF="https://example.com/?utm_source=browser">Useful &amp; clear</A><DD>A personal note<DT><A HREF="https://example.com/">Duplicate</A><DT><H3>Deeper</H3><DL><DT><A HREF="https://other.example/article">Nested link</A></DL></DL><DT><A HREF="javascript:alert(1)">Unsafe</A></DL>`;
test("bookmark parsing keeps folder trails and notes, flags duplicates and blocks executable links", () => {
  const parsed = parseBookmarkHtml(html, emptyBoard);
  expect(parsed.links).toHaveLength(3);
  expect(parsed.skipped).toBe(1);
  expect(parsed.links[0].title).toBe("Useful & clear");
  expect(parsed.links[0].note).toBe("A personal note");
  expect(parsed.links[1].duplicate).toBe(true);
  expect(parsed.links[2].folders).toEqual(["Research", "Deeper"]);
  const merged = mergeBookmarks(
    emptyBoard,
    parsed.links.filter((l) => !l.duplicate),
  );
  expect(merged.nodes).toHaveLength(2);
  expect(merged.trails?.map((t) => t.name)).toEqual([
    "Research",
    "Research / Deeper",
  ]);
  expect(parseBoard(boardText(merged)).nodes).toHaveLength(2);
});
test("extension handoff is versioned, encoded, and restricted to web URLs", () => {
  const url = destination("https://app.example/untangle", {
    url: "https://example.com/a?x=1&y=2",
    title: "A thought 🌱",
    note: "Keep this",
    tags: "Important, Reading",
  });
  const captured = decodeCapture(new URL(url).hash);
  expect(captured?.title).toBe("A thought 🌱");
  expect(captured?.tags).toEqual(["Important", "Reading"]);
  expect(() =>
    destination("http://untrusted.example", {
      url: "https://example.com",
      title: "x",
    }),
  ).toThrow("HTTPS");
  expect(() =>
    destination("https://app.example", {
      url: "file:///etc/passwd",
      title: "x",
    }),
  ).toThrow();
  expect(() => decodeCapture("#capture=not-json")).toThrow();
});
test("v1 and v2 graph exports survive portable ZIP round trips, preserving image bytes", () => {
  const v1 = parseBoard(JSON.stringify({ ...exampleBoard, version: 1 }));
  const board = {
    ...v1,
    trails: [{ id: "trail", name: "Keep me", itemIds: ["a"] }],
    viewport: { x: 30, y: 20, zoom: 0.8 },
  };
  const image = {
    itemId: "a",
    mime: "image/png",
    bytes: new Uint8Array([1, 2, 3, 4]),
  };
  const restored = readPortable(writePortable(board, [image]));
  expect(boardText(restored.board)).toBe(boardText(board));
  expect(restored.images).toEqual([image]);
  expect(() =>
    readPortable(
      zipSync({
        "manifest.json": strToU8(
          JSON.stringify({
            format: "untangle-portable",
            version: 99,
            images: [],
          }),
        ),
        "board.json": strToU8(boardText(board)),
      }),
    ),
  ).toThrow("Unsupported");
  expect(() =>
    readPortable(writePortable(board, [{ ...image, itemId: "missing" }])),
  ).toThrow("Invalid archive image");
});
test("HTML review merges selected links and portable graph export restores them", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Capture & import", exact: true })
    .click();
  await page
    .locator('input[accept="text/html,.html,.htm"]')
    .setInputFiles({
      name: "bookmarks.html",
      mimeType: "text/html",
      buffer: Buffer.from(html),
    });
  await expect(
    page.getByRole("heading", { name: "Review 3 bookmarks" }),
  ).toBeVisible();
  await expect(page.getByText(/1 duplicates/)).toBeVisible();
  await page
    .getByRole("button", { name: "Merge 2 selected bookmarks" })
    .click();
  await expect(
    page.getByText("Merged 2 bookmarks. Existing cards were kept."),
  ).toBeVisible();
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export portable ZIP" }).click();
  const download = await wait;
  const path = await download.path();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator('input[accept="application/zip,.zip"]')
    .setInputFiles(path!);
  await expect(
    page.getByText("Graph restored from the portable backup."),
  ).toBeVisible();
  await page.getByLabel("Close capture and import").click();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Useful & clear" }),
  ).toBeVisible();
  await page
    .getByLabel("Filter by trail")
    .selectOption({ label: "Research / Deeper" });
  await expect(
    page.getByRole("heading", { name: "Nested link" }),
  ).toBeVisible();
});
test("extension capture opens a review and saves only after user action", async ({
  page,
}) => {
  const url = destination("http://127.0.0.1:3000", {
    url: "https://example.com/research",
    title: "Captured from a tab",
    note: "My note",
    tags: "Important",
  });
  await page.goto(url);
  await expect(
    page.getByRole("heading", { name: "Review captured link" }),
  ).toBeVisible();
  expect(await page.locator(".react-flow__node").count()).toBe(0);
  await page.getByRole("button", { name: "Save captured link" }).click();
  await page.getByLabel("Close capture and import").click();
  await expect(
    page.getByRole("heading", { name: "Captured from a tab" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Captured from a tab" }),
  ).toBeVisible();
});
