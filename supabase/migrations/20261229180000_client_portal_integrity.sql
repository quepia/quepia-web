-- Integridad de entregas y portal del cliente:
--  · una versión nueva vuelve a revisión y no hereda aprobación ni calificación;
--  · un único criterio de vigencia y permisos para el portal;
--  · decidir y calificar son operaciones separadas y verifican la versión;
--  · las entregas se registran por versión y destinatario;
--  · las referencias internas no se muestran al cliente.
-- Es aditiva: las firmas públicas existentes se conservan.

alter table public.sistema_assets
  add column if not exists is_reference boolean not null default false;
comment on column public.sistema_assets.is_reference is
  'Material interno de referencia: no se muestra ni se entrega al cliente.';

alter table public.sistema_approval_log
  add column if not exists version_number integer;

alter table public.sistema_client_notification_schedules
  add column if not exists version_ids uuid[];

create table if not exists public.sistema_asset_deliveries (
  id uuid primary key default gen_random_uuid(),
  asset_version_id uuid not null references public.sistema_asset_versions(id) on delete cascade,
  client_access_id uuid not null references public.sistema_client_access(id) on delete cascade,
  channel text not null default 'email' check (channel in ('email')),
  status text not null check (status in ('sending', 'sent', 'failed')),
  recipient text not null,
  error text,
  created_by uuid references public.sistema_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (asset_version_id, client_access_id, channel)
);
create index if not exists sistema_asset_deliveries_access_idx
  on public.sistema_asset_deliveries (client_access_id);
create index if not exists sistema_asset_deliveries_created_by_idx
  on public.sistema_asset_deliveries (created_by);
-- Sin políticas: solo la usa el servidor.
alter table public.sistema_asset_deliveries enable row level security;
revoke all on public.sistema_asset_deliveries from public, anon, authenticated;
grant all on public.sistema_asset_deliveries to service_role;

create or replace function public.log_approval_change()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if old.approval_status is distinct from new.approval_status then
    insert into sistema_approval_log (asset_id, from_status, to_status, changed_by, client_name, note, version_number)
    values (
      new.id,
      old.approval_status,
      new.approval_status,
      auth.uid(),
      coalesce(
        nullif(current_setting('sistema.approval_client', true), ''),
        nullif(current_setting('request.headers', true), '')::json ->> 'x-client-name'
      ),
      nullif(current_setting('sistema.approval_note', true), ''),
      new.current_version
    );

    if new.approval_status = 'changes_requested' then
      new.iteration_count = old.iteration_count + 1;
    end if;
  end if;
  return new;
end;
$function$;

-- Registrar la versión, mover el puntero y reiniciar la revisión en una sola transacción.
create or replace function public.sistema_apply_new_asset_version()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if new.version_number > 1 then
    perform set_config('sistema.approval_note', 'Nueva versión v' || new.version_number, true);
    update sistema_assets
    set current_version = new.version_number,
        approval_status = 'pending_review',
        client_rating = null
    where id = new.asset_id
      and coalesce(current_version, 0) < new.version_number;
    perform set_config('sistema.approval_note', '', true);
  end if;
  return null;
end;
$function$;
revoke all on function public.sistema_apply_new_asset_version() from public, anon, authenticated;

drop trigger if exists sistema_apply_new_asset_version on public.sistema_asset_versions;
create trigger sistema_apply_new_asset_version
  after insert on public.sistema_asset_versions
  for each row execute function public.sistema_apply_new_asset_version();

-- Un acceso vale si el enlace existe y no venció; una sesión, además, si no venció la sesión.
create or replace function public._resolve_client_token(p_token text)
returns sistema_client_access
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
  v_session uuid;
begin
  select * into access_record
  from sistema_client_access
  where access_token = p_token
    and (expires_at is null or expires_at > now());
  if found then
    return access_record;
  end if;

  if p_token ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select a.* into access_record
    from sistema_client_sessions s
    join sistema_client_access a on a.id = s.client_access_id
    where s.id = p_token::uuid
      and s.expires_at > now()
      and (a.expires_at is null or a.expires_at > now());
    if found then
      v_session := p_token::uuid;
      update sistema_client_sessions set last_accessed_at = now() where id = v_session;
      return access_record;
    end if;
  end if;

  return null;
