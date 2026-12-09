-- Reservations enforce a hard 25 x 2 MiB ceiling per personal workspace.
-- Rows survive card deletion, preserving previews for undo/restore and keeping orphan bytes charged.
create table public.preview_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  item_id text not null,
  path text not null unique,
  state text not null default 'pending' check (state in ('pending','ready')),
  created_at timestamptz not null default now(),
  unique(workspace_id,item_id)
);
alter table public.preview_assets enable row level security;
revoke all on public.preview_assets from anon,authenticated;
grant select on public.preview_assets to authenticated;
create policy own_preview_assets on public.preview_assets for select to authenticated using(exists(select 1 from public.workspaces w where w.id=workspace_id and w.owner_id=(select auth.uid())));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('untangle-previews','untangle-previews',false,2097152,array['image/png','image/jpeg','image/webp']);
create policy preview_object_read on storage.objects for select to authenticated using(bucket_id='untangle-previews' and exists(select 1 from public.preview_assets a join public.workspaces w on w.id=a.workspace_id where a.path=storage.objects.name and w.owner_id=(select auth.uid())));
create policy preview_object_insert on storage.objects for insert to authenticated with check(bucket_id='untangle-previews' and exists(select 1 from public.preview_assets a join public.workspaces w on w.id=a.workspace_id where a.path=storage.objects.name and a.state='pending' and w.owner_id=(select auth.uid())));
create policy preview_object_delete on storage.objects for delete to authenticated using(bucket_id='untangle-previews' and exists(select 1 from public.preview_assets a join public.workspaces w on w.id=a.workspace_id where a.path=storage.objects.name and w.owner_id=(select auth.uid())));

create function public.reserve_preview(p_workspace uuid,p_item text) returns jsonb language plpgsql security definer set search_path='' as $$
declare owner uuid; asset public.preview_assets;
begin
  select owner_id into owner from public.workspaces where id=p_workspace and owner_id=auth.uid() for update;
  if not found then raise exception 'Workspace not found' using errcode='42501';end if;
  if not exists(select 1 from public.items where workspace_id=p_workspace and id=p_item) then raise exception 'Save this card to cloud first' using errcode='22023';end if;
  if exists(select 1 from public.preview_assets where workspace_id=p_workspace and item_id=p_item) then raise exception 'Remove the current preview before uploading another' using errcode='22023';end if;
  if (select count(*) from public.preview_assets where workspace_id=p_workspace)>=25 then raise exception 'Preview quota reached (25 images / 50 MiB reserved)' using errcode='22023';end if;
  asset.id:=gen_random_uuid();
  insert into public.preview_assets(id,workspace_id,item_id,path) values(asset.id,p_workspace,p_item,owner::text||'/'||asset.id::text) returning * into asset;
  return to_jsonb(asset);
end $$;
create function public.complete_preview(p_asset uuid) returns void language plpgsql security definer set search_path='' as $$
declare asset public.preview_assets;
begin
  select a.* into asset from public.preview_assets a join public.workspaces w on w.id=a.workspace_id where a.id=p_asset and w.owner_id=auth.uid() for update of a;
  if not found then raise exception 'Preview not found' using errcode='42501';end if;
  if not exists(select 1 from storage.objects where bucket_id='untangle-previews' and name=asset.path and (metadata->>'size')::bigint between 1 and 2097152) then raise exception 'Uploaded image not found or invalid' using errcode='22023';end if;
  update public.preview_assets set state='ready' where id=p_asset;
end $$;
create function public.release_preview(p_asset uuid) returns void language plpgsql security definer set search_path='' as $$
declare asset public.preview_assets;
begin
  select a.* into asset from public.preview_assets a join public.workspaces w on w.id=a.workspace_id where a.id=p_asset and w.owner_id=auth.uid() for update of a;
  if not found then raise exception 'Preview not found' using errcode='42501';end if;
  if exists(select 1 from storage.objects where bucket_id='untangle-previews' and name=asset.path) then raise exception 'Delete the stored file before releasing its quota' using errcode='22023';end if;
  delete from public.preview_assets where id=p_asset;
end $$;
revoke all on function public.reserve_preview(uuid,text),public.complete_preview(uuid),public.release_preview(uuid) from public,anon,authenticated;
grant execute on function public.reserve_preview(uuid,text),public.complete_preview(uuid),public.release_preview(uuid) to authenticated;

-- Serialize a storage insert with reservation release, so a concurrent canceled upload
-- cannot leave an uncharged object after its reservation has been deleted.
create function public.guard_preview_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.bucket_id='untangle-previews' then
    perform 1 from public.preview_assets where path=new.name and state='pending' for update;
    if not found then raise exception 'Preview reservation required' using errcode='42501';end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_preview_insert() from public,anon,authenticated;
create trigger guard_untangle_preview_insert before insert on storage.objects for each row execute function public.guard_preview_insert();
