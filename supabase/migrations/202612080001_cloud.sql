-- Phase 2: a private workspace per account, atomic graph saves and durable enrichment.
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null default 'My rabbit hole',
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
create table public.items (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null,
  position jsonb not null,
  data jsonb not null,
  primary key (workspace_id, id)
);
create table public.connections (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null,
  source text not null,
  target text not null,
  label text not null default '',
  primary key (workspace_id, id),
  foreign key (workspace_id, source) references public.items(workspace_id, id) on delete cascade,
  foreign key (workspace_id, target) references public.items(workspace_id, id) on delete cascade,
  check (source <> target)
);
create table public.board_backups (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  revision bigint not null,
  mutation_id uuid not null,
  board jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, revision),
  unique (workspace_id, mutation_id)
);
create table public.metadata_jobs (
  workspace_id uuid not null,
  item_id text not null,
  url text not null,
  state text not null default 'pending' check (state in ('pending','running','ready','failed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_id uuid,
  leased_until timestamptz,
  result jsonb,
  error text,
  fetched_at timestamptz,
  primary key (workspace_id, item_id),
  foreign key (workspace_id, item_id) references public.items(workspace_id, id) on delete cascade
);
create index metadata_jobs_queue on public.metadata_jobs(state, available_at);

alter table public.workspaces enable row level security;
alter table public.items enable row level security;
alter table public.connections enable row level security;
alter table public.board_backups enable row level security;
alter table public.metadata_jobs enable row level security;
create policy own_workspace on public.workspaces for select to authenticated using (owner_id = (select auth.uid()));
create policy own_items on public.items for select to authenticated using (exists(select 1 from public.workspaces w where w.id=workspace_id and w.owner_id=(select auth.uid())));
create policy own_connections on public.connections for select to authenticated using (exists(select 1 from public.workspaces w where w.id=workspace_id and w.owner_id=(select auth.uid())));
create policy own_backups on public.board_backups for select to authenticated using (exists(select 1 from public.workspaces w where w.id=workspace_id and w.owner_id=(select auth.uid())));
create policy own_metadata on public.metadata_jobs for select to authenticated using (exists(select 1 from public.workspaces w where w.id=workspace_id and w.owner_id=(select auth.uid())));
revoke all on public.workspaces,public.items,public.connections,public.board_backups,public.metadata_jobs from anon,authenticated;
grant select on public.workspaces,public.items,public.connections,public.board_backups,public.metadata_jobs to authenticated;

create function public.ensure_workspace() returns uuid language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  insert into public.workspaces(owner_id) values(auth.uid()) on conflict(owner_id) do nothing;
  select id into result from public.workspaces where owner_id=auth.uid();
  return result;
end $$;

create function public.read_board(p_workspace uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  -- The single SELECT gives the graph, revision, and metadata one consistent snapshot.
  select jsonb_build_object('workspaceId',w.id,'revision',w.revision,'board',jsonb_build_object(
    'version',1,
    'nodes',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'type','card','position',i.position,'data',i.data) order by i.id) from public.items i where i.workspace_id=w.id),'[]'::jsonb),
    'edges',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'source',e.source,'target',e.target,'label',e.label,'type','default') order by e.id) from public.connections e where e.workspace_id=w.id),'[]'::jsonb)),
    'metadata',coalesce((select jsonb_object_agg(j.item_id,jsonb_build_object('status',j.state,'url',j.url,'title',j.result->>'title','description',j.result->>'description','fetchedAt',j.fetched_at,'error',j.error)) from public.metadata_jobs j where j.workspace_id=w.id),'{}'::jsonb)) into result
  from public.workspaces w where w.id=p_workspace and w.owner_id=auth.uid();
  if result is null then raise exception 'Workspace not found' using errcode='42501'; end if;
  return result;
end $$;

