-- Procesamiento social cada 10 minutos desde la propia base.
--
-- Causa: el plan Hobby de Vercel solo admite crons diarios y GitHub no respeta
-- «cada 10 minutos» en sus programaciones (corría cada 4 a 11 horas). pg_cron sí
-- es puntual y no tiene costo. GitHub queda como respaldo.
--
-- El disparador usa un secreto propio, generado y guardado cifrado en Vault: no
-- hace falta copiar CRON_SECRET a la base ni aparece en ningún archivo.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Supabase instala pg_net con permisos propios sobre su esquema (el dueño es
-- supabase_admin). No queda expuesto: la API solo publica public y graphql_public.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'social_tick_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'social_tick_token',
      'Disparador interno del procesamiento social'
    );
  end if;
end
$$;

create or replace function private.social_tick()
returns bigint
language plpgsql
security definer
set search_path to ''
as $function$
declare
  token text;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'social_tick_token';
  if token is null then
    raise exception 'Falta el secreto social_tick_token';
  end if;
  return net.http_post(
    url := 'https://quepia.com/api/internal/social/process',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || token),
    timeout_milliseconds := 150000
  );
end
$function$;
revoke all on function private.social_tick() from public, anon, authenticated, service_role;

create or replace function public.social_verify_tick_token(p_token text)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce((
    select extensions.digest(decrypted_secret, 'sha256') = extensions.digest(p_token, 'sha256')
    from vault.decrypted_secrets
    where name = 'social_tick_token'
  ), false)
$function$;
revoke all on function public.social_verify_tick_token(text) from public, anon, authenticated;
grant execute on function public.social_verify_tick_token(text) to service_role;

-- Una publicación programada para dentro de varios días no cambia sola: alcanza
-- con revisarla cada hora. Las que están por salir siguen revisándose seguido.
create or replace function public.social_publications_needing_reconciliation(p_limit integer default 50)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  SELECT private.social_ok(
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', candidate.id,
          'zernio_post_id', candidate.zernio_post_id,
          'project_id', candidate.project_id,
          'task_id', candidate.task_id,
          'status', candidate.status,
          'scheduled_for', candidate.scheduled_for,
          'last_verified_at', candidate.last_verified_at
        )
        ORDER BY candidate.last_sync_attempt_at ASC NULLS FIRST, candidate.scheduled_for ASC NULLS LAST
      ),
      '[]'::JSONB
    )
  )
  FROM (
    SELECT
      pub.id,
      pub.zernio_post_id,
      pub.project_id,
      pub.task_id,
      pub.status,
      pub.scheduled_for,
      pub.last_verified_at,
      pub.last_sync_attempt_at
    FROM public.sistema_zernio_publications AS pub
    WHERE pub.zernio_post_id IS NOT NULL
      AND (
        pub.status IN ('preparing', 'scheduled', 'publishing', 'partial')
        OR EXISTS (
          SELECT 1
          FROM public.sistema_task_publication_targets AS target
          WHERE target.publication_id = pub.id
            AND target.is_active_attempt
            AND target.status IN ('scheduled', 'unverifiable')
        )
      )
      AND (
        pub.last_sync_attempt_at IS NULL
        OR pub.last_sync_attempt_at < now() - CASE
          WHEN pub.status = 'scheduled' AND pub.scheduled_for > now() + interval '30 minutes' THEN interval '55 minutes'
          ELSE interval '5 minutes'
        END
        OR (pub.scheduled_for IS NOT NULL AND pub.scheduled_for <= now() + interval '30 minutes'
          AND (pub.last_verified_at IS NULL OR pub.last_verified_at < pub.scheduled_for + interval '5 minutes'))
      )
    ORDER BY pub.last_sync_attempt_at ASC NULLS FIRST, pub.scheduled_for ASC NULLS LAST
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100))
  ) AS candidate;
$function$;

-- Al confirmarse una publicación, sus piezas quedan «Publicadas» venga la
-- confirmación de donde venga (aviso de Zernio, revisión programada o pantalla).
create or replace function private.mark_published_assets()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update public.sistema_assets
  set approval_status = 'published'
  where id = any(new.asset_ids)
    and approval_status is distinct from 'published';
  return null;
end
$function$;
revoke all on function private.mark_published_assets() from public, anon, authenticated;

create or replace trigger trg_mark_published_assets
  after update of status on public.sistema_zernio_publications
  for each row
  when (new.status = 'published' and old.status is distinct from 'published')
  execute function private.mark_published_assets();

-- cron.schedule con nombre reemplaza la programación si ya existe.
select cron.schedule('social-process', '*/10 * * * *', 'select private.social_tick()');
