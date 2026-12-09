-- Preserve the Phase 2 atomic graph writer and extend its transaction for board v2.
alter table public.workspaces add column research jsonb not null default '{"trails":[],"views":[]}'::jsonb;
update public.items set data=data||jsonb_build_object('archived',false,'readLater',exists(select 1 from jsonb_array_elements_text(data->'tags') tag where lower(tag)='read later'));
alter function public.save_board(uuid,bigint,uuid,jsonb) rename to save_board_v1_internal;
alter function public.read_board(uuid) rename to read_board_v1_internal;
revoke all on function public.save_board_v1_internal(uuid,bigint,uuid,jsonb),public.read_board_v1_internal(uuid) from public,anon,authenticated,service_role;

create function public.valid_viewport(v jsonb) returns boolean language sql immutable set search_path='' as $$
  select coalesce(jsonb_typeof(v)='object' and jsonb_typeof(v->'x')='number' and jsonb_typeof(v->'y')='number' and jsonb_typeof(v->'zoom')='number'
    and (v->>'x')::numeric between -10000000 and 10000000 and (v->>'y')::numeric between -10000000 and 10000000 and (v->>'zoom')::numeric between 0.2 and 2,false)
$$;
revoke all on function public.valid_viewport(jsonb) from public,anon,authenticated,service_role;

create function public.read_board(p_workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; research jsonb;
begin
  -- Lock prevents graph/research snapshots from straddling a concurrent commit.
  select w.research into research from public.workspaces w where w.id=p_workspace and w.owner_id=auth.uid() for share;
  if not found then raise exception 'Workspace not found' using errcode='42501'; end if;
  result:=public.read_board_v1_internal(p_workspace);
  return jsonb_set(result,'{board}',(result->'board')||research||'{"version":2}'::jsonb);
end $$;

create function public.save_board(p_workspace uuid,p_revision bigint,p_mutation uuid,p_board jsonb) returns bigint language plpgsql security definer set search_path='' as $$
declare revision bigint; existing jsonb; prior jsonb; next_research jsonb; trails jsonb; views jsonb; trail jsonb; view_data jsonb; card jsonb; pos jsonb;
begin
  select w.revision,w.research into revision,existing from public.workspaces w where w.id=p_workspace and w.owner_id=auth.uid() for update;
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
revoke all on function public.read_board(uuid),public.save_board(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.read_board(uuid),public.save_board(uuid,bigint,uuid,jsonb) to authenticated;
