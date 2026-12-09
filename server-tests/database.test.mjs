import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = "00000000-0000-0000-0000-000000000001";
const bob = "00000000-0000-0000-0000-000000000002";
const card = (id, url = "https://example.com") => ({
  id,
  type: "card",
  position: { x: 0, y: 0 },
  data: {
    kind: "bookmark",
    title: "My own title",
    url,
    note: "My own note",
    emoji: "🔗",
    tags: ["Important"],
  },
});
const board = (...nodes) => ({ version: 1, nodes, edges: [] });
async function as(user, sql, params = []) {
  await db.exec(
    `reset role; set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`,
  );
  return db.query(sql, params);
}
async function admin(sql, params = []) {
  await db.exec("reset role");
  return db.query(sql, params);
}
async function save(user, id, revision, b, mutation = crypto.randomUUID()) {
  return as(user, "select public.save_board($1,$2,$3,$4) as revision", [
    id,
    revision,
    mutation,
    JSON.stringify(b),
  ]);
}
let a, b;
before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;
  create schema auth;create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth,public to authenticated,anon,service_role;
  grant execute on function auth.uid() to authenticated,anon,service_role;
  insert into auth.users values('${alice}'),('${bob}');`);
  await db.exec(
    await readFile("supabase/migrations/202612080001_cloud.sql", "utf8"),
  );
  await db.exec(
    await readFile("supabase/migrations/202612080002_research.sql", "utf8"),
  );
  a = (await as(alice, "select public.ensure_workspace() as id")).rows[0].id;
  b = (await as(bob, "select public.ensure_workspace() as id")).rows[0].id;
});
after(() => db.close());
test("private workspaces enforce RPC ownership, RLS and write-only-through-RPC", async () => {
  assert.notEqual(a, b);
  assert.equal(
    (await as(alice, "select * from public.workspaces")).rows.length,
    1,
  );
  assert.equal(
    (await as(bob, "select * from public.items where workspace_id=$1", [a]))
      .rows.length,
    0,
  );
  await assert.rejects(
    as(bob, "select public.read_board($1)", [a]),
    /Workspace not found/,
  );
  await assert.rejects(save(bob, a, 0, board()), /Workspace not found/);
  await assert.rejects(
    as(alice, "update public.workspaces set revision=99"),
    /permission denied/,
  );
  await assert.rejects(
    as(alice, "select public.claim_metadata_job()"),
    /permission denied/,
  );
});
test("atomic saves, cross-device conflict, idempotent retry and backups", async () => {
  const mutation = crypto.randomUUID();
  const side = card("side", "");
  side.data.kind = "note";
  const data = board(card("one"), side);
  data.edges = [
    { id: "one-side", source: "one", target: "side", label: "related" },
  ];
  assert.equal((await save(alice, a, 0, data, mutation)).rows[0].revision, 1);
  assert.equal((await save(alice, a, 0, data, mutation)).rows[0].revision, 1);
  await assert.rejects(
    save(alice, a, 0, board(card("two"))),
    /Revision conflict/,
  );
  await assert.rejects(
    save(alice, a, 1, board(card("two")), mutation),
    /Mutation ID reused/,
  );
  const read = (await as(alice, "select public.read_board($1) as result", [a]))
    .rows[0].result;
  assert.equal(read.board.nodes[0].data.title, "My own title");
  assert.equal(read.metadata.one.status, "pending");
  assert.equal(read.board.edges[0].target, "side");
  assert.equal(
    (await as(bob, "select * from public.items where workspace_id=$1", [a]))
      .rows.length,
    0,
  );
  assert.equal(
    (
      await as(
        bob,
        "select * from public.metadata_jobs where workspace_id=$1",
        [a],
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (await as(alice, "select * from public.board_backups")).rows.length,
    1,
  );
  assert.equal(
    (await as(bob, "select * from public.board_backups")).rows.length,
    0,
  );
});
test("malformed graphs, invalid URLs and cross-workspace edges roll back", async () => {
  const invalid = board(card("bad"));
  invalid.edges = [{ id: "e", source: "bad", target: "one" }];
  await assert.rejects(save(bob, b, 0, invalid), /Invalid connection/);
  await assert.rejects(
    save(bob, b, 0, board(card("bad", "javascript:alert(1)"))),
    /Invalid card/,
  );
  await assert.rejects(
    save(bob, b, 0, board(card("dup"), card("dup"))),
    /Duplicate IDs/,
  );
  assert.equal(
    (await as(bob, "select public.read_board($1) as result", [b])).rows[0]
      .result.revision,
    0,
  );
});
test("leased metadata completion cannot overwrite edits or complete a stale URL job", async () => {
  await admin("set role service_role");
  const job = (await db.query("select * from public.claim_metadata_job()"))
    .rows[0];
  assert.equal(job.item_id, "one");
  assert.equal(
    (await db.query("select * from public.claim_metadata_job()")).rows.length,
    0,
  );
  const data = board(card("one", "https://example.org"));
  await save(alice, a, 1, data);
  await admin("set role service_role");
  const stale = (
    await db.query(
      "select public.finish_metadata_job($1,$2,$3,$4,null) as accepted",
      [a, "one", job.lease_id, JSON.stringify({ title: "Wrong title" })],
    )
  ).rows[0];
  assert.equal(stale.accepted, false);
  const next = (await db.query("select * from public.claim_metadata_job()"))
    .rows[0];
  await db.query("select public.finish_metadata_job($1,$2,$3,$4,null)", [
    a,
    "one",
    next.lease_id,
    JSON.stringify({
      title: "Fetched title",
      description: "Fetched description",
    }),
  ]);
  const read = (await as(alice, "select public.read_board($1) as result", [a]))
    .rows[0].result;
  assert.equal(read.board.nodes[0].data.title, "My own title");
  assert.equal(read.board.nodes[0].data.note, "My own note");
  assert.equal(read.metadata.one.title, "Fetched title");
  assert.equal(read.metadata.one.status, "ready");
});
test("metadata retries survive crashes and stop after three attempts", async () => {
  await save(bob, b, 0, board(card("retry")));
  for (let attempt = 1; attempt <= 3; attempt++) {
    await admin(
      "update public.metadata_jobs set available_at=now()-interval '1 second' where workspace_id=$1",
      [b],
    );
    await admin("set role service_role");
    const job = (await db.query("select * from public.claim_metadata_job()"))
      .rows[0];
    assert.equal(job.attempts, attempt);
    await db.query("select public.finish_metadata_job($1,$2,$3,null,$4)", [
      b,
      "retry",
      job.lease_id,
      "Unavailable",
    ]);
  }
  const jobs = await as(bob, "select * from public.metadata_jobs");
  assert.equal(jobs.rows[0].state, "failed");
});
test("expired leases are reclaimed and only the last 20 saves are retained", async () => {
  await save(bob, b, 1, board(card("crashed")));
  await admin("set role service_role");
  const first = (await db.query("select * from public.claim_metadata_job()"))
    .rows[0];
  await admin(
    "update public.metadata_jobs set leased_until=now()-interval '1 second' where workspace_id=$1",
    [b],
  );
  await admin("set role service_role");
  const reclaimed = (
    await db.query("select * from public.claim_metadata_job()")
  ).rows[0];
  assert.notEqual(first.lease_id, reclaimed.lease_id);
  assert.equal(reclaimed.attempts, 2);
  assert.equal(
    (
      await db.query(
        "select public.finish_metadata_job($1,$2,$3,$4,null) as accepted",
        [b, "crashed", first.lease_id, "{}"],
      )
    ).rows[0].accepted,
    false,
  );
  for (let revision = 2; revision < 23; revision++)
    await save(bob, b, revision, board(card("crashed")));
  assert.equal(
    (await as(bob, "select * from public.board_backups")).rows.length,
    20,
  );
});
test("deletion cascades to graph, metadata and backups", async () => {
  await admin("delete from auth.users where id=$1", [alice]);
  for (const table of [
    "workspaces",
    "items",
    "connections",
    "metadata_jobs",
    "board_backups",
  ]) {
    const column = table === "workspaces" ? "id" : "workspace_id";
    assert.equal(
      (await admin(`select * from public.${table} where ${column}=$1`, [a]))
        .rows.length,
      0,
    );
  }
});
