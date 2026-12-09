-- Private-by-default collaboration. Owner remains the only preview-storage administrator.
create table public.workspace_members (
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check(role in ('editor','viewer')),
 joined_at timestamptz not null default now(),
 primary key(workspace_id,user_id)
);
create table public.workspace_invites (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 email text not null, role text not null check(role in ('editor','viewer')),
 token uuid not null unique default gen_random_uuid(),
 expires_at timestamptz not null default now()+interval '7 days',
 unique(workspace_id,email)
);
create table public.workspace_comments (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 item_id text, author_id uuid references auth.users(id) on delete set null,
 body text not null check(length(body) between 1 and 2000),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.workspace_events (
 id bigint generated always as identity primary key,
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 actor_id uuid references auth.users(id) on delete set null,
 kind text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.usage_counters (
 scope text not null, action text not null, period bigint not null,
 count integer not null, expires_at timestamptz not null,
 primary key(scope,action,period)
);
alter table public.workspaces add column ai_enabled boolean not null default false;
create index comments_workspace_created on public.workspace_comments(workspace_id,created_at desc);
create index events_workspace_created on public.workspace_events(workspace_id,created_at desc);
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.workspace_comments enable row level security;
alter table public.workspace_events enable row level security;
alter table public.usage_counters enable row level security;
revoke all on public.workspace_members,public.workspace_invites,public.workspace_comments,public.workspace_events,public.usage_counters from public,anon,authenticated;
grant select on public.workspace_members,public.workspace_comments,public.workspace_events to authenticated;

create function public.workspace_role(p_workspace uuid) returns text language sql stable security definer set search_path='' as $$
 select case when w.owner_id=auth.uid() then 'owner' else m.role end
 from public.workspaces w left join public.workspace_members m on m.workspace_id=w.id and m.user_id=auth.uid()
 where w.id=p_workspace
$$;
create function public.can_read_workspace(p_workspace uuid) returns boolean language sql stable security definer set search_path='' as $$ select coalesce(public.workspace_role(p_workspace) in ('owner','editor','viewer'),false) $$;
create function public.can_edit_workspace(p_workspace uuid) returns boolean language sql stable security definer set search_path='' as $$ select coalesce(public.workspace_role(p_workspace) in ('owner','editor'),false) $$;
revoke all on function public.workspace_role(uuid),public.can_read_workspace(uuid),public.can_edit_workspace(uuid) from public,anon,authenticated;
grant execute on function public.workspace_role(uuid),public.can_read_workspace(uuid),public.can_edit_workspace(uuid) to authenticated;

-- Replace owner-only read policies. Writes still require guarded RPCs.
drop policy own_workspace on public.workspaces;
create policy readable_workspaces on public.workspaces for select to authenticated using(public.can_read_workspace(id));
drop policy own_items on public.items;
create policy readable_items on public.items for select to authenticated using(public.can_read_workspace(workspace_id));
drop policy own_connections on public.connections;
create policy readable_connections on public.connections for select to authenticated using(public.can_read_workspace(workspace_id));
drop policy own_backups on public.board_backups;
create policy readable_backups on public.board_backups for select to authenticated using(public.can_read_workspace(workspace_id));
drop policy own_metadata on public.metadata_jobs;
create policy readable_metadata on public.metadata_jobs for select to authenticated using(public.can_read_workspace(workspace_id));
drop policy own_preview_assets on public.preview_assets;
create policy readable_preview_assets on public.preview_assets for select to authenticated using(public.can_read_workspace(workspace_id));
drop policy preview_object_read on storage.objects;
create policy readable_preview_objects on storage.objects for select to authenticated using(bucket_id='untangle-previews' and exists(select 1 from public.preview_assets a where a.path=storage.objects.name and public.can_read_workspace(a.workspace_id)));
create policy readable_members on public.workspace_members for select to authenticated using(public.can_read_workspace(workspace_id));
create policy readable_comments on public.workspace_comments for select to authenticated using(public.can_read_workspace(workspace_id));
create policy readable_events on public.workspace_events for select to authenticated using(public.can_read_workspace(workspace_id));

-- Internal counters cannot be selected or manipulated by application clients.
create function public.take_usage(p_scope text,p_action text,p_limit integer,p_seconds integer) returns integer language plpgsql security definer set search_path='' as $$
declare bucket bigint; used integer;
begin
 bucket:=floor(extract(epoch from now())/p_seconds)::bigint;
 delete from public.usage_counters where expires_at<now();
 insert into public.usage_counters(scope,action,period,count,expires_at) values(p_scope,p_action,bucket,1,to_timestamp((bucket+1)*p_seconds))
 on conflict(scope,action,period) do update set count=public.usage_counters.count+1 returning count into used;
 if used>p_limit then raise exception 'Usage limit reached. Try again later.' using errcode='P0001';end if;
 return used;
end $$;
create function public.record_event(p_workspace uuid,p_kind text,p_detail jsonb default '{}') returns void language plpgsql security definer set search_path='' as $$
begin
 insert into public.workspace_events(workspace_id,actor_id,kind,detail) values(p_workspace,auth.uid(),p_kind,p_detail);
 delete from public.workspace_events where workspace_id=p_workspace and id not in (select id from public.workspace_events where workspace_id=p_workspace order by id desc limit 1000);
end $$;
revoke all on function public.take_usage(text,text,integer,integer),public.record_event(uuid,text,jsonb) from public,anon,authenticated,service_role;

create function public.list_workspaces() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'role',public.workspace_role(id)) order by name),'[]'::jsonb) from public.workspaces where public.can_read_workspace(id)
$$;
create function public.rename_workspace(p_workspace uuid,p_name text) returns void language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 100 then raise exception 'Invalid workspace name' using errcode='22023';end if;
 update public.workspaces set name=btrim(p_name) where id=p_workspace;
 perform public.record_event(p_workspace,'workspace_renamed');
