import { test, expect, type Page } from "@playwright/test";
async function newTrail(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await page.getByLabel("New trail name").fill(name);
  await page.getByRole("button", { name: "Create trail", exact: true }).click();
  await page.getByLabel("Close trails and views").click();
}
async function newNote(page: Page, name: string) {
  await page.getByRole("button", { name: "Side note", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save idea" }).click();
}
test("multiple trails, memberships, read later, archive, undo/redo and reload", async ({
  page,
}) => {
  await page.goto("/");
  await newTrail(page, "Design research");
  await newNote(page, "A useful idea");
  await newTrail(page, "Weekend reading");
  await page.getByLabel("Filter by trail").selectOption("");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Edit A useful idea" }).click();
  await page
    .getByRole("checkbox", { name: "Weekend reading", exact: true })
    .check();
  await page.getByRole("checkbox", { name: "Read later", exact: true }).check();
  await page.getByRole("button", { name: "Save idea" }).click();
  await page
    .getByLabel("Filter by trail")
    .selectOption({ label: "Design research" });
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
  await page
    .getByLabel("Filter by trail")
    .selectOption({ label: "Weekend reading" });
  await page.getByLabel("Filter by status").selectOption("readLater");
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await page.getByLabel("Filter by status").selectOption("archived");
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByLabel("Filter by status").selectOption("archived");
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Unarchive", exact: true }).click();
  await page.getByLabel("Filter by status").selectOption("active");
  await expect(
    page.getByRole("heading", { name: "A useful idea" }),
  ).toBeVisible();
});
test("keyboard-only edit and connection management with undo shortcuts", async ({
  page,
}) => {
  await page.goto("/");
  await newNote(page, "First");
  await newNote(page, "Second");
  await page.getByRole("button", { name: "Library", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Edit First", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("First edited");
  await page.getByRole("button", { name: "Save idea" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "First edited" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Connections", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("combobox", { name: "From card", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await page.getByLabel("Relationship", { exact: true }).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("inspired");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Relationships (1)" }),
  ).toBeVisible();
  await page.getByLabel("Close connections").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+z");
  await page.getByRole("button", { name: "Connections", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Relationships (0)" }),
  ).toBeVisible();
  await page.getByLabel("Close connections").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Shift+z");
  await page.getByRole("button", { name: "Connections", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Relationships (1)" }),
  ).toBeVisible();
});
test("saved views restore focus, layout and viewport after reload", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Or explore an example canvas" })
    .click();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page
    .locator(".library li")
    .filter({ hasText: "Follow the interesting bits" })
    .getByRole("button", { name: "Explore connections" })
    .click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByRole("button", { name: "Expand related" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await page.getByLabel("View name", { exact: true }).fill("My research view");
  await page.getByRole("button", { name: "Save current view" }).click();
  await page.getByLabel("Close trails and views").click();
  const before = await page.evaluate(
    () => JSON.parse(localStorage.getItem("untangle.board.v1")!).views[0],
  );
  await page.reload();
  await page
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await page
    .getByRole("button", { name: "My research view", exact: true })
    .click();
  await expect(
    page.getByText("Around: Follow the interesting bits"),
  ).toBeVisible();
  const after = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("untangle.board.v1")!),
  );
  expect(after.viewport).toEqual(before.viewport);
  expect(
    after.nodes
      .map((n: any) => ({ id: n.id, ...n.position }))
      .sort((a: any, b: any) => a.id.localeCompare(b.id)),
  ).toEqual(
    before.positions.sort((a: any, b: any) => a.id.localeCompare(b.id)),
  );
});
test("1000-card board bounds graph/list rendering and retrieves the last item", async ({
  page,
}, testInfo) => {
  const nodes = Array.from({ length: 1000 }, (_, i) => ({
    id: `item-${i}`,
    type: "card",
    position: { x: (i % 20) * 300, y: Math.floor(i / 20) * 300 },
    data: {
      kind: "note",
      title: `Research item ${i}`,
      url: "",
      note: "A research note",
      emoji: "💭",
      tags: ["Research"],
    },
  }));
  await page.addInitScript(
    (board) => localStorage.setItem("untangle.board.v1", JSON.stringify(board)),
    { version: 1, nodes, edges: [] },
  );
  const start = Date.now();
  await page.goto("/");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(page.locator(".library li")).toHaveCount(50);
  const loadMs = Date.now() - start;
  const searchStart = Date.now();
  await page.getByLabel("Search cards").fill("Research item 999");
  await expect(
    page.getByRole("heading", { name: "Research item 999" }),
  ).toBeVisible();
  const searchMs = Date.now() - searchStart;
  await testInfo.attach("large-board-profile", {
    body: JSON.stringify({
      cards: 1000,
      loadToLibraryMs: loadMs,
      searchMs,
      libraryPageSize: 50,
      graphLimit: 250,
    }),
    contentType: "application/json",
  });
  console.log(
    JSON.stringify({
      profile: "1000 cards",
      loadToLibraryMs: loadMs,
      searchMs,
    }),
  );
  expect(await page.locator(".react-flow__node").count()).toBeLessThanOrEqual(
    250,
  );
});
