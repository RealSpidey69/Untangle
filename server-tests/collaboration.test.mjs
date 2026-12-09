import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const owner = "50000000-0000-0000-0000-000000000001",
  editor = "50000000-0000-0000-0000-000000000002",
  viewer = "50000000-0000-0000-0000-000000000003",
  stranger = "50000000-0000-0000-0000-000000000004";
let workspace, comment;
const board = {
  version: 2,
  nodes: [
    {
      id: "card",
      position: { x: 0, y: 0 },
      data: {
        kind: "note",
        title: "Research",
        note: "Shared notes",
        url: "",
        emoji: "",
        tags: [],
      },
    },
  ],
  edges: [],
  trails: [{ id: "trail", name: "Shared trail", itemIds: ["card"] }],
  views: [],
};
async function as(id) {
  await db.exec(
    `reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false)`,
  );
}
async function rpc(name, args = []) {
  return (
    await db.query(
      `select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) as result`,
      args,
    )
  ).rows[0].result;
}
before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to authenticated,anon,service_role;grant execute on function auth.uid() to authenticated,anon,service_role;
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb,unique(bucket_id,name));alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,delete,update on storage.objects to authenticated;`);
  for (const [id, email] of [
    [owner, "owner@test.com"],
    [editor, "editor@test.com"],
    [viewer, "viewer@test.com"],
    [stranger, "other@test.com"],
  ])
    await db.query("insert into auth.users values($1,$2,now())", [id, email]);
  for (const file of (await readdir("supabase/migrations")).sort())
    await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
  await as(owner);
  workspace = await rpc("ensure_workspace");
  await rpc("save_board", [
    workspace,
    0,
    crypto.randomUUID(),
    JSON.stringify(board),
  ]);
});
after(() => db.close());
test("email-bound single-use invites, roles, shared trails and read policies", async () => {
  await as(owner);
  const invite = await rpc("create_workspace_invite", [
    workspace,
    "EDITOR@test.com",
    "editor",
  ]);
  await as(stranger);
  await assert.rejects(
    rpc("accept_workspace_invite", [invite.token]),
    /another verified email/,
  );
  await assert.rejects(rpc("read_board", [workspace]), /not found/);
  assert.equal((await db.query("select * from public.items")).rows.length, 0);
  await as(editor);
  assert.equal(await rpc("accept_workspace_invite", [invite.token]), workspace);
  await assert.rejects(
    rpc("accept_workspace_invite", [invite.token]),
    /invalid/,
  );
  const snapshot = await rpc("read_board", [workspace]);
  assert.equal(snapshot.role, "editor");
  assert.equal(snapshot.board.trails[0].name, "Shared trail");
  assert.equal((await rpc("list_workspaces")).length, 1);
  assert.equal(
    await rpc("save_board", [
      workspace,
      1,
      crypto.randomUUID(),
      JSON.stringify(board),
    ]),
    2,
  );
  await assert.rejects(
    rpc("save_board", [
      workspace,
      1,
      crypto.randomUUID(),
      JSON.stringify(board),
    ]),
    /Revision conflict/,
  );
  await assert.rejects(
    rpc("create_workspace_invite", [workspace, "other@test.com", "viewer"]),
    /Owner/,
  );
  await assert.rejects(
    rpc("reserve_preview", [workspace, "card"]),
    /not found/,
  );
  await as(owner);
  const vi = await rpc("create_workspace_invite", [
    workspace,
    "viewer@test.com",
    "viewer",
  ]);
  await as(viewer);
  await rpc("accept_workspace_invite", [vi.token]);
  assert.equal((await rpc("read_board", [workspace])).role, "viewer");
  await assert.rejects(
    rpc("save_board", [
      workspace,
      2,
      crypto.randomUUID(),
      JSON.stringify(board),
    ]),
    /Editor/,
  );
  await assert.rejects(
    rpc("save_board_v1_internal", [
      workspace,
      2,
      crypto.randomUUID(),
      JSON.stringify(board),
    ]),
    /permission denied/,
  );
});
test("comments enforce authorship, activity reads are scoped and revocation is immediate", async () => {
  await as(editor);
  comment = await rpc("add_workspace_comment", [
    workspace,
    "card",
    "A useful connection",
  ]);
  await rpc("edit_workspace_comment", [workspace, comment, "Edited"]);
  await as(viewer);
  assert.equal(
    (await db.query("select * from public.workspace_comments")).rows[0].body,
    "Edited",
  );
  await assert.rejects(
    rpc("add_workspace_comment", [workspace, null, "No"]),
    /Editor/,
  );
  await as(stranger);
  assert.equal(
    (await db.query("select * from public.workspace_comments")).rows.length,
    0,
  );
  assert.equal(
    (await db.query("select * from public.workspace_events")).rows.length,
    0,
  );
  await as(owner);
  await assert.rejects(
    rpc("edit_workspace_comment", [workspace, comment, "Change someone else"]),
    /denied/,
  );
  await rpc("edit_workspace_comment", [workspace, comment, null]);
  await rpc("manage_member", [workspace, viewer, null]);
  await as(viewer);
  await assert.rejects(rpc("read_board", [workspace]), /not found/);
  assert.equal((await rpc("list_workspaces")).length, 0);
});
test("AI defaults off, owner opt-in, budget enforcement and private counters", async () => {
  await as(editor);
  await assert.rejects(rpc("reserve_ai_usage", [workspace]), /disabled/);
  await assert.rejects(rpc("set_workspace_ai", [workspace, true]), /Owner/);
  await as(owner);
  await rpc("set_workspace_ai", [workspace, true]);
  assert.equal(await rpc("reserve_ai_usage", [workspace]), 9);
  assert.equal(await rpc("reserve_ai_usage", [workspace]), 8);
  assert.equal(await rpc("reserve_ai_usage", [workspace]), 7);
  await assert.rejects(rpc("reserve_ai_usage", [workspace]), /Usage limit/);
  const health = await rpc("workspace_health", [workspace]);
  assert.equal(health.aiRequestsToday, 3);
  await assert.rejects(
    db.query("select * from public.usage_counters"),
    /permission denied/,
  );
  await assert.rejects(
    rpc("take_usage", ["x", "ai", 1000, 1]),
    /permission denied/,
  );
  await as(stranger);
  await assert.rejects(rpc("reserve_ai_usage", [workspace]), /not found/);
});

test("shared previews remain readable to members but writes stay owner-only", async () => {
  await as(owner);
  const asset = await rpc("reserve_preview", [workspace, "card"]);
  await db.query(
    "insert into storage.objects(bucket_id,name,metadata) values('untangle-previews',$1,'{\"size\":100}')",
    [asset.path],
  );
  await rpc("complete_preview", [asset.id]);
  await as(editor);
  assert.equal(
    (await db.query("select * from public.preview_assets")).rows.length,
    1,
  );
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    1,
  );
  assert.equal(
    (await db.query("delete from storage.objects returning id")).rows.length,
    0,
  );
  await assert.rejects(rpc("release_preview", [asset.id]), /not found/);
  await as(stranger);
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    0,
  );
  await as(owner);
  await db.query("delete from storage.objects where name=$1", [asset.path]);
  await rpc("release_preview", [asset.id]);
});
test("downgrades block writes, expired invites cannot be accepted and daily quota is bounded", async () => {
  await as(owner);
  await rpc("manage_member", [workspace, editor, "viewer"]);
  await as(editor);
  assert.equal((await rpc("read_board", [workspace])).role, "viewer");
  await assert.rejects(
    rpc("save_board", [
      workspace,
      2,
      crypto.randomUUID(),
      JSON.stringify(board),
    ]),
    /Editor/,
  );
  await as(owner);
  const invite = await rpc("create_workspace_invite", [
    workspace,
    "other@test.com",
    "editor",
  ]);
  await db.exec("reset role");
  await db.query(
    "update public.workspace_invites set expires_at=now()-interval '1 day' where token=$1",
    [invite.token],
  );
  await as(stranger);
  await assert.rejects(
    rpc("accept_workspace_invite", [invite.token]),
    /expired/,
  );
  // Advance the burst window between calls while preserving the daily counters.
  for (let remaining = 6; remaining >= 0; remaining--) {
    await db.exec(
      "reset role;delete from public.usage_counters where action='ai_burst'",
    );
    await as(owner);
    assert.equal(await rpc("reserve_ai_usage", [workspace]), remaining);
  }
  await db.exec(
    "reset role;delete from public.usage_counters where action='ai_burst'",
  );
  await as(owner);
  await assert.rejects(rpc("reserve_ai_usage", [workspace]), /Usage limit/);
  assert.equal(
    (await rpc("workspace_health", [workspace])).aiRequestsToday,
    10,
  );
});