end;
$function$;
revoke all on function public._resolve_client_token(text) from public, anon, authenticated;
grant execute on function public._resolve_client_token(text) to service_role;

create or replace function public._client_portal_payload(p_access sistema_client_access)
returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  project_json json;
  events_json json;
  tasks_json json;
begin
  update sistema_client_access set last_accessed = now() where id = p_access.id;

  select json_build_object('id', p.id, 'nombre', p.nombre, 'color', p.color,
    'owner_id', p.owner_id, 'icon', p.icon, 'logo_url', p.logo_url)
  into project_json
  from sistema_projects p
  where p.id = p_access.project_id;

  if project_json is null then
    return json_build_object('error', 'Project not found');
  end if;

  if p_access.can_view_calendar then
    select json_agg(json_build_object(
      'id', e.id, 'titulo', e.titulo, 'descripcion', e.descripcion, 'tipo', e.tipo,
      'fecha_inicio', e.fecha_inicio, 'fecha_fin', e.fecha_fin,
      'todo_el_dia', e.todo_el_dia, 'color', e.color,
      'comments', (
        select coalesce(json_agg(json_build_object(
          'id', c.id, 'content', c.content, 'created_at', c.created_at,
          'author_name', c.author_name, 'is_client', c.is_client
        ) order by c.created_at), '[]'::json)
        from sistema_calendar_comments c
        where c.event_id = e.id
      )
    )) into events_json
    from sistema_calendar_events e
    where e.project_id = p_access.project_id;
  end if;

  if p_access.can_view_tasks then
    select json_agg(json_build_object(
      'id', t.id, 'titulo', t.titulo, 'descripcion', t.descripcion,
      'social_copy', t.social_copy, 'column', c.nombre, 'priority', t.priority,
      'due_date', t.due_date, 'completed', t.completed,
      'assets', (
        select coalesce(json_agg(json_build_object(
          'id', a.id, 'nombre', a.nombre, 'asset_type', a.asset_type,
          'group_id', a.group_id, 'group_order', a.group_order,
          'approval_status', a.approval_status, 'client_rating', a.client_rating,
          'access_revoked', a.access_revoked, 'asset_created_at', a.created_at,
          'version_created_at', v.created_at, 'current_version_id', v.id,
          'file_url', v.file_url, 'file_type', v.file_type, 'file_size', v.file_size,
          'storage_path', v.storage_path, 'thumbnail_path', v.thumbnail_path,
          'preview_path', v.preview_path, 'original_filename', v.original_filename,
          'version_number', v.version_number,
          'annotations', (
            select coalesce(json_agg(json_build_object(
              'id', ann.id, 'asset_version_id', ann.asset_version_id,
              'x_percent', ann.x_percent, 'y_percent', ann.y_percent, 'contenido', ann.contenido,
              -- Nombres anteriores, por páginas que quedaron abiertas.
              'x', ann.x_percent, 'y', ann.y_percent, 'content', ann.contenido,
              'feedback_type', ann.feedback_type, 'author_name', ann.author_name,
              'created_at', ann.created_at, 'resolved', ann.resolved
            ) order by ann.created_at), '[]'::json)
            from sistema_annotations ann
            where ann.asset_version_id = v.id
          )
        ) order by a.group_order, a.created_at), '[]'::json)
        from sistema_assets a
        join sistema_asset_versions v
          on v.asset_id = a.id and v.version_number = a.current_version
        where a.task_id = t.id
          and not a.is_reference
          and a.access_revoked is not true
      )
    )) into tasks_json
    from sistema_tasks t
    left join sistema_columns c on c.id = t.column_id
    where t.project_id = p_access.project_id;
  end if;

  return json_build_object(
    'project', project_json,
    'client', json_build_object(
      'id', p_access.id, 'nombre', p_access.nombre,
      'can_view_calendar', p_access.can_view_calendar,
      'can_view_tasks', p_access.can_view_tasks,
      'can_comment', p_access.can_comment
    ),
    'calendar_events', coalesce(events_json, '[]'::json),
    'tasks', coalesce(tasks_json, '[]'::json)
  );