end $$;
create function public.create_workspace_invite(p_workspace uuid,p_email text,p_role text) returns jsonb language plpgsql security definer set search_path='' as $$
declare invitation public.workspace_invites;
begin
 perform 1 from public.workspaces where id=p_workspace and owner_id=auth.uid() for update;
 if not found then raise exception 'Owner access required' using errcode='42501';end if;
 if p_email is null or length(p_email)>254 or btrim(p_email)!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or coalesce(p_role,'') not in ('editor','viewer') then raise exception 'Invalid invitation' using errcode='22023';end if;
 if lower(btrim(p_email))=(select lower(email) from auth.users where id=auth.uid()) then raise exception 'You already own this workspace' using errcode='22023';end if;
 perform public.take_usage(auth.uid()::text,'invite',20,3600);
 delete from public.workspace_invites where workspace_id=p_workspace and expires_at<now();
 if (select count(*) from public.workspace_invites where workspace_id=p_workspace)>=20 then raise exception 'Too many pending invitations';end if;
 insert into public.workspace_invites(workspace_id,email,role) values(p_workspace,lower(btrim(p_email)),p_role)
 on conflict(workspace_id,email) do update set token=gen_random_uuid(),role=excluded.role,expires_at=now()+interval '7 days' returning * into invitation;
 perform public.record_event(p_workspace,'invitation_created',jsonb_build_object('role',p_role));
 return jsonb_build_object('id',invitation.id,'token',invitation.token,'expiresAt',invitation.expires_at);