create function public.save_board(p_workspace uuid,p_revision bigint,p_mutation uuid,p_board jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare current_revision bigint; prior bigint; n jsonb; e jsonb; d jsonb;
begin
  select revision into current_revision from public.workspaces where id=p_workspace and owner_id=auth.uid() for update;
  if not found then raise exception 'Workspace not found' using errcode='42501'; end if;
  select revision into prior from public.board_backups where workspace_id=p_workspace and mutation_id=p_mutation;
  if prior is not null then
    if (select board from public.board_backups where workspace_id=p_workspace and revision=prior) <> p_board then raise exception 'Mutation ID reused with different content' using errcode='22023'; end if;
    return prior;
  end if;
  if p_revision is null or current_revision<>p_revision then raise exception 'Revision conflict' using errcode='40001'; end if;
  if p_mutation is null or p_board is null or p_board->>'version' is distinct from '1'
     or jsonb_typeof(p_board->'nodes') is distinct from 'array' or jsonb_typeof(p_board->'edges') is distinct from 'array'
     or octet_length(p_board::text)>10000000 then raise exception 'Invalid board' using errcode='22023'; end if;
  if jsonb_array_length(p_board->'nodes')>3000 or jsonb_array_length(p_board->'edges')>10000 then raise exception 'Board too large' using errcode='22023'; end if;
  for n in select value from jsonb_array_elements(p_board->'nodes') loop
    d:=n->'data';
    if jsonb_typeof(n->'id') is distinct from 'string' or length(n->>'id') not between 1 and 200
      or jsonb_typeof(n->'position'->'x') is distinct from 'number' or jsonb_typeof(n->'position'->'y') is distinct from 'number'
      or abs((n->'position'->>'x')::numeric)>10000000 or abs((n->'position'->>'y')::numeric)>10000000
      or jsonb_typeof(d) is distinct from 'object' or coalesce(d->>'kind','') not in ('bookmark','note')
      or jsonb_typeof(d->'title') is distinct from 'string' or length(d->>'title') not between 1 and 180
      or jsonb_typeof(d->'url') is distinct from 'string' or length(d->>'url')>4096
      or (d->>'url'<>'' and d->>'url' !~* '^https?://[^[:space:]]+$')
      or (d->>'kind'='bookmark' and d->>'url'='')
      or jsonb_typeof(d->'note') is distinct from 'string' or length(d->>'note')>100000
      or jsonb_typeof(d->'emoji') is distinct from 'string' or length(d->>'emoji')>20
      or jsonb_typeof(d->'tags') is distinct from 'array' then raise exception 'Invalid card' using errcode='22023'; end if;
    if jsonb_array_length(d->'tags')>50 or exists(select 1 from jsonb_array_elements(d->'tags') t where jsonb_typeof(t) <> 'string' or length(t#>>'{}')>100) then raise exception 'Invalid tags' using errcode='22023'; end if;
  end loop;
  if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(p_board->'nodes')) or (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(p_board->'edges')) then raise exception 'Duplicate IDs' using errcode='22023'; end if;
  for e in select value from jsonb_array_elements(p_board->'edges') loop
    if jsonb_typeof(e->'id') is distinct from 'string' or length(e->>'id') not between 1 and 200
      or jsonb_typeof(e->'source') is distinct from 'string' or jsonb_typeof(e->'target') is distinct from 'string'
      or e->>'source'=e->>'target' or (e ? 'label' and (jsonb_typeof(e->'label') <> 'string' or length(e->>'label')>80))
      or not exists(select 1 from jsonb_array_elements(p_board->'nodes') v where v->>'id'=e->>'source')
      or not exists(select 1 from jsonb_array_elements(p_board->'nodes') v where v->>'id'=e->>'target')
      then raise exception 'Invalid connection' using errcode='22023'; end if;
  end loop;
  delete from public.connections where workspace_id=p_workspace;
  delete from public.items where workspace_id=p_workspace and id not in (select value->>'id' from jsonb_array_elements(p_board->'nodes'));
  insert into public.items(workspace_id,id,position,data)
    select p_workspace,v->>'id',v->'position',jsonb_build_object('kind',v->'data'->>'kind','title',v->'data'->>'title','url',v->'data'->>'url','note',v->'data'->>'note','emoji',v->'data'->>'emoji','tags',v->'data'->'tags') from jsonb_array_elements(p_board->'nodes') v
    on conflict(workspace_id,id) do update set position=excluded.position,data=excluded.data;
  insert into public.connections(workspace_id,id,source,target,label)
    select p_workspace,v->>'id',v->>'source',v->>'target',coalesce(v->>'label','') from jsonb_array_elements(p_board->'edges') v;
  delete from public.metadata_jobs j where j.workspace_id=p_workspace and not exists(select 1 from public.items i where i.workspace_id=j.workspace_id and i.id=j.item_id and i.data->>'kind'='bookmark' and i.data->>'url'=j.url);
  insert into public.metadata_jobs(workspace_id,item_id,url)
    select workspace_id,id,data->>'url' from public.items where workspace_id=p_workspace and data->>'kind'='bookmark'
    on conflict(workspace_id,item_id) do nothing;
  update public.workspaces set revision=revision+1,updated_at=now() where id=p_workspace returning revision into current_revision;
  insert into public.board_backups(workspace_id,revision,mutation_id,board) values(p_workspace,current_revision,p_mutation,p_board);
  delete from public.board_backups where workspace_id=p_workspace and revision<=current_revision-20;
  return current_revision;
end $$;

create function public.claim_metadata_job() returns setof public.metadata_jobs language plpgsql security definer set search_path = '' as $$
begin
  update public.metadata_jobs set state='failed',error='Worker retry limit reached',lease_id=null,leased_until=null where attempts>=3 and state='running' and leased_until<now();
  return query
    update public.metadata_jobs j set state='running',attempts=attempts+1,lease_id=gen_random_uuid(),leased_until=now()+interval '2 minutes'
    where (j.workspace_id,j.item_id)=(select q.workspace_id,q.item_id from public.metadata_jobs q where q.attempts<3 and ((q.state='pending' and q.available_at<=now()) or (q.state='running' and q.leased_until<now())) order by q.available_at for update skip locked limit 1)
    returning j.*;
end $$;
create function public.finish_metadata_job(p_workspace uuid,p_item text,p_lease uuid,p_result jsonb,p_error text) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_result is not null and (jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text)>10000) then raise exception 'Invalid metadata'; end if;
  update public.metadata_jobs set
    state=case when p_error is null then 'ready' when attempts>=3 then 'failed' else 'pending' end,
    result=case when p_error is null then jsonb_build_object('title',left(p_result->>'title',500),'description',left(p_result->>'description',2000)) else null end,
    error=left(p_error,300),fetched_at=case when p_error is null then now() else null end,
    available_at=now()+make_interval(secs=>attempts*30),lease_id=null,leased_until=null
  where workspace_id=p_workspace and item_id=p_item and lease_id=p_lease and state='running' and leased_until>now();
  return found;
end $$;
revoke all on function public.ensure_workspace(),public.read_board(uuid),public.save_board(uuid,bigint,uuid,jsonb),public.claim_metadata_job(),public.finish_metadata_job(uuid,text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.ensure_workspace(),public.read_board(uuid),public.save_board(uuid,bigint,uuid,jsonb) to authenticated;
grant execute on function public.claim_metadata_job(),public.finish_metadata_job(uuid,text,uuid,jsonb,text) to service_role;
