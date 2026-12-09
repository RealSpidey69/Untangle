import { readFileSync } from "node:fs";
const previewPng = readFileSync("tests/fixtures/preview.png");
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
const empty = { version: 1, nodes: [], edges: [] };
function backend() {
  const state = {
    board: structuredClone(empty) as any,
    revision: 0,
    role: "owner",
    revoked: false,
    aiEnabled: false,
    comments: [] as any[],
    failNext: false,
    failUploadNext: false,
    failPreviewReadNext: false,
    failRefreshAfterComplete: false,
    assets: [] as any[],
    objects: new Map<string, Buffer>(),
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
      let body: any = null;
      try {
        body = req.postDataJSON();
      } catch {
        /* Storage uploads are binary. */
      }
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
      if (path.endsWith("/preview_assets")) {
        if (state.failPreviewReadNext) {
          state.failPreviewReadNext = false;
          return reply({ message: "Inventory request rejected" }, 400);
        }
        return reply(state.assets);
      }
      if (path.endsWith("/reserve_preview")) {
        if (!state.board.nodes.some((n: any) => n.id === body.p_item))
          return reply({ message: "Save this card to cloud first" }, 400);
        if (
          state.assets.length >= 25 ||
          state.assets.some((a) => a.item_id === body.p_item)
        )
          return reply({ message: "Preview quota or duplicate" }, 400);
        const id = crypto.randomUUID();
        const asset = {
          id,
          workspace_id: "workspace-one",
          item_id: body.p_item,
          path: `${user.id}/${id}`,
          state: "pending",
        };
        state.assets.push(asset);
        return reply(asset);
      }
      if (path.endsWith("/complete_preview")) {
        state.assets.find((a) => a.id === body.p_asset).state = "ready";
        if (state.failRefreshAfterComplete) state.failPreviewReadNext = true;
        return reply(null);
      }
      if (path.endsWith("/release_preview")) {
        state.assets = state.assets.filter((a) => a.id !== body.p_asset);
        return reply(null);
      }
      if (path.includes("/storage/v1/object/sign/") && req.method() === "POST")
        return reply({
          signedURL:
            "/object/sign/untangle-previews/" +
            path.split("/untangle-previews/")[1] +
            "?token=test",
        });
      if (path.includes("/storage/v1/object/") && req.method() === "GET") {
        const key = path.split("/untangle-previews/")[1];
        const bytes = state.objects.get(key);
        return bytes
          ? route.fulfill({
              status: 200,
              contentType: "image/png",
              body: bytes,
              headers: { "access-control-allow-origin": "*" },
            })
          : reply({ message: "Not found" }, 404);
      }
      if (
        path.endsWith("/storage/v1/object/untangle-previews") &&
        req.method() === "DELETE"
      ) {
        for (const key of body.prefixes) state.objects.delete(key);
        return reply(body.prefixes.map((name: string) => ({ name })));
      }
      if (
        path.includes("/storage/v1/object/untangle-previews/") &&
        req.method() === "POST"
      ) {
        if (state.failUploadNext) {
          state.failUploadNext = false;
          return reply({ message: "Upload unavailable" }, 503);
        }
        state.objects.set(path.split("/untangle-previews/")[1], previewPng);
        return reply({ Key: path, Id: crypto.randomUUID() });
      }
      if (path.endsWith("/ensure_workspace")) return reply("workspace-one");
      if (path.endsWith("/list_workspaces"))
        return reply([
          { id: "workspace-one", name: "Shared research", role: state.role },
          { id: "workspace-two", name: "Second workspace", role: "viewer" },
        ]);
      if (path.endsWith("/accept_workspace_invite"))
        return reply("workspace-two");
      if (path.endsWith("/list_workspace_people"))
        return reply({ members: [], invites: [] });
      if (path.endsWith("/workspace_health"))
        return reply({
          aiRequestsToday: 0,
          aiDailyLimit: 10,
          pendingMetadata: 0,
          failedMetadata: 0,
        });
      if (path.endsWith("/workspace_comments")) return reply(state.comments);
      if (path.endsWith("/workspace_events")) return reply([]);
      if (path.endsWith("/add_workspace_comment")) {
        state.comments.push({
          id: crypto.randomUUID(),
          author_id: user.id,
          item_id: body.p_item,
          body: body.p_body,
          created_at: new Date().toISOString(),
        });
        return reply(state.comments.at(-1).id);
      }
      if (path.endsWith("/set_workspace_ai")) {
        state.aiEnabled = body.p_enabled;
        return reply(null);
      }
      if (path.endsWith("/create_workspace_invite"))
        return reply({ token: "50000000-0000-0000-0000-000000000005" });
      if (path.endsWith("/discovery"))
        return reply({
          count: state.board.nodes.length,
          remaining: 9,
          suggestions: {
            tags: [{ itemId: state.board.nodes[0].id, tag: "discovered" }],
            connections: [],
          },
          matches: [],
        });
      if (path.endsWith("/read_board")) {
        if (state.revoked)
          return reply({ code: "42501", message: "Workspace not found" }, 403);
        return reply({
          role: body.p_workspace === "workspace-two" ? "viewer" : state.role,
          name:
            body.p_workspace === "workspace-two"
              ? "Second workspace"
              : "Shared research",
          aiEnabled: state.aiEnabled,
          workspaceId: body.p_workspace,
          revision: state.revision,
          board: state.board,
          metadata: state.metadata,
        });
      }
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

test("private preview upload, portable ZIP restore, failed upload retry and cleanup", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "An illustrated idea");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.getByRole("heading", { name: "An illustrated idea" }).dblclick();
  await page
    .locator('input[accept="image/png,image/jpeg,image/webp"]')
    .setInputFiles({
      name: "preview.png",
      mimeType: "image/png",
      buffer: previewPng,
    });
  await expect(
    page.getByRole("button", {
      name: "Preview attached — manage in Capture & import",
    }),
  ).toBeVisible();
  await page.getByLabel("Close editor").click();
  await expect(page.getByAltText("Attached preview")).toBeVisible();
  await page
    .getByRole("button", { name: "Capture & import", exact: true })
    .click();
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export portable ZIP" }).click();
  const archive = await wait;
  api.state.failUploadNext = true;
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .locator('input[accept="application/zip,.zip"]')
    .setInputFiles((await archive.path())!);
  await expect(
    page.getByRole("button", { name: "Retry 1 image uploads" }),
  ).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Retry 1 image uploads" }).click();
  await expect(
    page.getByText("Portable backup restored, including all previews."),
  ).toBeVisible();
  expect(api.state.assets).toHaveLength(2);
  const orphan = page
    .locator(".preview-row")
    .filter({ hasText: "Unattached preview" });
  page.once("dialog", (dialog) => dialog.accept());
  await orphan.getByRole("button", { name: "Remove preview" }).click();
  await expect(
    page.getByText("Preview removed.", { exact: true }),
  ).toBeVisible();
  expect(api.state.assets).toHaveLength(1);
  expect(api.state.objects.size).toBe(1);
});

