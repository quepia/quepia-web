-- Enqueue only new confirmations. The existing text notice keeps its own lease.
create table public.sistema_telegram_publication_files (
  notice_id uuid references public.sistema_publication_telegram_notices(id) on delete cascade,
  position integer not null check (position > 0),
  total integer not null check (total >= position),
  asset_id uuid not null,
  status text not null default 'pending' check (status in ('pending','loading','sending','sent','review')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease uuid,
  message_id bigint,
  sent_at timestamptz,
  error_message text,
  primary key (notice_id, position)
);
alter table public.sistema_telegram_publication_files enable row level security;
revoke all on public.sistema_telegram_publication_files from public, anon, authenticated;
grant select, insert, update on public.sistema_telegram_publication_files to service_role;
create index telegram_files_ready on public.sistema_telegram_publication_files(available_at)
  where status in ('pending','loading','sending');

create function private.queue_telegram_publication_files() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.sistema_telegram_publication_files (notice_id, position, total, asset_id)
  select new.id, item.pos, cardinality(p.asset_ids), item.id
  from public.sistema_zernio_publications p
  cross join lateral unnest(p.asset_ids) with ordinality item(id,pos)
  where p.id=new.publication_id and p.project_id='b7b89fb5-82e9-4dc8-9965-39254251c0fc'
    and p.task_id is not null and new.account_id=any(p.account_ids)
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.queue_telegram_publication_files() from public,anon,authenticated;
grant execute on function private.queue_telegram_publication_files() to service_role;
create trigger queue_telegram_publication_files after update of status on public.sistema_publication_telegram_notices
for each row when (new.status='sent' and old.status is distinct from 'sent'
  and new.platform='instagram' and new.account_id='6a8799a077555aae01d70da1')
execute function private.queue_telegram_publication_files();

create function public.claim_telegram_publication_file() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare job public.sistema_telegram_publication_files; result jsonb;
begin
  -- A worker lost during upload may have sent the document. Never replay blindly.
  update public.sistema_telegram_publication_files set status='review',error_message='Entrega sin confirmar'
    where status='sending' and available_at<=now();
  select f.* into job from public.sistema_telegram_publication_files f
    where f.status in ('pending','loading') and f.available_at<=now()
      and not exists (select 1 from public.sistema_telegram_publication_files prev
        where prev.notice_id=f.notice_id and prev.position<f.position and prev.status<>'sent')
    order by f.available_at, f.position limit 1 for update skip locked;
  if not found then return null; end if;
  update public.sistema_telegram_publication_files set status='loading', lease=gen_random_uuid(),
    attempts=attempts+1, available_at=now()+interval '3 minutes'
    where notice_id=job.notice_id and position=job.position returning * into job;
  select jsonb_build_object('title',n.payload->>'task','version',to_jsonb(v)) into result
    from public.sistema_publication_telegram_notices n
    join public.sistema_zernio_publications p on p.id=n.publication_id
    join public.sistema_assets a on a.task_id=p.task_id and a.project_id=p.project_id and a.id=job.asset_id
    cross join lateral (
      select av.storage_path,av.file_url,av.file_type,av.file_size,av.original_filename,av.drive_file_id
      from public.sistema_asset_versions av where av.asset_id=a.id and av.created_at<=p.created_at
      order by av.version_number desc limit 1
    ) v
    where n.id=job.notice_id and n.status='sent' and n.platform='instagram'
      and n.account_id='6a8799a077555aae01d70da1' and p.project_id='b7b89fb5-82e9-4dc8-9965-39254251c0fc'
      and p.asset_ids[job.position]=a.id and not coalesce(a.access_revoked,false)
      and exists (select 1 from jsonb_array_elements(p.platform_results) x
        where x->>'platform'='instagram' and x->>'status'='published'
          and coalesce(x->'accountId'->>'_id',x->'accountId'->>'id',x->>'accountId')=n.account_id);
  return to_jsonb(job) || coalesce(result,'{}'::jsonb);
end;
$$;
revoke all on function public.claim_telegram_publication_file() from public,anon,authenticated;
grant execute on function public.claim_telegram_publication_file() to service_role;
