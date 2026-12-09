import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const user = "20000000-0000-0000-0000-000000000001";
const other = "20000000-0000-0000-0000-000000000002";
let workspace, asset;
async function as(id) {
  await db.exec(
    `reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false)`,
  );
}
before(async () => {
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth,public to authenticated,anon,service_role;grant execute on function auth.uid() to authenticated,anon,service_role;insert into auth.users values('${user}'),('${other}');
  create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,metadata jsonb,unique(bucket_id,name));alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,delete,update on storage.objects to authenticated;`);
  for (const name of [
    "202612080001_cloud.sql",
    "202612080002_research.sql",
    "202612090001_previews.sql",
  ])
    await db.exec(await readFile(`supabase/migrations/${name}`, "utf8"));
  await as(user);
  workspace = (await db.query("select public.ensure_workspace() as id")).rows[0]
    .id;
  const nodes = Array.from({ length: 26 }, (_, i) => ({
    id: String(i),
    position: { x: 0, y: 0 },
    data: {
      kind: "note",
      title: `Card ${i}`,
      url: "",
      note: "",
      emoji: "",
      tags: [],
    },
  }));
  await db.query("select public.save_board($1,0,$2,$3)", [
    workspace,
    crypto.randomUUID(),
    JSON.stringify({ version: 2, nodes, edges: [] }),
  ]);
});
after(() => db.close());
test("reservations require ownership and a saved card; object access is private", async () => {
  await assert.rejects(
    db.query("select public.reserve_preview($1,$2)", [workspace, "missing"]),
    /Save this card/,
  );
  asset = (
    await db.query("select public.reserve_preview($1,$2) as asset", [
      workspace,
      "0",
    ])
  ).rows[0].asset;
  assert.equal(asset.path, `${user}/${asset.id}`);
  await db.query(
    "insert into storage.objects(bucket_id,name,metadata) values('untangle-previews',$1,$2)",
    [asset.path, JSON.stringify({ size: 100 })],
  );
  await db.query("select public.complete_preview($1)", [asset.id]);
  await as(other);
  assert.equal(
    (await db.query("select * from public.preview_assets")).rows.length,
    0,
  );
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    0,
  );
  await assert.rejects(
    db.query("select public.reserve_preview($1,$2)", [workspace, "1"]),
    /Workspace not found/,
  );
  await assert.rejects(
    db.query("select public.release_preview($1)", [asset.id]),
    /Preview not found/,
  );
  await assert.rejects(
    db.query(
      "insert into storage.objects(bucket_id,name,metadata) values('untangle-previews',$1,'{}')",
      [`${other}/arbitrary`],
    ),
    /reservation required/,
  );
  await as(user);
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    1,
  );
});
test("a stored object cannot release its quota, and unreserved uploads are rejected", async () => {
  await assert.rejects(
    db.query("select public.release_preview($1)", [asset.id]),
    /Delete the stored file/,
  );
  await db.query("delete from storage.objects where name=$1", [asset.path]);
  await db.query("select public.release_preview($1)", [asset.id]);
  await assert.rejects(
    db.query(
      "insert into storage.objects(bucket_id,name,metadata) values('untangle-previews',$1,'{}')",
      [asset.path],
    ),
    /reservation required/,
  );
});
test("quota reserves a full slot per image and remains charged when cards are deleted", async () => {
  for (let i = 0; i < 25; i++)
    await db.query("select public.reserve_preview($1,$2)", [
      workspace,
      String(i),
    ]);
  await assert.rejects(
    db.query("select public.reserve_preview($1,$2)", [workspace, "25"]),
    /quota reached/,
  );
  await db.query("select public.save_board($1,1,$2,$3)", [
    workspace,
    crypto.randomUUID(),
    JSON.stringify({ version: 2, nodes: [], edges: [] }),
  ]);
  assert.equal(
    (await db.query("select * from public.preview_assets")).rows.length,
    25,
  );
  const pending = (
    await db.query("select * from public.preview_assets limit 1")
  ).rows[0];
  await db.query("select public.release_preview($1)", [pending.id]);
  assert.equal(
    (await db.query("select * from public.preview_assets")).rows.length,
    24,
  );
});
test("bucket enforces the configured per-object ceiling and formats", async () => {
  await db.exec("reset role");
  const bucket = (await db.query("select * from storage.buckets")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(Number(bucket.file_size_limit), 2097152);
  assert.deepEqual(bucket.allowed_mime_types, [
    "image/png",
    "image/jpeg",
    "image/webp",
  ]);
});
