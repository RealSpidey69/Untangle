import { test, expect, type BrowserContext, type Page } from "@playwright/test";
const empty = { version: 1, nodes: [], edges: [] };
function backend() {
  const state = {
    board: structuredClone(empty) as any,
    revision: 0,
    failNext: false,
    commits: new Map<string, number>(),
    backups: [] as any[],
    metadata: {} as Record<string, unknown>,
  };
  const user = {
    id: "00000000-0000-0000-0000-000000000001",
    email: "researcher@example.com",
    aud: "authenticated",
    role: "authenticated",
    created_at: new Date().toISOString(),
    app_metadata: { provider: "email" },
    user_metadata: {},
  };
  const token = [
    { alg: "HS256", typ: "JWT" },
    {
      sub: user.id,
      aud: "authenticated",
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    "signature",
  ]
    .map((v, i) =>
      i < 2 ? Buffer.from(JSON.stringify(v)).toString("base64url") : v,
    )
    .join(".");
  async function attach(context: BrowserContext) {
    await context.route("http://supabase.test/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const body = req.postDataJSON();
      const reply = (json: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(json),
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
          },
        });
      if (req.method() === "OPTIONS") return reply({});
      if (path.endsWith("/token"))
        return reply({
          access_token: token,
          refresh_token: "test-refresh-token",
          token_type: "bearer",
          expires_in: 3600,
          user,
        });
      if (path.endsWith("/logout")) return reply({});
      if (path.endsWith("/ensure_workspace")) return reply("workspace-one");
      if (path.endsWith("/read_board"))
        return reply({
          workspaceId: "workspace-one",
          revision: state.revision,
          board: state.board,
          metadata: state.metadata,
        });
      if (path.endsWith("/save_board")) {
        if (state.failNext) {
          state.failNext = false;
          return reply({ message: "Temporary failure" }, 503);
        }
        if (state.commits.has(body.p_mutation))
          return reply(state.commits.get(body.p_mutation));
        if (body.p_revision !== state.revision)
          return reply({ code: "40001", message: "Revision conflict" }, 409);
        state.board = body.p_board;
        state.revision++;
        state.commits.set(body.p_mutation, state.revision);
        state.backups.unshift({
          revision: state.revision,
          created_at: new Date().toISOString(),
          board: structuredClone(state.board),
        });
        return reply(state.revision);
      }
      if (path.endsWith("/board_backups")) {
        const revision = new URL(req.url()).searchParams.get("revision");
        return reply(
          revision
            ? state.backups.find(
                (row) => row.revision === Number(revision.replace("eq.", "")),
              )
            : state.backups,
        );
      }
      if (path.endsWith("/delete-account")) return reply({ deleted: true });
      return reply({ message: "Unexpected request " + path }, 400);
    });
  }
  return { state, attach };
}
async function login(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Cloud sync", exact: true }).click();
  await page
    .getByLabel("Email", { exact: true })
    .fill("researcher@example.com");
  await page
    .getByLabel("Password", { exact: true })
    .fill("a-very-long-test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Close account").click();
  await expect(
    page.getByRole("button", { name: "Account", exact: true }),
  ).toBeVisible();
}
async function note(page: Page, title: string) {
  await page.getByRole("button", { name: "Side note", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Save idea" }).click();
}
test("explicit local migration, cloud persistence, second device and sign-out separation", async ({
  page,
  context,
  browser,
}) => {
  const api = backend();
  await api.attach(context);
  await page.goto("/");
  await note(page, "Local thought");
  await login(page);
  await expect(
    page.getByRole("heading", { name: "Local thought" }),
  ).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Copy local canvas" }).click();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Local thought" }),
  ).toBeVisible();
  const second = await browser.newContext();
  await api.attach(second);
  const other = await second.newPage();
  await login(other);
  await expect(
    other.getByRole("heading", { name: "Local thought" }),
  ).toBeVisible();
  await second.close();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByLabel("Close account").click();
  await expect(
    page.getByRole("heading", { name: "Local thought" }),
  ).toBeVisible();
  await expect(
    page.getByText("Saved on this browser", { exact: true }),
  ).toBeVisible();
});
test("failed save recovers from local draft and revision conflict requires a choice", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  api.state.failNext = true;
  await note(page, "Offline thought");
  await expect(
    page.getByRole("button", { name: "Retry cloud save" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Offline thought" }),
  ).toBeVisible();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  api.state.revision++;
  await note(page, "Conflicting thought");
  await expect(
    page.getByRole("button", { name: "Load cloud version" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Conflicting thought" }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Replace cloud with my edits" })
    .click();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  expect(api.state.board.nodes).toHaveLength(2);
});
test("restore a cloud backup and delete account flow", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "First note");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await note(page, "Second note");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Backups", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator(".backup-row")
    .filter({ hasText: "Version 1" })
    .getByRole("button", { name: "Restore" })
    .click();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Second note" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Account", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept("DELETE"));
  await page
    .getByRole("button", { name: "Delete account and cloud data" })
    .click();
  await expect(
    page.getByText("Your account and cloud data were deleted."),
  ).toBeVisible();
});

test("idle polling shows metadata separately and refreshes another device’s changes", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await page.getByRole("button", { name: "Save your first link" }).click();
  await page.getByLabel("Title", { exact: true }).fill("My personal title");
  await page.getByLabel("Link", { exact: true }).fill("https://example.com");
  await page.getByLabel("Your note").fill("My private research note");
  await page.getByRole("button", { name: "Save idea" }).click();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  const node = api.state.board.nodes[0];
  api.state.metadata[node.id] = {
    status: "ready",
    url: "https://example.com",
    title: "Fetched page title",
    description: "Fetched page summary",
  };
  await expect(
    page.getByText("Fetched page title", { exact: true }),
  ).toBeVisible({ timeout: 8000 });
  await expect(
    page.getByRole("heading", { name: "My personal title" }),
  ).toBeVisible();
  await expect(
    page.getByText("My private research note", { exact: true }),
  ).toBeVisible();
  api.state.board.nodes[0].data.title = "Edited on another device";
  api.state.revision++;
  await expect(
    page.getByRole("heading", { name: "Edited on another device" }),
  ).toBeVisible({ timeout: 8000 });
});

test("research trails and views sync to another device, and unchanged polling preserves undo", async ({
  page,
  context,
  browser,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await page
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await page.getByLabel("New trail name").fill("Cloud research");
  await page.getByRole("button", { name: "Create trail", exact: true }).click();
  await page.getByLabel("Close trails and views").click();
  await note(page, "Shared between my devices");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await page.getByLabel("View name", { exact: true }).fill("Resume research");
  await page.getByRole("button", { name: "Save current view" }).click();
  await page.getByLabel("Close trails and views").click();
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  const nextPoll = page.waitForResponse((r) => r.url().endsWith("/read_board"));
  await nextPoll;
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeEnabled();
  const second = await browser.newContext();
  await api.attach(second);
  const other = await second.newPage();
  await login(other);
  await other
    .getByLabel("Filter by trail")
    .selectOption({ label: "Cloud research" });
  await other.getByRole("button", { name: "Library", exact: true }).click();
  await expect(
    other.getByRole("heading", { name: "Shared between my devices" }),
  ).toBeVisible();
  await other
    .getByRole("button", { name: "Trails & views", exact: true })
    .click();
  await expect(
    other.getByRole("button", { name: "Resume research", exact: true }),
  ).toBeVisible();
  await second.close();
});
