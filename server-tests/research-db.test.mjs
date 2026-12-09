import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const user = "10000000-0000-0000-0000-000000000001";
const other = "10000000-0000-0000-0000-000000000002";
let workspace;
const old = {
  version: 1,
  nodes: [
    {
      id: "a",
      position: { x: 10, y: 20 },
      data: {
        kind: "bookmark",
        title: "Existing research",
        url: "https://example.com",
        note: "Keep this note",
        emoji: "🔗",
        tags: ["Read later"],
      },
    },
  ],
  edges: [],
};
async function save(board, revision, id = crypto.randomUUID()) {
  return db.query("select public.save_board($1,$2,$3,$4) as revision", [
    workspace,
    revision,
    id,
    JSON.stringify(board),
  ]);
}
async function read() {
  return (await db.query("select public.read_board($1) as result", [workspace]))
    .rows[0].result;
}
before(async () => {
  await db.exec(
    `create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth,public to authenticated,anon,service_role;grant execute on function auth.uid() to authenticated,anon,service_role;insert into auth.users values('${user}'),('${other}');`,
  );
  await db.exec(
    await readFile("supabase/migrations/202612080001_cloud.sql", "utf8"),
  );
  await db.exec(
    `set role authenticated;select set_config('request.jwt.claim.sub','${user}',false)`,
  );
  workspace = (await db.query("select public.ensure_workspace() as id")).rows[0]
    .id;
  await save(old, 0);
  await db.exec("reset role");
  await db.exec(
    await readFile("supabase/migrations/202612080002_research.sql", "utf8"),
  );
  await db.exec("set role authenticated");
});
after(() => db.close());
test("migration upgrades existing content without losing notes, jobs or backups", async () => {
  const result = await read();
  assert.equal(result.board.version, 2);
  assert.equal(result.board.nodes[0].data.note, "Keep this note");
  assert.equal(result.board.nodes[0].data.readLater, true);
  assert.equal(result.metadata.a.status, "pending");
  assert.equal(
    (await db.query("select * from public.board_backups")).rows.length,
    1,
  );
  await assert.rejects(save(old, 1), /Update the app/);
  await assert.rejects(
    db.query("select public.save_board_v1_internal($1,1,$2,$3)", [
      workspace,
      crypto.randomUUID(),
      JSON.stringify(old),
    ]),
    /permission denied/,
  );
});
test("v2 trails, card state, saved views and viewport save atomically and retry idempotently", async () => {
  const board = (await read()).board;
  board.nodes[0].data.archived = true;
  board.trails = [{ id: "trail", name: "Reading", itemIds: ["a"] }];
  board.viewport = { x: 100, y: 200, zoom: 0.7 };
  board.views = [
    {
      id: "view",
      name: "Reading view",
      trailId: "trail",
      tag: "Read later",
      status: "archived",
      focusId: "a",
      depth: 2,
      viewport: board.viewport,
      positions: [{ id: "a", x: 30, y: 40 }],
    },
  ];
  const id = crypto.randomUUID();
  assert.equal((await save(board, 1, id)).rows[0].revision, 2);
  assert.equal((await save(board, 1, id)).rows[0].revision, 2);
  assert.deepEqual((await read()).board, board);
  const backup = (
    await db.query("select board from public.board_backups where revision=2")
  ).rows[0].board;
  assert.deepEqual(backup, board);
  await assert.rejects(save(board, 1), /Revision conflict/);
});
test("invalid membership, layouts and view references are rejected without partial writes", async () => {
  const original = (await read()).board;
  for (const mutate of [
    (b) => b.trails[0].itemIds.push("foreign-item"),
    (b) => (b.views[0].focusId = "foreign-item"),
    (b) => b.views[0].positions.push({ id: "foreign-item", x: 0, y: 0 }),
    (b) => (b.views[0].viewport.zoom = 100),
    (b) => (b.nodes[0].data.archived = "yes"),
  ]) {
    const board = structuredClone(original);
    mutate(board);
    await assert.rejects(save(board, 2));
    assert.deepEqual((await read()).board, original);
  }
  await db.exec(`select set_config('request.jwt.claim.sub','${other}',false)`);
  assert.equal(
    (await db.query("select research from public.workspaces")).rows.length,
    0,
  );
  await assert.rejects(read(), /Workspace not found/);
  await assert.rejects(save(original, 2), /Workspace not found/);
  await db.exec(`select set_config('request.jwt.claim.sub','${user}',false)`);
});
test("restoring an old backup through v2 keeps graph semantics valid", async () => {
  const board = { ...old, version: 2, trails: [], views: [] };
  await save(board, 2);
  const result = await read();
  assert.equal(result.revision, 3);
  assert.deepEqual(result.board.trails, []);
  assert.equal(result.board.nodes[0].data.note, "Keep this note");
  assert.equal(result.board.nodes[0].data.readLater, true);
});