end $$;
create function public.accept_workspace_invite(p_token uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare invitation public.workspace_invites; current_email text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 select lower(email) into current_email from auth.users where id=auth.uid() and email_confirmed_at is not null;
 select * into invitation from public.workspace_invites where token=p_token and email=current_email and expires_at>now();
 if not found then raise exception 'Invitation is invalid, expired, or for another verified email' using errcode='42501';end if;
 perform 1 from public.workspaces where id=invitation.workspace_id for update;
 select * into invitation from public.workspace_invites where token=p_token and email=current_email and expires_at>now() for update;
 if not found then raise exception 'Invitation is invalid or expired' using errcode='42501';end if;
 if (select count(*) from public.workspace_members where workspace_id=invitation.workspace_id)>=20 then raise exception 'Workspace member limit reached';end if;
 insert into public.workspace_members(workspace_id,user_id,role) values(invitation.workspace_id,auth.uid(),invitation.role)
 on conflict(workspace_id,user_id) do update set role=excluded.role;
 delete from public.workspace_invites where id=invitation.id;
 perform public.record_event(invitation.workspace_id,'member_joined',jsonb_build_object('role',invitation.role));
 return invitation.workspace_id;
end $$;
create function public.manage_member(p_workspace uuid,p_user uuid,p_role text) returns void language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 if p_user=(select owner_id from public.workspaces where id=p_workspace) then raise exception 'The owner role cannot be changed';end if;
 if p_role is null then delete from public.workspace_members where workspace_id=p_workspace and user_id=p_user;
 elsif p_role in ('editor','viewer') then update public.workspace_members set role=p_role where workspace_id=p_workspace and user_id=p_user;
 else raise exception 'Invalid role' using errcode='22023';end if;
 perform public.record_event(p_workspace,'membership_changed',jsonb_build_object('role',p_role));
end $$;
create function public.revoke_workspace_invite(p_workspace uuid,p_invite uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 delete from public.workspace_invites where workspace_id=p_workspace and id=p_invite;
end $$;
create function public.list_workspace_people(p_workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 return jsonb_build_object('members',coalesce((select jsonb_agg(jsonb_build_object('userId',m.user_id,'email',u.email,'role',m.role)) from public.workspace_members m join auth.users u on u.id=m.user_id where m.workspace_id=p_workspace),'[]'::jsonb),
 'invites',coalesce((select jsonb_agg(jsonb_build_object('id',id,'email',email,'role',role,'expiresAt',expires_at)) from public.workspace_invites where workspace_id=p_workspace),'[]'::jsonb));
end $$;
create function public.add_workspace_comment(p_workspace uuid,p_item text,p_body text) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 perform 1 from public.workspaces where id=p_workspace and public.can_edit_workspace(id) for update;
 if not found then raise exception 'Editor access required' using errcode='42501';end if;
 if p_body is null or length(btrim(p_body)) not between 1 and 2000 or (p_item is not null and not exists(select 1 from public.items where workspace_id=p_workspace and id=p_item)) then raise exception 'Invalid comment' using errcode='22023';end if;
 perform public.take_usage(auth.uid()::text,'comment',30,60);
 if (select count(*) from public.workspace_comments where workspace_id=p_workspace)>=1000 then raise exception 'Comment limit reached; remove old comments first';end if;
 insert into public.workspace_comments(workspace_id,item_id,author_id,body) values(p_workspace,p_item,auth.uid(),btrim(p_body)) returning id into result;
 perform public.record_event(p_workspace,'comment_added');return result;
end $$;
create function public.edit_workspace_comment(p_workspace uuid,p_comment uuid,p_body text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.can_edit_workspace(p_workspace) then raise exception 'Editor access required' using errcode='42501';end if;
 if p_body is not null and length(btrim(p_body)) not between 1 and 2000 then raise exception 'Invalid comment';end if;
 if not exists(select 1 from public.workspace_comments where id=p_comment and workspace_id=p_workspace and (author_id=auth.uid() or (p_body is null and public.workspace_role(p_workspace)='owner'))) then raise exception 'Comment access denied' using errcode='42501';end if;
 if p_body is null then delete from public.workspace_comments where id=p_comment and workspace_id=p_workspace;
 else update public.workspace_comments set body=btrim(p_body),updated_at=now() where id=p_comment and workspace_id=p_workspace;end if;
 perform public.record_event(p_workspace,'comment_changed');
end $$;
create function public.set_workspace_ai(p_workspace uuid,p_enabled boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 update public.workspaces set ai_enabled=coalesce(p_enabled,false) where id=p_workspace;
 perform public.record_event(p_workspace,'ai_setting_changed',jsonb_build_object('enabled',p_enabled));
end $$;
create function public.reserve_ai_usage(p_workspace uuid) returns integer language plpgsql security definer set search_path='' as $$
declare used integer;
begin
 if not public.can_read_workspace(p_workspace) then raise exception 'Workspace not found' using errcode='42501';end if;
 if not (select ai_enabled from public.workspaces where id=p_workspace) then raise exception 'AI is disabled for this workspace' using errcode='42501';end if;
 perform public.take_usage('global','ai',100,86400);
 perform public.take_usage(auth.uid()::text,'ai',20,86400);
 used:=public.take_usage(p_workspace::text,'ai',10,86400);
 perform public.take_usage(auth.uid()::text,'ai_burst',3,60);
 return 10-used;
end $$;
create function public.workspace_health(p_workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if public.workspace_role(p_workspace) is distinct from 'owner' then raise exception 'Owner access required' using errcode='42501';end if;
 return jsonb_build_object('savedAt',(select updated_at from public.workspaces where id=p_workspace),'revision',(select revision from public.workspaces where id=p_workspace),
 'pendingMetadata',(select count(*) from public.metadata_jobs where workspace_id=p_workspace and state in ('pending','running')),
 'failedMetadata',(select count(*) from public.metadata_jobs where workspace_id=p_workspace and state='failed'),
 'previewSlots',(select count(*) from public.preview_assets where workspace_id=p_workspace),
 'aiRequestsToday',coalesce((select count from public.usage_counters where scope=p_workspace::text and action='ai' and period=floor(extract(epoch from now())/86400)::bigint),0),'aiDailyLimit',10);
end $$;

create or replace function public.read_board_v1_internal(p_workspace uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  -- The single SELECT gives the graph, revision, and metadata one consistent snapshot.
  select jsonb_build_object('workspaceId',w.id,'revision',w.revision,'board',jsonb_build_object(
    'version',1,
    'nodes',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'type','card','position',i.position,'data',i.data) order by i.id) from public.items i where i.workspace_id=w.id),'[]'::jsonb),
    'edges',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'source',e.source,'target',e.target,'label',e.label,'type','default') order by e.id) from public.connections e where e.workspace_id=w.id),'[]'::jsonb)),
    'metadata',coalesce((select jsonb_object_agg(j.item_id,jsonb_build_object('status',j.state,'url',j.url,'title',j.result->>'title','description',j.result->>'description','fetchedAt',j.fetched_at,'error',j.error)) from public.metadata_jobs j where j.workspace_id=w.id),'{}'::jsonb)) into result
  from public.workspaces w where w.id=p_workspace and public.can_read_workspace(w.id);
  if result is null then raise exception 'Workspace not found' using errcode='42501'; end if;
  return result;