end;
$function$;
revoke all on function public._client_portal_payload(sistema_client_access) from public, anon, authenticated;
grant execute on function public._client_portal_payload(sistema_client_access) to service_role;

create or replace function public.get_client_project_data(token text)
returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
begin
  access_record := _resolve_client_token(token);
  if access_record.id is null then
    return json_build_object('error', 'Invalid or expired token');
  end if;
  return _client_portal_payload(access_record);
end;
$function$;

create or replace function public.get_client_project_data_v2(p_session_token text)
returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
begin
  access_record := _resolve_client_token(p_session_token);
  if access_record.id is null then
    return json_build_object('error', 'Session invalid or expired');
  end if;
  return _client_portal_payload(access_record);
end;
$function$;

-- La decisión se toma sobre la versión y el estado que el cliente tenía a la vista.
create or replace function public.client_decide_asset(
  p_token text, p_asset_id uuid, p_version_id uuid, p_status text, p_expected_status text
) returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
  asset_record sistema_assets%rowtype;
  v_current uuid;
begin
  if p_status is null or p_status not in ('approved_final', 'changes_requested') then
    return json_build_object('error', 'Esa decisión no es válida.');
  end if;

  access_record := _resolve_client_token(p_token);
  if access_record.id is null or access_record.can_view_tasks is not true then
    return json_build_object('error', 'Tu acceso venció o no permite revisar entregas.');
  end if;

  select * into asset_record from sistema_assets
  where id = p_asset_id
    and project_id = access_record.project_id
    and access_revoked is not true
    and not is_reference
  for update;
  if not found then
    return json_build_object('error', 'Esta pieza ya no está disponible.');
  end if;

  select id into v_current from sistema_asset_versions
  where asset_id = asset_record.id and version_number = asset_record.current_version;
  if v_current is distinct from p_version_id then
    return json_build_object('error', 'El equipo subió una versión nueva. Revisala antes de decidir.', 'stale', true);
  end if;

  if asset_record.approval_status = p_status then
    return json_build_object('success', true, 'changed', false, 'status', p_status);
  end if;
  if asset_record.approval_status = 'published' then
    return json_build_object('error', 'Esta pieza ya está publicada.', 'stale', true);
  end if;
  if asset_record.approval_status is distinct from p_expected_status then
    return json_build_object('error', 'Otra persona cambió el estado de esta pieza. Actualizamos la vista para que lo veas.', 'stale', true);
  end if;

  perform set_config('sistema.approval_client', coalesce(nullif(access_record.nombre, ''), 'Cliente'), true);
  update sistema_assets set approval_status = p_status where id = asset_record.id;
  perform set_config('sistema.approval_client', '', true);

  return json_build_object('success', true, 'changed', true, 'status', p_status);
end;
$function$;

create or replace function public.client_rate_asset(
  p_token text, p_asset_id uuid, p_version_id uuid, p_rating integer
) returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
begin
  if p_rating is null or p_rating not between 1 and 5 then
    return json_build_object('error', 'La calificación tiene que ir de 1 a 5.');
  end if;
  access_record := _resolve_client_token(p_token);
  if access_record.id is null or access_record.can_view_tasks is not true then
    return json_build_object('error', 'Tu acceso venció o no permite revisar entregas.');
  end if;
  update sistema_assets a set client_rating = p_rating
  from sistema_asset_versions v
  where a.id = p_asset_id
    and a.project_id = access_record.project_id
    and a.access_revoked is not true
    and not a.is_reference
    and v.id = p_version_id
    and v.asset_id = a.id
    and v.version_number = a.current_version;
  if not found then
    return json_build_object('error', 'El equipo subió una versión nueva o retiró esta pieza.', 'stale', true);
  end if;
  return json_build_object('success', true);
end;
$function$;