test("invalid or oversized preview files do not reserve storage", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "No invalid files");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.getByRole("heading", { name: "No invalid files" }).dblclick();
  const input = page.locator('input[accept="image/png,image/jpeg,image/webp"]');
  await input.setInputFiles({
    name: "fake.png",
    mimeType: "image/png",
    buffer: Buffer.from("not an image"),
  });
  await expect(page.getByRole("alert")).toContainText("not a readable image");
  expect(api.state.assets).toHaveLength(0);
  await input.setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(2097153),
  });
  await expect(page.getByRole("alert")).toContainText("up to 2 MiB");
  expect(api.state.assets).toHaveLength(0);
  expect(api.state.objects.size).toBe(0);
});

test("a preview inventory refresh failure never deletes a completed upload", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "Keep the uploaded image");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page
    .getByRole("heading", { name: "Keep the uploaded image" })
    .dblclick();
  api.state.failRefreshAfterComplete = true;
  await page
    .locator('input[accept="image/png,image/jpeg,image/webp"]')
    .setInputFiles({
      name: "preview.png",
      mimeType: "image/png",
      buffer: previewPng,
    });
  await expect(
    page.getByRole("button", {
      name: "Preview attached — manage in Capture & import",
    }),
  ).toBeVisible();
  await page.getByLabel("Close editor").click();
  await page
    .getByRole("button", { name: "Capture & import", exact: true })
    .click();
  await expect(page.getByText(/Preview storage is unavailable/)).toBeVisible();
  expect(api.state.objects.size).toBe(1);
  expect(api.state.assets[0].state).toBe("ready");
});

test("owner invites, comments and reviews AI tags before applying", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "Collective ideas");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Share & discover" }).click();
  const panel = page.getByRole("dialog", { name: "Share and discover" });
  await panel.getByLabel("Email", { exact: true }).fill("friend@example.com");
  await panel.getByRole("button", { name: "Create invitation" }).click();
  await expect(panel.getByLabel(/Invitation code/)).toHaveValue(
    "50000000-0000-0000-0000-000000000005",
  );
  await panel
    .getByLabel("Comment", { exact: true })
    .fill("Let's follow this trail.");
  await panel.getByRole("button", { name: "Add comment", exact: true }).click();
  await expect(
    panel.getByText("Let's follow this trail.", { exact: true }),
  ).toBeVisible();
  await panel.getByLabel("Allow AI for this workspace").check();
  await panel
    .getByRole("button", { name: "Suggest tags and connections" })
    .click();
  await expect(panel.getByRole("button", { name: "Apply tag" })).toBeVisible();
  expect(api.state.board.nodes[0].data.tags).not.toContain("discovered");
  await panel.getByRole("button", { name: "Apply tag" }).click();
  await expect
    .poll(() => api.state.board.nodes[0].data.tags)
    .toContain("discovered");
  await panel.getByLabel("Close sharing").click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .poll(() => api.state.board.nodes[0].data.tags)
    .not.toContain("discovered");
});
test("viewer controls prevent changes, switching remounts the workspace, and revocation hides it", async ({
  page,
  context,
}) => {
  const api = backend();
  await api.attach(context);
  await login(page);
  await note(page, "Shared thought");
  await expect(page.getByText("Saved to cloud", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Second workspace · viewer" }).click();
  await expect(page.locator(".workspace-name")).toContainText(
    "Second workspace",
  );
  await expect(
    page.getByRole("button", { name: "Side note", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Import backup", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit Shared thought", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Archive", exact: true }),
  ).toBeDisabled();
  const revision = api.state.revision;
  await page.keyboard.press("Control+z");
  expect(api.state.revision).toBe(revision);
  api.state.revoked = true;
  await expect(
    page.getByText("Workspace access was removed. Open another workspace."),
  ).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Shared thought" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Account", exact: true }),
  ).toBeVisible();
});