end $$;

create or replace function public.save_board_v1_internal(p_workspace uuid,p_revision bigint,p_mutation uuid,p_board jsonb) returns bigint language plpgsql security definer set search_path = '' as $$
declare current_revision bigint; prior bigint; n jsonb; e jsonb; d jsonb;
begin
  select revision into current_revision from public.workspaces where id=p_workspace and public.can_edit_workspace(id) for update;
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

create or replace function public.read_board(p_workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; research jsonb;
begin
  -- Lock prevents graph/research snapshots from straddling a concurrent commit.
  select w.research into research from public.workspaces w where w.id=p_workspace and public.can_read_workspace(w.id) for share;
  if not found then raise exception 'Workspace not found' using errcode='42501'; end if;
  result:=public.read_board_v1_internal(p_workspace);
  return jsonb_set(result,'{board}',(result->'board')||research||'{"version":2}'::jsonb)||jsonb_build_object('role',public.workspace_role(p_workspace),'name',(select name from public.workspaces where id=p_workspace),'aiEnabled',(select ai_enabled from public.workspaces where id=p_workspace));
end $$;

create or replace function public.save_board(p_workspace uuid,p_revision bigint,p_mutation uuid,p_board jsonb) returns bigint language plpgsql security definer set search_path='' as $$
declare revision bigint; existing jsonb; prior jsonb; next_research jsonb; trails jsonb; views jsonb; trail jsonb; view_data jsonb; card jsonb; pos jsonb;
begin
  select w.revision,w.research into revision,existing from public.workspaces w where w.id=p_workspace and public.can_edit_workspace(w.id) for update;
  if not found then raise exception 'Workspace not found' using errcode='42501'; end if;
  select b.board,b.revision into prior,revision from public.board_backups b where b.workspace_id=p_workspace and b.mutation_id=p_mutation;
  if found then
    if prior<>p_board then raise exception 'Mutation ID reused with different content' using errcode='22023'; end if;
    return revision;
  end if;
  if p_board is null or coalesce(p_board->>'version','') not in ('1','2') or jsonb_typeof(p_board->'nodes') is distinct from 'array' then raise exception 'Invalid board' using errcode='22023'; end if;
  if p_board->>'version'='1' and (existing<>'{"trails":[],"views":[]}'::jsonb or exists(select 1 from public.items i where i.workspace_id=p_workspace and (i.data->>'archived'='true' or i.data->>'readLater'='true'))) then
    raise exception 'Update the app before saving this research workspace' using errcode='22023';
  end if;
  trails:=coalesce(p_board->'trails','[]'::jsonb);views:=coalesce(p_board->'views','[]'::jsonb);
  if jsonb_typeof(trails) is distinct from 'array' or jsonb_typeof(views) is distinct from 'array' then raise exception 'Invalid research data' using errcode='22023'; end if;
  if jsonb_array_length(trails)>100 or jsonb_array_length(views)>30 then raise exception 'Too many trails or views' using errcode='22023'; end if;
  for card in select value from jsonb_array_elements(p_board->'nodes') loop
    if (card->'data' ? 'archived' and jsonb_typeof(card->'data'->'archived')<>'boolean') or (card->'data' ? 'readLater' and jsonb_typeof(card->'data'->'readLater')<>'boolean') then raise exception 'Invalid card status' using errcode='22023'; end if;
  end loop;
  if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(trails)) or (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(views)) then raise exception 'Duplicate research IDs' using errcode='22023'; end if;
  for trail in select value from jsonb_array_elements(trails) loop
    if jsonb_typeof(trail->'id') is distinct from 'string' or length(trail->>'id') not between 1 and 200 or jsonb_typeof(trail->'name') is distinct from 'string' or length(btrim(trail->>'name')) not between 1 and 100 or jsonb_typeof(trail->'itemIds') is distinct from 'array' then raise exception 'Invalid trail' using errcode='22023'; end if;
    if jsonb_array_length(trail->'itemIds')>3000 or (select count(*)<>count(distinct value) from jsonb_array_elements(trail->'itemIds')) or exists(select 1 from jsonb_array_elements(trail->'itemIds') member where jsonb_typeof(member)<>'string' or not exists(select 1 from jsonb_array_elements(p_board->'nodes') item where item->>'id'=member#>>'{}')) then raise exception 'Invalid trail membership' using errcode='22023'; end if;
  end loop;
  for view_data in select value from jsonb_array_elements(views) loop
    if jsonb_typeof(view_data->'id') is distinct from 'string' or length(view_data->>'id') not between 1 and 200 or jsonb_typeof(view_data->'name') is distinct from 'string' or length(btrim(view_data->>'name')) not between 1 and 100
      or jsonb_typeof(view_data->'trailId') is distinct from 'string' or (view_data->>'trailId'<>'' and not exists(select 1 from jsonb_array_elements(trails) t where t->>'id'=view_data->>'trailId'))
      or jsonb_typeof(view_data->'tag') is distinct from 'string' or length(view_data->>'tag')>100
      or coalesce(view_data->>'status','') not in ('active','all','readLater','archived')
      or jsonb_typeof(view_data->'focusId') is distinct from 'string' or (view_data->>'focusId'<>'' and not exists(select 1 from jsonb_array_elements(p_board->'nodes') n where n->>'id'=view_data->>'focusId'))
      or coalesce(view_data->>'depth','') not in ('1','2','3') or not public.valid_viewport(view_data->'viewport') or jsonb_typeof(view_data->'positions') is distinct from 'array' then raise exception 'Invalid saved view' using errcode='22023'; end if;
    if jsonb_array_length(view_data->'positions')>3000 or (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(view_data->'positions')) then raise exception 'Invalid saved layout' using errcode='22023'; end if;
    for pos in select value from jsonb_array_elements(view_data->'positions') loop
      if jsonb_typeof(pos->'id') is distinct from 'string' or not exists(select 1 from jsonb_array_elements(p_board->'nodes') n where n->>'id'=pos->>'id') or not public.valid_viewport(pos||'{"zoom":1}'::jsonb) then raise exception 'Invalid saved layout' using errcode='22023'; end if;
    end loop;
  end loop;
  if p_board ? 'viewport' and not public.valid_viewport(p_board->'viewport') then raise exception 'Invalid viewport' using errcode='22023'; end if;
  next_research:=jsonb_build_object('trails',trails,'views',views);
  if p_board ? 'viewport' then next_research:=next_research||jsonb_build_object('viewport',p_board->'viewport'); end if;
  revision:=public.save_board_v1_internal(p_workspace,p_revision,p_mutation,jsonb_set(p_board,'{version}','1'::jsonb));
  update public.workspaces set research=next_research where id=p_workspace;
  update public.items i set data=i.data||jsonb_build_object('archived',coalesce(n->'data'->'archived','false'::jsonb),'readLater',coalesce(n->'data'->'readLater',to_jsonb(exists(select 1 from jsonb_array_elements_text(n->'data'->'tags') tag where lower(tag)='read later'))))
    from jsonb_array_elements(p_board->'nodes') n where i.workspace_id=p_workspace and i.id=n->>'id';
  update public.board_backups set board=p_board where workspace_id=p_workspace and mutation_id=p_mutation;
  return revision;
end $$;


alter function public.save_board(uuid,bigint,uuid,jsonb) rename to save_board_collaboration_internal;
revoke all on function public.save_board_collaboration_internal(uuid,bigint,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.save_board(p_workspace uuid,p_revision bigint,p_mutation uuid,p_board jsonb) returns bigint language plpgsql security definer set search_path='' as $$
declare previous bigint; result bigint;
begin
 select revision into previous from public.workspaces where id=p_workspace and public.can_edit_workspace(id) for update;
 if not found then raise exception 'Editor access required' using errcode='42501';end if;
 if not exists(select 1 from public.board_backups where workspace_id=p_workspace and mutation_id=p_mutation) then perform public.take_usage(auth.uid()::text,'save',120,60);end if;
 result:=public.save_board_collaboration_internal(p_workspace,p_revision,p_mutation,p_board);
 if result>previous then perform public.record_event(p_workspace,'board_saved',jsonb_build_object('revision',result,'cards',jsonb_array_length(p_board->'nodes'),'connections',jsonb_array_length(p_board->'edges')));end if;
 return result;
end $$;
revoke all on function public.save_board(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_board(uuid,bigint,uuid,jsonb) to authenticated;

revoke all on function public.list_workspaces() from public,anon,authenticated;
grant execute on function public.list_workspaces() to authenticated;

revoke all on function public.rename_workspace(uuid,text) from public,anon,authenticated;
grant execute on function public.rename_workspace(uuid,text) to authenticated;

revoke all on function public.create_workspace_invite(uuid,text,text) from public,anon,authenticated;
grant execute on function public.create_workspace_invite(uuid,text,text) to authenticated;

revoke all on function public.accept_workspace_invite(uuid) from public,anon,authenticated;
grant execute on function public.accept_workspace_invite(uuid) to authenticated;

revoke all on function public.manage_member(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.manage_member(uuid,uuid,text) to authenticated;

revoke all on function public.revoke_workspace_invite(uuid,uuid) from public,anon,authenticated;
grant execute on function public.revoke_workspace_invite(uuid,uuid) to authenticated;

revoke all on function public.list_workspace_people(uuid) from public,anon,authenticated;
grant execute on function public.list_workspace_people(uuid) to authenticated;

revoke all on function public.add_workspace_comment(uuid,text,text) from public,anon,authenticated;
grant execute on function public.add_workspace_comment(uuid,text,text) to authenticated;

revoke all on function public.edit_workspace_comment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.edit_workspace_comment(uuid,uuid,text) to authenticated;

revoke all on function public.set_workspace_ai(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_workspace_ai(uuid,boolean) to authenticated;

revoke all on function public.reserve_ai_usage(uuid) from public,anon,authenticated;
grant execute on function public.reserve_ai_usage(uuid) to authenticated;

revoke all on function public.workspace_health(uuid) from public,anon,authenticated;
grant execute on function public.workspace_health(uuid) to authenticated;