revoke all on function public.client_decide_asset(text, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.client_rate_asset(text, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.client_decide_asset(text, uuid, uuid, text, text) to service_role;
grant execute on function public.client_rate_asset(text, uuid, uuid, integer) to service_role;

-- Firma anterior: la siguen usando las páginas abiertas antes de publicar esta versión.
create or replace function public.public_update_asset_status(
  token text, asset_id uuid, status text, rating integer default null::integer
) returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
begin
  access_record := _resolve_client_token(token);
  if access_record.id is null or access_record.can_view_tasks is not true then
    return json_build_object('error', 'Invalid or expired token');
  end if;
  if rating is null and (status is null or status not in ('approved_final', 'changes_requested')) then
    return json_build_object('error', 'Invalid status');
  end if;

  -- Calificar no toca el estado: el navegador puede tener uno viejo.
  update sistema_assets a
  set approval_status = case when rating is null then status else a.approval_status end,
      client_rating = coalesce(rating, a.client_rating)
  where a.id = asset_id
    and a.project_id = access_record.project_id
    and a.access_revoked is not true
    and not a.is_reference
    and (rating is not null or a.approval_status <> 'published');
  if not found then
    return json_build_object('error', 'Asset not found or access denied');
  end if;
  return json_build_object('success', true);
end;
$function$;

create or replace function public.public_add_asset_annotation(
  token text, asset_version_id uuid, x_percent numeric, y_percent numeric, content text,
  feedback_type text default 'correction_minor'::text, author_name text default 'Client'::text
) returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  access_record sistema_client_access%rowtype;
  new_id uuid;
begin
  access_record := _resolve_client_token(token);
  if access_record.id is null then
    return json_build_object('error', 'Invalid or expired token');
  end if;
  if access_record.can_view_tasks is not true or access_record.can_comment is not true then
    return json_build_object('error', 'Tu acceso no permite dejar comentarios.');
  end if;
  if btrim(coalesce(content, '')) = '' then
    return json_build_object('error', 'La nota está vacía.');
  end if;

  perform 1
  from sistema_asset_versions av
  join sistema_assets a on a.id = av.asset_id
  where av.id = $2
    and a.project_id = access_record.project_id
    and a.access_revoked is not true
    and not a.is_reference;
  if not found then
    return json_build_object('error', 'Asset version not found or access denied');
  end if;

  insert into sistema_annotations
    (asset_version_id, x_percent, y_percent, feedback_type, contenido, author_name, created_at)
  values ($2, $3, $4, $6, $5, $7, now())
  returning id into new_id;

  return json_build_object('success', true, 'id', new_id);
end;
$function$;

-- Orden y nombre de un carrusel: todo el grupo o nada. Respetan los permisos de quien llama.
create or replace function public.sistema_reorder_carousel(p_group_id uuid, p_asset_ids uuid[])
returns integer
language plpgsql
security invoker
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_updated integer;
begin
  update sistema_assets a
  set group_order = o.position - 1
  from unnest(p_asset_ids) with ordinality as o(id, position)
  where a.id = o.id and a.group_id = p_group_id;
  get diagnostics v_updated = row_count;
  if v_updated <> coalesce(array_length(p_asset_ids, 1), 0)
     or v_updated <> (select count(*) from sistema_assets where group_id = p_group_id) then
    raise exception 'El carrusel cambió mientras lo ordenabas.' using errcode = '40001';
  end if;
  return v_updated;
end;
$function$;

create or replace function public.sistema_rename_carousel(p_group_id uuid, p_name text)
returns integer
language plpgsql
security invoker
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_updated integer;
  v_total integer;
begin
  select count(*) into v_total from sistema_assets where group_id = p_group_id;
  update sistema_assets a
  set nombre = btrim(p_name) || ' (' || o.position || '/' || v_total || ')'
  from (
    select id, row_number() over (order by group_order, created_at) as position
    from sistema_assets where group_id = p_group_id
  ) o
  where a.id = o.id;
  get diagnostics v_updated = row_count;
  if v_updated = 0 or v_updated <> v_total then
    raise exception 'No tenés permiso para cambiar este carrusel.' using errcode = '42501';
  end if;
  return v_updated;
end;
$function$;
revoke all on function public.sistema_reorder_carousel(uuid, uuid[]) from public, anon;
revoke all on function public.sistema_rename_carousel(uuid, text) from public, anon;
grant execute on function public.sistema_reorder_carousel(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.sistema_rename_carousel(uuid, text) to authenticated, service_role;
