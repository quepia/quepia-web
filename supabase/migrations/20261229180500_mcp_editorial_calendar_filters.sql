-- Calendario editorial, «sin fecha» y eventos (auditoría del MCP, 29/12/2026).
--
-- - Se filtra antes de armar tarjetas y se arma sólo la página pedida.
-- - Una única definición de fecha editorial (`editorial_card_dates`), con el
--   estado efectivo de cada destino.
-- - La misma fecha cumple los dos extremos del período, y el mismo destino
--   cumple red y estado.
-- - «Sin fecha» trae piezas publicables, informa lo excluido y tiene página
--   siguiente.
-- - Vacío (`sin_asignar`, `sin_cargar`) deja de llamarse `desconocido`, que
--   queda para lo que no se pudo comprobar.
--
-- Sólo reemplaza funciones: no modifica datos ni tablas.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Estado efectivo, destinos y fechas de una tarjeta
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.editorial_target_effective_state(
  p_target public.sistema_task_publication_targets,
  p_account public.sistema_zernio_accounts,
  OUT status TEXT,
  OUT reason TEXT,
  OUT is_stale BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_target_effective_state$
DECLARE
  account_inactive BOOLEAN := false;
BEGIN
  status := p_target.status;
  reason := p_target.unverifiable_reason;
  is_stale := false;

  IF p_account.id IS NOT NULL THEN
    account_inactive := COALESCE(p_account.provider_removed_at IS NOT NULL, false)
      OR NOT COALESCE(p_account.is_active, true)
      OR COALESCE(p_account.needs_reconnection, false);
  END IF;

  IF status = 'scheduled' THEN
    IF p_target.scheduled_for IS NOT NULL
      AND p_target.scheduled_for < now() - interval '15 minutes'
      AND (
        p_target.last_verified_at IS NULL
        OR p_target.last_verified_at < p_target.scheduled_for + interval '5 minutes'
      )
    THEN
      status := 'unverifiable';
      reason := 'stale_sync_past_scheduled_time';
      is_stale := true;
    ELSIF account_inactive THEN
      status := 'unverifiable';
      reason := 'account_without_active_coverage';
    END IF;
  ELSIF status IN ('unscheduled', 'unverifiable') AND account_inactive THEN
    status := 'unverifiable';
    reason := COALESCE(reason, 'account_without_active_coverage');
  END IF;
END
$editorial_target_effective_state$;

CREATE OR REPLACE FUNCTION private.editorial_live_target_view(
  p_target public.sistema_task_publication_targets,
  p_account public.sistema_zernio_accounts,
  p_tz TEXT,
  p_include_social BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_live_target_view$
DECLARE
  effective_status TEXT;
  effective_reason TEXT;
  is_stale BOOLEAN;
  account_label TEXT;
BEGIN
  IF p_account.id IS NOT NULL THEN
    account_label := COALESCE(
      NULLIF(p_account.display_name, ''),
      NULLIF('@' || NULLIF(p_account.username, ''), '@'),
      p_account.zernio_account_id
    );
  ELSE
    account_label := p_target.provider_account_id;
  END IF;

  SELECT state.status, state.reason, state.is_stale
  INTO effective_status, effective_reason, is_stale
  FROM private.editorial_target_effective_state(p_target, p_account) AS state;

  RETURN jsonb_build_object(
    'target_id', p_target.id,
    'is_virtual_coverage', false,
    'account_id', CASE WHEN p_include_social THEN p_target.account_id ELSE NULL END,
    'provider_account_id', CASE
      WHEN p_include_social THEN p_target.provider_account_id
      WHEN p_target.provider_account_id IS NOT NULL THEN 'desconocido'
      ELSE NULL
    END,
    'account_label', CASE
      WHEN p_include_social THEN COALESCE(NULLIF(account_label, ''), 'desconocido')
      ELSE 'desconocido'
    END,
    'account_username', CASE
      WHEN p_include_social THEN NULLIF(p_account.username, '')
      ELSE 'desconocido'
    END,
    'platform', p_target.platform,
    'replication_mode', p_target.replication_mode,
    'publication_id', CASE WHEN p_include_social THEN p_target.publication_id ELSE NULL END,
    'social_post_id', CASE WHEN p_include_social THEN p_target.social_post_id ELSE NULL END,
    'status', effective_status,
    'persisted_status', p_target.status,
    'raw_provider_status', p_target.raw_provider_status,
    'unverifiable_reason', effective_reason,
    'is_stale_sync', is_stale,
    'evidence_type', p_target.evidence_type,
    'planned_publish_at', p_target.planned_publish_at,
    'planned_publish_local', private.editorial_format_local(p_target.planned_publish_at, p_tz),
    'scheduled_for', CASE WHEN effective_status IN ('scheduled', 'published', 'unverifiable', 'failed') THEN p_target.scheduled_for ELSE NULL END,
    'scheduled_for_local', CASE WHEN effective_status IN ('scheduled', 'published', 'unverifiable', 'failed') THEN private.editorial_format_local(p_target.scheduled_for, p_tz) ELSE NULL END,
    'published_at', CASE WHEN effective_status = 'published' THEN p_target.published_at ELSE NULL END,
    'published_at_local', CASE WHEN effective_status = 'published' THEN private.editorial_format_local(p_target.published_at, p_tz) ELSE NULL END,
    'public_url', CASE
      WHEN NOT p_include_social AND p_target.public_url IS NOT NULL THEN 'desconocido'
      ELSE p_target.public_url
    END,
    'zernio_post_id', CASE
      WHEN NOT p_include_social AND p_target.zernio_post_id IS NOT NULL THEN 'desconocido'
      ELSE p_target.zernio_post_id
    END,
    'platform_post_id', CASE
      WHEN NOT p_include_social AND p_target.platform_post_id IS NOT NULL THEN 'desconocido'
      ELSE p_target.platform_post_id
    END,
    'error_code', CASE
      WHEN effective_status <> 'failed' THEN NULL
      WHEN p_include_social THEN p_target.error_code
      ELSE 'desconocido'
    END,
    'error_message', CASE
      WHEN effective_status <> 'failed' THEN NULL
      WHEN p_include_social THEN p_target.error_message
      ELSE 'desconocido'
    END,
    'provider_event_at', p_target.provider_event_at,
    'last_verified_at', p_target.last_verified_at,
    'last_sync_attempt_at', p_target.last_sync_attempt_at,
    'last_sync_error', CASE WHEN p_include_social THEN p_target.last_sync_error ELSE NULL END,
    'deleted_detected_at', p_target.deleted_detected_at,
    'social_access_restricted', NOT p_include_social
  );
END
$editorial_live_target_view$;

-- Tipos de fecha que cuentan como salida. El vencimiento interno no es uno.
CREATE OR REPLACE FUNCTION private.editorial_publication_date_kinds()
RETURNS TEXT[]
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_publication_date_kinds$
  SELECT ARRAY[
    'actual_published',
    'published_schedule',
    'confirmed_scheduled',
    'provider_schedule',
    'target_planned_publish',
    'planned_publish',
    'calendar_event'
  ]::TEXT[];
$editorial_publication_date_kinds$;

-- Todas las fechas de una tarjeta. La usan el calendario y «sin fecha», así una
-- pieza está siempre en uno de los dos.
--   published_schedule: publicación confirmada sin hora informada por el
--     proveedor; se ubica por su horario programado y se marca como no exacta.
--   provider_schedule: horario registrado que hoy no está confirmado (fallida o
--     sin verificar). Un destino `unscheduled` (borrador o cancelado) no aporta
--     su horario viejo.
CREATE OR REPLACE FUNCTION private.editorial_card_dates(p_task_id UUID)
RETURNS TABLE (kind TEXT, at TIMESTAMPTZ, target_id UUID, platform TEXT, precedence INTEGER)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_card_dates$
  WITH dests AS (
    SELECT
      target.id,
      lower(target.platform) AS platform,
      target.planned_publish_at,
      target.scheduled_for,
      target.published_at,
      state.status
    FROM public.sistema_task_publication_targets AS target
    LEFT JOIN public.sistema_zernio_accounts AS account ON account.id = target.account_id
    CROSS JOIN LATERAL private.editorial_target_effective_state(target, account) AS state
    WHERE target.task_id = p_task_id
      AND target.is_active_attempt
  ),
  dates AS (
    SELECT 'actual_published' AS kind, d.published_at AS at, d.id AS target_id, d.platform, 1 AS precedence
    FROM dests AS d
    WHERE d.status = 'published'
    UNION ALL
    SELECT 'published_schedule', d.scheduled_for, d.id, d.platform, 2
    FROM dests AS d
    WHERE d.status = 'published' AND d.published_at IS NULL
    UNION ALL
    SELECT 'confirmed_scheduled', d.scheduled_for, d.id, d.platform, 3
    FROM dests AS d
    WHERE d.status = 'scheduled'
    UNION ALL
    SELECT 'provider_schedule', d.scheduled_for, d.id, d.platform, 4
    FROM dests AS d
    WHERE d.status IN ('failed', 'unverifiable')
    UNION ALL
    SELECT 'target_planned_publish', d.planned_publish_at, d.id, d.platform, 5
    FROM dests AS d
    UNION ALL
    SELECT 'planned_publish', task.planned_publish_at, NULL, NULL, 6
    FROM public.sistema_tasks AS task
    WHERE task.id = p_task_id
    UNION ALL
    SELECT 'calendar_event', ev.fecha_inicio, NULL, NULL, 7
    FROM public.sistema_calendar_events AS ev
    WHERE ev.task_id = p_task_id AND ev.tipo = 'publicacion'
    UNION ALL
    SELECT 'internal_due', task.deadline, NULL, NULL, 8
    FROM public.sistema_tasks AS task
    WHERE task.id = p_task_id
  )
  SELECT dates.kind, dates.at, dates.target_id, dates.platform, dates.precedence
  FROM dates
  WHERE dates.at IS NOT NULL;
$editorial_card_dates$;

-- Red y estado sobre el mismo destino, incluida la réplica de Facebook que la
-- tarjeta deduce (sin registro propio). `partial` y las trabas de la tarjeta
-- son del conjunto: con ellos alcanza con que exista un destino en la red.
CREATE OR REPLACE FUNCTION private.editorial_card_filter_match(
  p_task_id UUID,
  p_project_id UUID,
  p_platform TEXT,
  p_status TEXT,
  OUT matches BOOLEAN,
  OUT target_ids UUID[]
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_card_filter_match$
  WITH own AS MATERIALIZED (
    SELECT target.id, lower(target.platform) AS platform, state.status
    FROM public.sistema_task_publication_targets AS target
    LEFT JOIN public.sistema_zernio_accounts AS account ON account.id = target.account_id
    CROSS JOIN LATERAL private.editorial_target_effective_state(target, account) AS state
    WHERE target.task_id = p_task_id
      AND target.is_active_attempt
  ),
  dests AS MATERIALIZED (
    SELECT own.id, own.platform, own.status FROM own
    UNION ALL
    SELECT NULL::UUID, 'facebook', 'unverifiable'
    FROM public.sistema_social_project_accounts AS spa
    JOIN public.sistema_zernio_accounts AS fb ON fb.id = spa.account_id
    WHERE spa.project_id = p_project_id
      AND spa.valid_to IS NULL
      AND lower(fb.platform) = 'facebook'
      AND EXISTS (SELECT 1 FROM own WHERE own.platform = 'instagram')
      AND NOT EXISTS (SELECT 1 FROM own WHERE own.platform = 'facebook')
  ),
  card AS (
    SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE d.status = 'published') AS published,
      p_status = 'needs_intervention' AND (
        EXISTS (
          SELECT 1 FROM public.sistema_assets AS asset
          WHERE asset.task_id = p_task_id
            AND NOT COALESCE(asset.access_revoked, false)
            AND asset.approval_status = 'changes_requested'
        )
        OR EXISTS (
          SELECT 1
          FROM public.sistema_task_dependencies AS dep
          JOIN public.sistema_tasks AS blocker ON blocker.id = dep.depends_on_id
          WHERE dep.task_id = p_task_id AND NOT COALESCE(blocker.completed, false)
        )
      ) AS blocked
    FROM dests AS d
  ),
  hits AS (
    SELECT d.id
    FROM dests AS d
    CROSS JOIN card
    WHERE (p_platform IS NULL OR d.platform = p_platform)
      AND CASE
        WHEN p_status IS NULL THEN true
        WHEN p_status = 'partial' THEN card.published > 0 AND card.published < card.total
        WHEN p_status = 'needs_intervention' THEN card.blocked OR d.status IN ('failed', 'unverifiable')
        ELSE d.status = p_status
      END
  )
  SELECT
    EXISTS (SELECT 1 FROM hits)
      -- Sin destinos la tarjeta está sin programar, y puede tener trabas.
      OR (
        p_platform IS NULL
        AND card.total = 0
        AND (COALESCE(p_status, 'unscheduled') = 'unscheduled' OR card.blocked)
      ),
    ARRAY(SELECT hits.id FROM hits WHERE hits.id IS NOT NULL)
  FROM card;
$editorial_card_filter_match$;

-- ---------------------------------------------------------------------------
-- 2. Qué tarjeta es una pieza
-- ---------------------------------------------------------------------------

-- Suma las columnas «por grabar» y «por subirse», y nunca devuelve NULL.
CREATE OR REPLACE FUNCTION private.editorial_is_card_editorial(
  p_task public.sistema_tasks
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_is_card_editorial$
  SELECT COALESCE(
    p_task.planned_publish_at IS NOT NULL
    OR NULLIF(BTRIM(p_task.social_copy), '') IS NOT NULL
    OR lower(COALESCE(p_task.task_type, '')) IN (
      'social', 'post', 'reel', 'carousel', 'story', 'video', 'contenido', 'graphic', 'flyer'
    )
    OR jsonb_typeof(p_task.type_metadata -> 'story') = 'object'
    OR EXISTS (
      SELECT 1
      FROM unnest(COALESCE(p_task.labels, '{}'::TEXT[])) AS lbl
      WHERE lbl ~* '(editorial|social|redes|ig|instagram|fb|facebook|reel|carrusel|story|historia|post|contenido)'
    )
    OR EXISTS (
      SELECT 1
      FROM public.sistema_task_publication_targets AS target
      WHERE target.task_id = p_task.id
    )
    OR EXISTS (
      SELECT 1
      FROM public.sistema_zernio_publications AS pub
      WHERE pub.task_id = p_task.id
    )
    OR EXISTS (
      SELECT 1
      FROM public.sistema_assets AS asset
      WHERE asset.task_id = p_task.id
        AND NOT COALESCE(asset.access_revoked, false)
    )
    OR EXISTS (
      SELECT 1
      FROM public.sistema_calendar_events AS ev
      WHERE ev.task_id = p_task.id
        AND ev.tipo = 'publicacion'
    )
    OR EXISTS (
      SELECT 1
      FROM public.sistema_columns AS col
      WHERE col.id = p_task.column_id
        AND col.nombre ~* '(publicar|subir|grabar|grilla|contenido|redes|social|pauta|edici|dise|aprob|program|notific|reel|carrusel|historia|story|copy|feed|post)'
    ),
    false
  );
$editorial_is_card_editorial$;

-- Criterio de «sin fecha», en este orden:
--   1. Copy, destino o publicación cargados: es una pieza, esté donde esté.
--   2. Columna o título de backup, brief o trabajo realizado: informe interno.
--   3. Columna de ideas, referencias o inspiración, salvo que el título diga que
--      ya tiene guion: eso está en producción. Fuera de una columna de
--      producción, también por título o etiqueta.
--   4. Manual de marca o de identidad: entregable, no se publica.
--   5. Lo editorial, o un título que nombra un formato: pieza.
CREATE OR REPLACE FUNCTION private.editorial_card_class(p_task public.sistema_tasks)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_card_class$
DECLARE
  column_name TEXT;
  project_name TEXT;
  title TEXT := COALESCE(p_task.titulo, '');
  labels_text TEXT := array_to_string(COALESCE(p_task.labels, '{}'::TEXT[]), E'\n');
BEGIN
  IF NULLIF(BTRIM(p_task.social_copy), '') IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM public.sistema_task_publication_targets AS target
      WHERE target.task_id = p_task.id
    )
    OR EXISTS (
      SELECT 1 FROM public.sistema_zernio_publications AS pub
      WHERE pub.task_id = p_task.id
    )
  THEN
    RETURN 'piece';
  END IF;

  SELECT COALESCE(col.nombre, '') INTO column_name
  FROM public.sistema_columns AS col WHERE col.id = p_task.column_id;
  column_name := COALESCE(column_name, '');
  SELECT COALESCE(project.nombre, '') INTO project_name
  FROM public.sistema_projects AS project WHERE project.id = p_task.project_id;

  IF column_name ~* '\mbackups?\M' OR title ~* '^\W*(trabajos?\s+realizados?|brief)\M' THEN
    RETURN 'backup_or_brief';
  END IF;

  IF (
      column_name ~* '(\mideas?\M|\mreferencias?\M|\minspiraci)'
      AND title !~* '\mgui[oó]n(es)?\M'
    )
    OR (
      column_name !~* '(edici|grab|publicar|subir|notific|historia|program|esperando|guion|aprob)'
      AND (
        title ~* '^\W*(ideas?|referencias?|plantilla|inspiraci[oó]n)\M'
        OR labels_text ~* '(^|\n)\s*(ideas?|referencias?|plantillas?|inspiraci[oó]n)\s*(\n|$)'
      )
    )
  THEN
    RETURN 'idea_or_reference';
  END IF;

  IF concat_ws(E'\n', project_name, title, labels_text) ~* '\mmanual de (marca|identidad)\M' THEN
    RETURN 'brand_manual';
  END IF;

  IF private.editorial_is_card_editorial(p_task)
    OR title ~* '\m(reel|carrusel|historia|posteo|placa)\M'
  THEN
    RETURN 'piece';
  END IF;

  RETURN 'other_task';
END
$editorial_card_class$;

-- ---------------------------------------------------------------------------
-- 3. Armado de la tarjeta
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.editorial_build_card(
  p_task_id UUID,
  p_include_social BOOLEAN,
  p_project_tz TEXT,
  p_include_suggestions BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_build_card$
DECLARE
  task_row public.sistema_tasks%ROWTYPE;
  project_row public.sistema_projects%ROWTYPE;
  col_row public.sistema_columns%ROWTYPE;
  assignee_row public.sistema_users%ROWTYPE;
  project_tz TEXT;
  cal_pub_at TIMESTAMPTZ;
  asset_total INTEGER := 0;
  asset_approved INTEGER := 0;
  asset_changes_req INTEGER := 0;
  latest_version_count INTEGER := 0;
  latest_notified_at TIMESTAMPTZ;
  derived_asset_type TEXT;
  -- 'sin_archivos' es un dato comprobado (no hay archivos cargados en Quepia);
  -- 'desconocido' queda para lo que no se pudo comprobar.
  approval_status_value TEXT := 'sin_archivos';
  files_status_value TEXT := 'sin_archivos';
  effective_copy TEXT;
  copy_source TEXT := 'none';
  format_value TEXT := 'sin_definir';
  targets_json JSONB := '[]'::JSONB;
  virtual_fb_json JSONB := '[]'::JSONB;
  combined_targets JSONB := '[]'::JSONB;
  has_ig_target BOOLEAN := false;
  has_fb_target BOOLEAN := false;
  confirmed_sched_at TIMESTAMPTZ;
  actual_pub_at TIMESTAMPTZ;
  pub_status_counts RECORD;
  overall_status TEXT := 'unscheduled';
  has_open_blockers BOOLEAN := false;
  intervention_reasons TEXT[] := '{}';
  t_item JSONB;
  suggestions_json JSONB := '[]'::JSONB;
BEGIN
  SELECT task.* INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT project.* INTO project_row
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;
  project_tz := COALESCE(p_project_tz, private.editorial_effective_timezone(project_row.timezone));

  SELECT col.* INTO col_row
  FROM public.sistema_columns AS col
  WHERE col.id = task_row.column_id;

  IF task_row.assignee_id IS NOT NULL THEN
    SELECT member.* INTO assignee_row
    FROM public.sistema_users AS member
    WHERE member.id = task_row.assignee_id;
  END IF;

  SELECT MIN(ev.fecha_inicio)
  INTO cal_pub_at
  FROM public.sistema_calendar_events AS ev
  WHERE ev.task_id = task_row.id
    AND ev.tipo = 'publicacion';

  -- Non-revoked system assets & latest versions (notified_at is treated purely
  -- as client notification metadata, never as publication evidence).
  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE asset.approval_status IN ('approved_final', 'published'))::INTEGER,
    COUNT(*) FILTER (WHERE asset.approval_status = 'changes_requested')::INTEGER,
    MAX(
      CASE
        WHEN asset.asset_type IN ('reel', 'carousel') THEN asset.asset_type
        ELSE NULL
      END
    )
  INTO asset_total, asset_approved, asset_changes_req, derived_asset_type
  FROM public.sistema_assets AS asset
  WHERE asset.task_id = task_row.id
    AND NOT COALESCE(asset.access_revoked, false);

  SELECT
    COUNT(*)::INTEGER,
    MAX(ver.notified_at)
  INTO latest_version_count, latest_notified_at
  FROM public.sistema_assets AS asset
  JOIN public.sistema_asset_versions AS ver
    ON ver.asset_id = asset.id
   AND ver.version_number = COALESCE(asset.current_version, 1)
  WHERE asset.task_id = task_row.id
    AND NOT COALESCE(asset.access_revoked, false);

  IF asset_total > 0 THEN
    IF asset_changes_req > 0 THEN
      approval_status_value := 'changes_requested';
      files_status_value := 'changes_requested';
    ELSIF asset_approved = asset_total THEN
      approval_status_value := 'approved_final';
      files_status_value := CASE
        WHEN latest_version_count >= asset_total THEN 'ready'
        ELSE 'desconocido'
      END;
    ELSE
      approval_status_value := 'pending_review';
      files_status_value := CASE
        WHEN latest_version_count > 0 THEN 'pending_review'
        ELSE 'desconocido'
      END;
    END IF;
  END IF;

  IF NULLIF(BTRIM(task_row.social_copy), '') IS NOT NULL THEN
    effective_copy := task_row.social_copy;
    copy_source := 'task_social_copy';
  ELSIF NULLIF(BTRIM(task_row.type_metadata -> 'story' ->> 'headline'), '') IS NOT NULL THEN
    effective_copy := task_row.type_metadata -> 'story' ->> 'headline';
    copy_source := 'story_metadata';
  ELSE
    SELECT pub.content INTO effective_copy
    FROM public.sistema_zernio_publications AS pub
    WHERE pub.task_id = task_row.id
      AND pub.status <> 'cancelled'
      AND NULLIF(BTRIM(pub.content), '') IS NOT NULL
    ORDER BY pub.updated_at DESC
    LIMIT 1;
    IF effective_copy IS NOT NULL THEN
      copy_source := 'zernio_publication';
    END IF;
  END IF;

  format_value := COALESCE(
    NULLIF(lower(BTRIM(task_row.task_type)), ''),
    CASE WHEN jsonb_typeof(task_row.type_metadata -> 'story') = 'object' THEN 'story' END,
    derived_asset_type,
    'sin_definir'
  );

  SELECT COALESCE(
    jsonb_agg(
      private.editorial_live_target_view(target, account, project_tz, p_include_social)
      ORDER BY lower(target.platform), COALESCE(target.provider_account_id, ''), target.created_at
    ),
    '[]'::JSONB
  )
  INTO targets_json
  FROM public.sistema_task_publication_targets AS target
  LEFT JOIN public.sistema_zernio_accounts AS account
    ON account.id = target.account_id
  WHERE target.task_id = task_row.id
    AND target.is_active_attempt;

  -- Check if card has active Instagram target while project has a linked Facebook
  -- account without an explicit provider target on the card (native Meta crosspost gap).
  SELECT
    BOOL_OR((elem ->> 'platform') = 'instagram'),
    BOOL_OR((elem ->> 'platform') = 'facebook')
  INTO has_ig_target, has_fb_target
  FROM jsonb_array_elements(targets_json) AS elem;

  IF COALESCE(has_ig_target, false) AND NOT COALESCE(has_fb_target, false) THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'target_id', NULL,
          'is_virtual_coverage', true,
          'account_id', CASE WHEN p_include_social THEN fb_acc.id ELSE NULL END,
          'provider_account_id', CASE WHEN p_include_social THEN fb_acc.zernio_account_id ELSE 'desconocido' END,
          'account_label', CASE
            WHEN p_include_social THEN COALESCE(NULLIF(fb_acc.display_name, ''), NULLIF('@' || NULLIF(fb_acc.username, ''), '@'), fb_acc.zernio_account_id)
            ELSE 'desconocido'
          END,
          'platform', 'facebook',
          'replication_mode', 'meta_native_crosspost',
          'status', 'unverifiable',
          'persisted_status', 'unverifiable',
          'unverifiable_reason', CASE
            WHEN fb_acc.provider_removed_at IS NOT NULL OR NOT COALESCE(fb_acc.is_active, true) OR COALESCE(fb_acc.needs_reconnection, false)
              THEN 'account_without_active_coverage'
            ELSE 'facebook_replication_not_verifiable_in_provider'
          END,
          'is_stale_sync', false,
          'evidence_type', 'none',
          'social_access_restricted', NOT p_include_social
        )
      ),
      '[]'::JSONB
    )
    INTO virtual_fb_json
    FROM public.sistema_social_project_accounts AS spa
    JOIN public.sistema_zernio_accounts AS fb_acc
      ON fb_acc.id = spa.account_id
    WHERE spa.project_id = task_row.project_id
      AND spa.valid_to IS NULL
      AND lower(fb_acc.platform) = 'facebook';
  END IF;

  combined_targets := targets_json || COALESCE(virtual_fb_json, '[]'::JSONB);

  SELECT
    COUNT(*)::INTEGER AS total_count,
    COUNT(*) FILTER (WHERE (elem ->> 'status') = 'published')::INTEGER AS pub_count,
    COUNT(*) FILTER (WHERE (elem ->> 'status') = 'failed')::INTEGER AS fail_count,
    COUNT(*) FILTER (WHERE (elem ->> 'status') = 'unverifiable')::INTEGER AS unverif_count,
    COUNT(*) FILTER (WHERE (elem ->> 'status') = 'scheduled')::INTEGER AS sched_count,
    COUNT(*) FILTER (WHERE (elem ->> 'status') = 'unscheduled')::INTEGER AS unsched_count,
    MIN((elem ->> 'scheduled_for')::TIMESTAMPTZ) FILTER (WHERE (elem ->> 'status') = 'scheduled') AS min_sched_at,
    MAX((elem ->> 'published_at')::TIMESTAMPTZ) FILTER (WHERE (elem ->> 'status') = 'published') AS max_pub_at
  INTO pub_status_counts
  FROM jsonb_array_elements(combined_targets) AS elem;

  confirmed_sched_at := pub_status_counts.min_sched_at;
  actual_pub_at := pub_status_counts.max_pub_at;

  -- Overall publication status derives strictly from active target evidence
  -- (never inferred from column names like "Notificado"/"Listo para publicar",
  -- task.completed, or asset.approval_status='published').
  IF COALESCE(pub_status_counts.total_count, 0) = 0 THEN
    overall_status := 'unscheduled';
  ELSIF pub_status_counts.pub_count = pub_status_counts.total_count THEN
    overall_status := 'published';
  ELSIF pub_status_counts.pub_count > 0 THEN
    overall_status := 'partial';
  ELSIF pub_status_counts.fail_count > 0 THEN
    overall_status := 'failed';
  ELSIF pub_status_counts.unverif_count > 0 THEN
    overall_status := 'unverifiable';
  ELSIF pub_status_counts.sched_count > 0 THEN
    overall_status := 'scheduled';
  ELSE
    overall_status := 'unscheduled';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.sistema_task_dependencies AS dep
    JOIN public.sistema_tasks AS blocker ON blocker.id = dep.depends_on_id
    WHERE dep.task_id = task_row.id
      AND NOT COALESCE(blocker.completed, false)
  ) INTO has_open_blockers;

  IF pub_status_counts.fail_count > 0 THEN
    intervention_reasons := array_append(intervention_reasons, 'target_failed');
  END IF;
  IF pub_status_counts.unverif_count > 0 THEN
    intervention_reasons := array_append(intervention_reasons, 'target_unverifiable');
  END IF;
  FOR t_item IN SELECT value FROM jsonb_array_elements(combined_targets) LOOP
    IF COALESCE((t_item ->> 'is_stale_sync')::BOOLEAN, false) THEN
      intervention_reasons := array_append(intervention_reasons, 'stale_sync_past_scheduled_time');
      EXIT;
    END IF;
  END LOOP;
  IF asset_changes_req > 0 THEN
    intervention_reasons := array_append(intervention_reasons, 'approval_changes_requested');
  END IF;
  IF has_open_blockers THEN
    intervention_reasons := array_append(intervention_reasons, 'blocking_dependencies_open');
  END IF;

  IF p_include_suggestions THEN
    suggestions_json := private.editorial_link_suggestions(task_row.id, p_include_social);
  END IF;

  RETURN jsonb_build_object(
    'task_id', task_row.id,
    'project_id', task_row.project_id,
    'project_name', project_row.nombre,
    'project_timezone', project_tz,
    'task_path', '/sistema?taskId=' || task_row.id::TEXT,
    'title', task_row.titulo,
    'priority', task_row.priority,
    'column', jsonb_build_object(
      'id', col_row.id,
      'name', CASE
        WHEN task_row.column_id IS NULL THEN 'sin_columna'
        ELSE COALESCE(col_row.nombre, 'desconocido')
      END
    ),
    'completed', COALESCE(task_row.completed, false),
    'completed_at', task_row.completed_at,
    'format', format_value,
    'assignee', jsonb_build_object(
      'id', task_row.assignee_id,
      'name', CASE
        WHEN task_row.assignee_id IS NULL THEN NULL
        ELSE COALESCE(NULLIF(BTRIM(assignee_row.nombre), ''), 'desconocido')
      END,
      'state', CASE
        WHEN task_row.assignee_id IS NULL THEN 'sin_asignar'
        WHEN assignee_row.id IS NULL THEN 'desconocido'
        ELSE 'known'
      END
    ),
    'dates', jsonb_build_object(
      'timezone', project_tz,
      'internal_due_at', task_row.deadline,
      'internal_due_local', private.editorial_format_local(task_row.deadline, project_tz),
      'planned_publish_at', task_row.planned_publish_at,
      'planned_publish_local', private.editorial_format_local(task_row.planned_publish_at, project_tz),
      'calendar_event_publish_at', cal_pub_at,
      'calendar_event_publish_local', private.editorial_format_local(cal_pub_at, project_tz),
      'confirmed_scheduled_for', confirmed_sched_at,
      'confirmed_scheduled_for_local', private.editorial_format_local(confirmed_sched_at, project_tz),
      'actual_published_at', actual_pub_at,
      'actual_published_at_local', private.editorial_format_local(actual_pub_at, project_tz)
    ),
    'copy', jsonb_build_object(
      'value', effective_copy,
      'state', CASE WHEN effective_copy IS NOT NULL THEN 'known' ELSE 'sin_cargar' END,
      'source', copy_source
    ),
    'approval', jsonb_build_object(
      'status', approval_status_value,
      'state', CASE WHEN asset_total > 0 THEN 'known' ELSE 'sin_cargar' END,
      'source', 'sistema_assets',
      'last_client_notified_at', latest_notified_at
    ),
    'final_files', jsonb_build_object(
      'status', files_status_value,
      'state', CASE files_status_value
        WHEN 'sin_archivos' THEN 'sin_cargar'
        WHEN 'desconocido' THEN 'desconocido'
        ELSE 'known'
      END,
      'asset_count', asset_total,
      'approved_count', asset_approved,
      'latest_version_count', latest_version_count
    ),
    'overall_publication_status', overall_status,
    'targets', combined_targets,
    'needs_intervention', cardinality(intervention_reasons) > 0,
    'intervention_reasons', to_jsonb(intervention_reasons)
  ) || CASE
    -- Sin calcularlas no se informa una lista vacía: parecería que no hay.
    WHEN p_include_suggestions THEN jsonb_build_object('link_suggestions', suggestions_json)
    ELSE '{}'::JSONB
  END;
END
$editorial_build_card$;

-- Firma que usan tasks_get_task y editorial_link_publication. Ninguna de las
-- dos pide sugerencias, así que no se calculan.
CREATE OR REPLACE FUNCTION private.editorial_build_card_item(
  p_task_id UUID,
  p_include_social BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_build_card_item$
  SELECT private.editorial_build_card(p_task_id, p_include_social, NULL, false);
$editorial_build_card_item$;

-- Quita lo que no aporta: nulos, listas vacías y bloques sin nada cargado. Un
-- 'desconocido' real se conserva.
CREATE OR REPLACE FUNCTION private.editorial_compact_card(p_card JSONB)
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_compact_card$
  SELECT COALESCE(jsonb_object_agg(entry.key, entry.value), '{}'::JSONB)
  FROM jsonb_each(jsonb_strip_nulls(p_card)) AS entry
  WHERE entry.value NOT IN ('[]'::JSONB, '{}'::JSONB, '"sin_definir"'::JSONB)
    AND COALESCE(entry.value ->> 'state', '') NOT IN ('sin_cargar', 'sin_asignar');
$editorial_compact_card$;

-- ---------------------------------------------------------------------------
-- 4. RPCs del MCP
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_editorial_get_calendar(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_editorial_get_calendar$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  include_social BOOLEAN := false;
  reference_result JSONB;
  project_id_value UUID;
  assignee_id_value UUID;
  platform_filter TEXT;
  status_filter TEXT;
  date_scope TEXT := 'publication';
  include_completed BOOLEAN := true;
  include_suggestions BOOLEAN := false;
  scope_kinds TEXT[];
  date_from_raw TEXT;
  date_to_raw TEXT;
  date_from_is_date BOOLEAN := false;
  date_to_is_date BOOLEAN := false;
  date_from_ts TIMESTAMPTZ;
  date_to_ts TIMESTAMPTZ;
  page_size INTEGER := 50;
  cursor_value JSONB;
  cursor_sort TIMESTAMPTZ;
  cursor_id UUID;
  fetched_count INTEGER;
  result_items JSONB := '[]'::JSONB;
  next_cursor_value JSONB;
  next_cursor_text TEXT;
  card_item JSONB;
  row_rec RECORD;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'date_from',
        'date_to',
        'project_id',
        'project_query',
        'platform',
        'assignee_id',
        'assignee_query',
        'status',
        'date_scope',
        'include_completed',
        'include_suggestions',
        'page_size',
        'cursor'
      ]
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'La consulta de calendario contiene parámetros no permitidos.'
    );
  END IF;

  IF p_request ? 'page_size' THEN
    IF jsonb_typeof(p_request -> 'page_size') <> 'number'
      OR (p_request ->> 'page_size') !~ '^[0-9]+$'
    THEN
      RETURN private.mcp_error('invalid_page_size', 'page_size must be an integer.');
    END IF;
    page_size := (p_request ->> 'page_size')::INTEGER;
  END IF;
  IF page_size NOT BETWEEN 1 AND 100 THEN
    RETURN private.mcp_error('invalid_page_size', 'page_size must be between 1 and 100.');
  END IF;

  IF p_request ? 'date_scope' AND jsonb_typeof(p_request -> 'date_scope') <> 'null' THEN
    date_scope := lower(BTRIM(p_request ->> 'date_scope'));
    IF date_scope NOT IN (
      'publication',
      'planned_publish',
      'confirmed_scheduled',
      'actual_published',
      'internal_due',
      'any'
    ) THEN
      RETURN private.mcp_error('invalid_date_scope', 'date_scope no reconocido.');
    END IF;
  END IF;

  IF p_request ? 'include_completed' AND jsonb_typeof(p_request -> 'include_completed') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'include_completed') <> 'boolean' THEN
      RETURN private.mcp_error('invalid_request', 'include_completed must be boolean.');
    END IF;
    include_completed := (p_request ->> 'include_completed')::BOOLEAN;
  END IF;

  IF p_request ? 'include_suggestions' AND jsonb_typeof(p_request -> 'include_suggestions') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'include_suggestions') <> 'boolean' THEN
      RETURN private.mcp_error('invalid_request', 'include_suggestions must be boolean.');
    END IF;
    include_suggestions := (p_request ->> 'include_suggestions')::BOOLEAN;
  END IF;

  IF p_request ? 'platform' AND jsonb_typeof(p_request -> 'platform') <> 'null' THEN
    platform_filter := lower(NULLIF(BTRIM(p_request ->> 'platform'), ''));
  END IF;

  IF p_request ? 'status' AND jsonb_typeof(p_request -> 'status') <> 'null' THEN
    status_filter := lower(NULLIF(BTRIM(p_request ->> 'status'), ''));
    IF status_filter NOT IN (
      'unscheduled',
      'scheduled',
      'published',
      'partial',
      'failed',
      'unverifiable',
      'needs_intervention'
    ) THEN
      RETURN private.mcp_error('invalid_status', 'status no válido para el calendario editorial.');
    END IF;
  END IF;

  IF p_request ? 'date_from' AND jsonb_typeof(p_request -> 'date_from') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'date_from') <> 'string' THEN
      RETURN private.mcp_error('invalid_date_from', 'date_from debe ser fecha o ISO.');
    END IF;
    date_from_raw := BTRIM(p_request ->> 'date_from');
    IF date_from_raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      PERFORM date_from_raw::DATE;
      date_from_is_date := true;
    ELSE
      date_from_ts := private.editorial_parse_instant(p_request -> 'date_from', 'UTC');
      IF date_from_ts IS NULL THEN
        RETURN private.mcp_error('invalid_date_from', 'date_from inválido.');
      END IF;
    END IF;
  END IF;

  IF p_request ? 'date_to' AND jsonb_typeof(p_request -> 'date_to') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'date_to') <> 'string' THEN
      RETURN private.mcp_error('invalid_date_to', 'date_to debe ser fecha o ISO.');
    END IF;
    date_to_raw := BTRIM(p_request ->> 'date_to');
    IF date_to_raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      PERFORM date_to_raw::DATE;
      date_to_is_date := true;
    ELSE
      date_to_ts := private.editorial_parse_instant(p_request -> 'date_to', 'UTC');
      IF date_to_ts IS NULL THEN
        RETURN private.mcp_error('invalid_date_to', 'date_to inválido.');
      END IF;
    END IF;
  END IF;

  IF date_from_is_date AND date_to_is_date AND date_from_raw::DATE > date_to_raw::DATE THEN
    RETURN private.mcp_error('invalid_date_range', 'date_from no puede ser posterior a date_to.');
  ELSIF date_from_ts IS NOT NULL AND date_to_ts IS NOT NULL AND date_from_ts > date_to_ts THEN
    RETURN private.mcp_error('invalid_date_range', 'date_from no puede ser posterior a date_to.');
  END IF;

  IF p_request ? 'cursor' AND jsonb_typeof(p_request -> 'cursor') <> 'null' THEN
    cursor_value := private.mcp_decode_cursor(p_request ->> 'cursor');
    IF cursor_value IS NULL OR jsonb_typeof(cursor_value) <> 'object'
      OR NOT private.mcp_json_has_only_keys(cursor_value, ARRAY['sort_at', 'id'])
      OR NOT (cursor_value ? 'sort_at' AND cursor_value ? 'id')
    THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor inválido.');
    END IF;
    cursor_sort := (cursor_value ->> 'sort_at')::TIMESTAMPTZ;
    cursor_id := private.mcp_parse_uuid(cursor_value ->> 'id');
    IF cursor_id IS NULL THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor inválido.');
    END IF;
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_editorial_get_calendar',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  include_social := private.editorial_caller_has_social_access(context_data);

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  project_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  IF project_id_value IS NOT NULL
    AND NOT public.sistema_can_access_project(project_id_value, actor_id_value)
  THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de lectura en ese proyecto.');
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'member', p_request, 'assignee_id', 'assignee_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  scope_kinds := CASE date_scope
    WHEN 'planned_publish' THEN ARRAY['planned_publish', 'target_planned_publish']
    WHEN 'confirmed_scheduled' THEN ARRAY['confirmed_scheduled']
    WHEN 'actual_published' THEN ARRAY['actual_published', 'published_schedule']
    WHEN 'internal_due' THEN ARRAY['internal_due']
    WHEN 'any' THEN private.editorial_publication_date_kinds() || 'internal_due'::TEXT
    ELSE private.editorial_publication_date_kinds()
  END;

  -- Primero se decide qué tarjetas entran; recién después se arma cada una, y
  -- sólo las de la página pedida.
  fetched_count := 0;
  FOR row_rec IN
    WITH visible_projects AS MATERIALIZED (
      SELECT project.id, project.timezone
      FROM public.sistema_projects AS project
      WHERE (project_id_value IS NULL OR project.id = project_id_value)
        AND public.sistema_can_access_project(project.id, actor_id_value)
    ),
    zones AS MATERIALIZED (
      SELECT raw.timezone, private.editorial_effective_timezone(raw.timezone) AS tz
      FROM (SELECT DISTINCT vp.timezone FROM visible_projects AS vp) AS raw
    ),
    windows AS MATERIALIZED (
      SELECT
        vp.id AS project_id,
        zones.tz,
        CASE
          WHEN date_from_is_date THEN (date_from_raw::DATE::TIMESTAMP) AT TIME ZONE zones.tz
          ELSE date_from_ts
        END AS win_from,
        CASE
          WHEN date_to_is_date THEN ((date_to_raw::DATE + 1)::TIMESTAMP) AT TIME ZONE zones.tz
          ELSE date_to_ts
        END AS win_to
      FROM visible_projects AS vp
      JOIN zones ON zones.timezone IS NOT DISTINCT FROM vp.timezone
    ),
    matched AS MATERIALIZED (
      SELECT task.id AS task_id, w.tz, hit.kind, hit.at, hit.platform
      FROM windows AS w
      JOIN public.sistema_tasks AS task ON task.project_id = w.project_id
      LEFT JOIN LATERAL private.editorial_card_filter_match(
        task.id, task.project_id, platform_filter, status_filter
      ) AS dest ON platform_filter IS NOT NULL OR status_filter IS NOT NULL
      -- Una misma fecha cumple los dos extremos y, si es de un destino, ese
      -- destino es el que cumple red y estado.
      CROSS JOIN LATERAL (
        SELECT d.kind, d.at, d.platform
        FROM private.editorial_card_dates(task.id) AS d
        WHERE d.kind = ANY(scope_kinds)
          AND (w.win_from IS NULL OR d.at >= w.win_from)
          AND (
            w.win_to IS NULL
            OR d.at < w.win_to
            OR (NOT date_to_is_date AND d.at = w.win_to)
          )
          AND (
            d.target_id IS NULL
            OR (platform_filter IS NULL AND status_filter IS NULL)
            OR d.target_id = ANY(dest.target_ids)
          )
        ORDER BY d.precedence, d.at, d.target_id
        LIMIT 1
      ) AS hit
      WHERE (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
        AND (include_completed OR NOT COALESCE(task.completed, false))
        AND ((platform_filter IS NULL AND status_filter IS NULL) OR dest.matches)
    )
    SELECT m.*
    FROM matched AS m
    JOIN public.sistema_tasks AS task ON task.id = m.task_id
    WHERE (
        cursor_id IS NULL
        OR m.at > cursor_sort
        OR (m.at = cursor_sort AND m.task_id > cursor_id)
      )
      AND private.editorial_is_card_editorial(task)
    ORDER BY m.at ASC, m.task_id ASC
    LIMIT page_size + 1
  LOOP
    fetched_count := fetched_count + 1;
    IF fetched_count > page_size THEN
      next_cursor_text := private.mcp_encode_cursor(next_cursor_value);
      EXIT;
    END IF;

    card_item := private.editorial_build_card(
      row_rec.task_id, include_social, row_rec.tz, include_suggestions
    );
    next_cursor_value := jsonb_build_object('sort_at', row_rec.at, 'id', row_rec.task_id);
    CONTINUE WHEN card_item IS NULL;
    result_items := result_items || jsonb_build_array(
      card_item || jsonb_build_object(
        'matched_date', jsonb_build_object(
          'kind', row_rec.kind,
          'at', row_rec.at,
          'local', private.editorial_format_local(row_rec.at, row_rec.tz),
          'platform', row_rec.platform,
          'exact', row_rec.kind <> 'published_schedule'
        )
      )
    );
  END LOOP;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', result_items,
      'count', jsonb_array_length(result_items),
      'page_size', page_size,
      'date_scope', date_scope,
      'has_more', next_cursor_text IS NOT NULL,
      'next_cursor', next_cursor_text,
      'social_details_included', include_social
    )
  );
EXCEPTION
  WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RETURN private.mcp_error('invalid_request', 'Parámetro de fecha o cursor inválido.');
  WHEN OTHERS THEN
    RETURN private.mcp_error('editorial_calendar_failed', 'No se pudo consultar el calendario editorial.');
END
$mcp_editorial_get_calendar$;

CREATE OR REPLACE FUNCTION public.mcp_editorial_list_undated(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_editorial_list_undated$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  include_social BOOLEAN := false;
  reference_result JSONB;
  project_id_value UUID;
  assignee_id_value UUID;
  platform_filter TEXT;
  include_with_internal_deadline BOOLEAN := true;
  include_completed BOOLEAN := false;
  include_excluded BOOLEAN := false;
  cursor_value JSONB;
  cursor_sort TIMESTAMPTZ;
  cursor_id UUID;
  next_cursor_value JSONB;
  next_cursor_text TEXT;
  excluded_counts JSONB;
  page_size INTEGER := 50;
  fetched_count INTEGER := 0;
  result_items JSONB := '[]'::JSONB;
  row_rec RECORD;
  card_item JSONB;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'project_id',
        'project_query',
        'platform',
        'assignee_id',
        'assignee_query',
        'include_with_internal_deadline',
        'include_completed',
        'include_excluded',
        'page_size',
        'cursor'
      ]
    )
  THEN
    RETURN private.mcp_error('invalid_request', 'Parámetros no válidos para listar tarjetas sin fecha.');
  END IF;

  IF p_request ? 'page_size' THEN
    IF jsonb_typeof(p_request -> 'page_size') <> 'number' OR (p_request ->> 'page_size') !~ '^[0-9]+$' THEN
      RETURN private.mcp_error('invalid_page_size', 'page_size must be an integer.');
    END IF;
    page_size := (p_request ->> 'page_size')::INTEGER;
  END IF;
  IF page_size NOT BETWEEN 1 AND 100 THEN
    RETURN private.mcp_error('invalid_page_size', 'page_size must be between 1 and 100.');
  END IF;

  IF p_request ? 'include_with_internal_deadline' AND jsonb_typeof(p_request -> 'include_with_internal_deadline') <> 'null' THEN
    include_with_internal_deadline := (p_request ->> 'include_with_internal_deadline')::BOOLEAN;
  END IF;

  IF p_request ? 'include_completed' AND jsonb_typeof(p_request -> 'include_completed') <> 'null' THEN
    include_completed := (p_request ->> 'include_completed')::BOOLEAN;
  END IF;

  IF p_request ? 'include_excluded' AND jsonb_typeof(p_request -> 'include_excluded') <> 'null' THEN
    include_excluded := (p_request ->> 'include_excluded')::BOOLEAN;
  END IF;

  IF p_request ? 'cursor' AND jsonb_typeof(p_request -> 'cursor') <> 'null' THEN
    cursor_value := private.mcp_decode_cursor(p_request ->> 'cursor');
    IF cursor_value IS NULL OR jsonb_typeof(cursor_value) <> 'object'
      OR NOT private.mcp_json_has_only_keys(cursor_value, ARRAY['created_at', 'id'])
      OR NOT (cursor_value ? 'created_at' AND cursor_value ? 'id')
    THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor inválido.');
    END IF;
    cursor_sort := (cursor_value ->> 'created_at')::TIMESTAMPTZ;
    cursor_id := private.mcp_parse_uuid(cursor_value ->> 'id');
    IF cursor_sort IS NULL OR cursor_id IS NULL THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor inválido.');
    END IF;
  END IF;

  IF p_request ? 'platform' AND jsonb_typeof(p_request -> 'platform') <> 'null' THEN
    platform_filter := lower(NULLIF(BTRIM(p_request ->> 'platform'), ''));
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_editorial_list_undated',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  include_social := private.editorial_caller_has_social_access(context_data);

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  project_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  IF project_id_value IS NOT NULL
    AND NOT public.sistema_can_access_project(project_id_value, actor_id_value)
  THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de lectura en ese proyecto.');
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'member', p_request, 'assignee_id', 'assignee_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  -- El recuento de lo excluido acompaña siempre al resultado: el filtro nunca
  -- oculta tarjetas en silencio.
  FOR row_rec IN
    WITH visible_projects AS MATERIALIZED (
      SELECT project.id, project.timezone
      FROM public.sistema_projects AS project
      WHERE (project_id_value IS NULL OR project.id = project_id_value)
        AND public.sistema_can_access_project(project.id, actor_id_value)
    ),
    zones AS MATERIALIZED (
      SELECT raw.timezone, private.editorial_effective_timezone(raw.timezone) AS tz
      FROM (SELECT DISTINCT vp.timezone FROM visible_projects AS vp) AS raw
    ),
    undated AS MATERIALIZED (
      SELECT
        task.id AS task_id,
        zones.tz,
        task.labels,
        COALESCE(task.created_at, '-infinity'::TIMESTAMPTZ) AS created_at,
        private.editorial_card_class(task) AS card_class
      FROM visible_projects AS vp
      JOIN zones ON zones.timezone IS NOT DISTINCT FROM vp.timezone
      JOIN public.sistema_tasks AS task ON task.project_id = vp.id
      WHERE (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
        AND (include_completed OR NOT COALESCE(task.completed, false))
        AND (include_with_internal_deadline OR task.deadline IS NULL)
        AND NOT EXISTS (
          SELECT 1
          FROM private.editorial_card_dates(task.id) AS d
          WHERE d.kind = ANY(private.editorial_publication_date_kinds())
        )
        AND (
          platform_filter IS NULL
          OR EXISTS (
            SELECT 1
            FROM private.editorial_card_filter_match(task.id, task.project_id, platform_filter, NULL) AS dest
            WHERE dest.matches
          )
        )
    ),
    excluded AS (
      SELECT COALESCE(jsonb_object_agg(grouped.card_class, grouped.total), '{}'::JSONB) AS counts
      FROM (
        SELECT u.card_class, COUNT(*) AS total
        FROM undated AS u
        WHERE u.card_class <> 'piece'
        GROUP BY u.card_class
      ) AS grouped
    ),
    page AS (
      SELECT u.*
      FROM undated AS u
      WHERE (include_excluded OR u.card_class = 'piece')
        AND (
          cursor_id IS NULL
          OR u.created_at < cursor_sort
          OR (u.created_at = cursor_sort AND u.task_id < cursor_id)
        )
      ORDER BY u.created_at DESC, u.task_id DESC
      LIMIT page_size + 1
    )
    SELECT excluded.counts, page.*
    FROM excluded
    LEFT JOIN page ON true
    ORDER BY page.created_at DESC, page.task_id DESC
  LOOP
    excluded_counts := row_rec.counts;
    CONTINUE WHEN row_rec.task_id IS NULL;

    fetched_count := fetched_count + 1;
    IF fetched_count > page_size THEN
      next_cursor_text := private.mcp_encode_cursor(next_cursor_value);
      EXIT;
    END IF;

    next_cursor_value := jsonb_build_object('created_at', row_rec.created_at, 'id', row_rec.task_id);
    card_item := private.editorial_build_card(row_rec.task_id, include_social, row_rec.tz, false);
    CONTINUE WHEN card_item IS NULL;
    result_items := result_items || jsonb_build_array(
      private.editorial_compact_card(
        card_item
        || jsonb_build_object('labels', to_jsonb(COALESCE(row_rec.labels, '{}'::TEXT[])))
        || CASE
          WHEN include_excluded THEN jsonb_build_object('card_class', row_rec.card_class)
          ELSE '{}'::JSONB
        END
      )
    );
  END LOOP;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', result_items,
      'count', jsonb_array_length(result_items),
      'page_size', page_size,
      'has_more', next_cursor_text IS NOT NULL,
      'next_cursor', next_cursor_text,
      'excluded', excluded_counts,
      'social_details_included', include_social
    )
  );
EXCEPTION
  WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RETURN private.mcp_error('invalid_request', 'Parámetro o cursor inválido.');
END
$mcp_editorial_list_undated$;

CREATE OR REPLACE FUNCTION public.mcp_editorial_get_task_publications(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_editorial_get_task_publications$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  include_social BOOLEAN := false;
  reference_result JSONB;
  task_id_value UUID;
  task_row public.sistema_tasks%ROWTYPE;
  project_tz TEXT := 'America/Argentina/Cordoba';
  include_suggestions BOOLEAN := true;
  include_history BOOLEAN := false;
  card_item JSONB;
  history_items JSONB := '[]'::JSONB;
  publications_summary JSONB := '[]'::JSONB;
  last_verified TIMESTAMPTZ;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['task_id', 'task_query', 'project_id', 'project_query', 'include_suggestions', 'include_history']
    )
    OR NOT (p_request ? 'task_id' OR p_request ? 'task_query')
  THEN
    RETURN private.mcp_error('invalid_request', 'Se requiere task_id o task_query.');
  END IF;

  IF p_request ? 'include_suggestions' AND jsonb_typeof(p_request -> 'include_suggestions') <> 'null' THEN
    include_suggestions := (p_request ->> 'include_suggestions')::BOOLEAN;
  END IF;
  IF p_request ? 'include_history' AND jsonb_typeof(p_request -> 'include_history') <> 'null' THEN
    include_history := (p_request ->> 'include_history')::BOOLEAN;
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_editorial_get_task_publications',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  include_social := private.editorial_caller_has_social_access(context_data);

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task', p_request, 'task_id', 'task_query', (reference_result -> 'data' ->> 'id')::UUID
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  SELECT task.* INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = task_id_value;
  IF NOT FOUND THEN
    RETURN private.mcp_error('task_not_found', 'La tarjeta ya no existe.');
  END IF;

  IF NOT public.sistema_can_access_project(task_row.project_id, actor_id_value) THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de lectura en este proyecto.');
  END IF;

  SELECT private.editorial_effective_timezone(project.timezone)
  INTO project_tz
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;

  card_item := private.editorial_build_card(task_id_value, include_social, project_tz, include_suggestions);

  IF NOT include_suggestions THEN
    card_item := card_item || jsonb_build_object('link_suggestions', '[]'::JSONB);
  END IF;

  IF include_history THEN
    SELECT COALESCE(
      jsonb_agg(
        private.editorial_live_target_view(target, account, project_tz, include_social)
        ORDER BY target.created_at DESC
      ),
      '[]'::JSONB
    )
    INTO history_items
    FROM public.sistema_task_publication_targets AS target
    LEFT JOIN public.sistema_zernio_accounts AS account
      ON account.id = target.account_id
    WHERE target.task_id = task_id_value
      AND NOT target.is_active_attempt;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'publication_id', CASE WHEN include_social THEN pub.id ELSE NULL END,
        'zernio_post_id', CASE
          WHEN NOT include_social AND pub.zernio_post_id IS NOT NULL THEN 'desconocido'
          ELSE pub.zernio_post_id
        END,
        'status', pub.status,
        'scheduled_for', pub.scheduled_for,
        'scheduled_for_local', private.editorial_format_local(pub.scheduled_for, project_tz),
        'last_verified_at', pub.last_verified_at,
        'last_sync_attempt_at', pub.last_sync_attempt_at,
        'last_sync_error', CASE WHEN include_social THEN pub.last_sync_error ELSE NULL END
      )
      ORDER BY pub.created_at DESC
    ),
    '[]'::JSONB
  )
  INTO publications_summary
  FROM public.sistema_zernio_publications AS pub
  WHERE pub.task_id = task_id_value;

  SELECT MAX(target.last_verified_at)
  INTO last_verified
  FROM public.sistema_task_publication_targets AS target
  WHERE target.task_id = task_id_value
    AND target.is_active_attempt;

  RETURN private.mcp_ok(
    card_item || jsonb_build_object(
      'historical_attempts', history_items,
      'provider_publications', publications_summary,
      'last_verified_at', last_verified,
      'social_details_included', include_social
    )
  );
END
$mcp_editorial_get_task_publications$;

CREATE OR REPLACE FUNCTION public.mcp_editorial_list_events(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_editorial_list_events$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  include_social BOOLEAN := false;
  reference_result JSONB;
  project_id_value UUID;
  task_id_value UUID;
  event_types TEXT[];
  date_from_ts TIMESTAMPTZ;
  date_to_ts TIMESTAMPTZ;
  date_from_day DATE;
  date_to_day DATE;
  evaluated_at TIMESTAMPTZ := now();
  cursor_value JSONB;
  cursor_sort TIMESTAMPTZ;
  cursor_id TEXT;
  next_cursor_text TEXT;
  include_live_upcoming BOOLEAN := true;
  lookahead_hours INTEGER := 24;
  limit_value INTEGER := 50;
  items_json JSONB;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'project_id',
        'project_query',
        'task_id',
        'event_types',
        'date_from',
        'date_to',
        'include_live_upcoming',
        'lookahead_hours',
        'limit',
        'cursor'
      ]
    )
  THEN
    RETURN private.mcp_error('invalid_request', 'Parámetros inválidos en editorial_list_events.');
  END IF;

  IF p_request ? 'limit' THEN
    limit_value := GREATEST(1, LEAST((p_request ->> 'limit')::INTEGER, 100));
  END IF;
  IF p_request ? 'lookahead_hours' THEN
    lookahead_hours := GREATEST(1, LEAST((p_request ->> 'lookahead_hours')::INTEGER, 168));
  END IF;
  IF p_request ? 'include_live_upcoming' AND jsonb_typeof(p_request -> 'include_live_upcoming') <> 'null' THEN
    include_live_upcoming := (p_request ->> 'include_live_upcoming')::BOOLEAN;
  END IF;
  IF p_request ? 'event_types' AND jsonb_typeof(p_request -> 'event_types') = 'array' THEN
    SELECT ARRAY(SELECT jsonb_array_elements_text(p_request -> 'event_types'))
    INTO event_types;
  END IF;
  IF p_request ? 'date_from' AND jsonb_typeof(p_request -> 'date_from') <> 'null' THEN
    IF p_request ->> 'date_from' ~ '^\s*[0-9]{4}-[0-9]{2}-[0-9]{2}\s*$' THEN
      date_from_day := BTRIM(p_request ->> 'date_from')::DATE;
    ELSE
      date_from_ts := private.editorial_parse_instant(p_request -> 'date_from', 'America/Argentina/Cordoba');
    END IF;
    IF date_from_day IS NULL AND date_from_ts IS NULL THEN
      RETURN private.mcp_error('invalid_date_from', 'date_from inválido.');
    END IF;
  END IF;
  IF p_request ? 'date_to' AND jsonb_typeof(p_request -> 'date_to') <> 'null' THEN
    IF p_request ->> 'date_to' ~ '^\s*[0-9]{4}-[0-9]{2}-[0-9]{2}\s*$' THEN
      date_to_day := BTRIM(p_request ->> 'date_to')::DATE;
    ELSE
      date_to_ts := private.editorial_parse_instant(p_request -> 'date_to', 'America/Argentina/Cordoba');
    END IF;
    IF date_to_day IS NULL AND date_to_ts IS NULL THEN
      RETURN private.mcp_error('invalid_date_to', 'date_to inválido.');
    END IF;
  END IF;

  IF date_from_day > date_to_day OR date_from_ts > date_to_ts THEN
    RETURN private.mcp_error('invalid_date_range', 'date_from no puede ser posterior a date_to.');
  END IF;

  IF p_request ? 'cursor' AND jsonb_typeof(p_request -> 'cursor') <> 'null' THEN
    cursor_value := private.mcp_decode_cursor(p_request ->> 'cursor');
    IF cursor_value IS NULL OR jsonb_typeof(cursor_value) <> 'object'
      OR NOT private.mcp_json_has_only_keys(cursor_value, ARRAY['sort_at', 'id', 'evaluated_at'])
      OR cursor_value ->> 'sort_at' IS NULL
      OR cursor_value ->> 'id' IS NULL
      OR cursor_value ->> 'evaluated_at' IS NULL
    THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor inválido.');
    END IF;
    cursor_sort := (cursor_value ->> 'sort_at')::TIMESTAMPTZ;
    cursor_id := cursor_value ->> 'id';
    -- Las alertas en vivo conservan el instante de la primera página.
    evaluated_at := (cursor_value ->> 'evaluated_at')::TIMESTAMPTZ;
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_editorial_list_events',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  include_social := private.editorial_caller_has_social_access(context_data);

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  project_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  IF project_id_value IS NOT NULL
    AND NOT public.sistema_can_access_project(project_id_value, actor_id_value)
  THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de lectura en ese proyecto.');
  END IF;

  IF p_request ? 'task_id' AND jsonb_typeof(p_request -> 'task_id') <> 'null' THEN
    task_id_value := private.mcp_parse_uuid(p_request ->> 'task_id');
    IF task_id_value IS NULL THEN
      RETURN private.mcp_error('invalid_task_id', 'task_id debe ser un UUID válido.');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.sistema_tasks AS task
      WHERE task.id = task_id_value
        AND NOT public.sistema_can_access_project(task.project_id, actor_id_value)
    ) THEN
      RETURN private.mcp_error('forbidden', 'No tenés permisos sobre esa tarjeta.');
    END IF;
  END IF;

  WITH zones AS MATERIALIZED (
    SELECT
      raw.timezone,
      raw.tz,
      -- Una fecha sin hora es el día local completo del proyecto.
      COALESCE(date_from_day::TIMESTAMP AT TIME ZONE raw.tz, date_from_ts) AS win_from,
      (date_to_day + 1)::TIMESTAMP AT TIME ZONE raw.tz AS win_before,
      date_to_ts AS win_until
    FROM (
      SELECT d.timezone, private.editorial_effective_timezone(d.timezone) AS tz
      FROM (
        SELECT DISTINCT project.timezone
        FROM public.sistema_projects AS project
        WHERE project_id_value IS NULL OR project.id = project_id_value
      ) AS d
    ) AS raw
  ),
  persisted AS (
    SELECT
      ev.id::TEXT AS event_id,
      ev.event_type,
      ev.severity,
      ev.project_id,
      project.nombre AS project_name,
      zones.tz AS project_timezone,
      ev.task_id,
      task.titulo AS task_title,
      '/sistema?taskId=' || ev.task_id::TEXT AS task_path,
      ev.target_id,
      ev.platform,
      ev.source,
      ev.dedupe_key,
      CASE
        WHEN NOT include_social AND ev.event_type IN ('publication_confirmed', 'publication_failed')
          THEN ev.event_type || ' en ' || COALESCE(ev.platform, 'red')
        ELSE ev.summary
      END AS summary,
      CASE
        WHEN include_social THEN ev.payload
        ELSE jsonb_strip_nulls(ev.payload - 'public_url' - 'error_message' - 'account_label' - 'zernio_post_id' - 'platform_post_id')
      END AS payload,
      ev.occurred_at,
      false AS is_live_computed
    FROM public.sistema_editorial_events AS ev
    JOIN public.sistema_projects AS project ON project.id = ev.project_id
    JOIN zones ON zones.timezone IS NOT DISTINCT FROM project.timezone
    JOIN public.sistema_tasks AS task ON task.id = ev.task_id
    WHERE public.sistema_can_access_project(ev.project_id, actor_id_value)
      AND (project_id_value IS NULL OR ev.project_id = project_id_value)
      AND (task_id_value IS NULL OR ev.task_id = task_id_value)
      AND (event_types IS NULL OR cardinality(event_types) = 0 OR ev.event_type = ANY(event_types))
      AND (zones.win_from IS NULL OR ev.occurred_at >= zones.win_from)
      AND (zones.win_before IS NULL OR ev.occurred_at < zones.win_before)
      AND (zones.win_until IS NULL OR ev.occurred_at <= zones.win_until)
  ),
  live_upcoming AS (
    SELECT
      'live:' || issue.dedupe_key AS event_id,
      'upcoming_missing_requirements'::TEXT AS event_type,
      issue.severity,
      issue.project_id,
      issue.project_name,
      issue.project_timezone,
      issue.task_id,
      issue.task_title,
      '/sistema?taskId=' || issue.task_id::TEXT AS task_path,
      NULL::UUID AS target_id,
      NULL::TEXT AS platform,
      'live_evaluation'::TEXT AS source,
      issue.dedupe_key,
      issue.summary,
      issue.payload,
      evaluated_at AS occurred_at,
      true AS is_live_computed
    FROM private.editorial_upcoming_requirement_issues(
      actor_id_value,
      project_id_value,
      task_id_value,
      NULL,
      NULL,
      lookahead_hours
    ) AS issue
    JOIN public.sistema_projects AS project ON project.id = issue.project_id
    JOIN zones ON zones.timezone IS NOT DISTINCT FROM project.timezone
    WHERE include_live_upcoming
      -- La alerta en vivo ocurre al evaluarla: fuera del período no corresponde.
      AND (zones.win_from IS NULL OR evaluated_at >= zones.win_from)
      AND (zones.win_before IS NULL OR evaluated_at < zones.win_before)
      AND (zones.win_until IS NULL OR evaluated_at <= zones.win_until)
      AND (event_types IS NULL OR cardinality(event_types) = 0 OR 'upcoming_missing_requirements' = ANY(event_types))
      AND NOT EXISTS (
        SELECT 1
        FROM public.sistema_editorial_events AS existing
        WHERE existing.dedupe_key = issue.dedupe_key
      )
  ),
  combined AS (
    SELECT * FROM persisted
    UNION ALL
    SELECT * FROM live_upcoming
  ),
  numbered AS (
    SELECT c.*, row_number() OVER (ORDER BY c.occurred_at DESC, c.event_id DESC) AS position
    FROM combined AS c
    WHERE cursor_id IS NULL
      OR c.occurred_at < cursor_sort
      OR (c.occurred_at = cursor_sort AND c.event_id < cursor_id)
    ORDER BY c.occurred_at DESC, c.event_id DESC
    LIMIT limit_value + 1
  ),
  limited AS (
    SELECT * FROM numbered WHERE position <= limit_value
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'event_id', l.event_id,
        'event_type', l.event_type,
        'severity', l.severity,
        'project_id', l.project_id,
        'project_name', l.project_name,
        'project_timezone', l.project_timezone,
        'task_id', l.task_id,
        'task_title', l.task_title,
        'task_path', l.task_path,
        'target_id', l.target_id,
        'platform', l.platform,
        'source', l.source,
        'dedupe_key', l.dedupe_key,
        'summary', l.summary,
        'payload', l.payload,
        'occurred_at', l.occurred_at,
        'occurred_local', private.editorial_format_local(l.occurred_at, l.project_timezone),
        'is_live_computed', l.is_live_computed
      )
      ORDER BY l.occurred_at DESC, l.event_id DESC
    ),
    '[]'::JSONB
  ),
  CASE WHEN (SELECT COUNT(*) FROM numbered) > limit_value THEN (
    SELECT private.mcp_encode_cursor(jsonb_build_object(
      'sort_at', last_row.occurred_at, 'id', last_row.event_id, 'evaluated_at', evaluated_at
    ))
    FROM numbered AS last_row
    WHERE last_row.position = limit_value
  ) END
  INTO items_json, next_cursor_text
  FROM limited AS l;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', items_json,
      'count', jsonb_array_length(items_json),
      'has_more', next_cursor_text IS NOT NULL,
      'next_cursor', next_cursor_text,
      'lookahead_hours', lookahead_hours,
      'social_details_included', include_social
    )
  );
EXCEPTION
  WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RETURN private.mcp_error('invalid_request', 'Parámetro de fecha o cursor inválido.');
END
$mcp_editorial_list_events$;

-- ---------------------------------------------------------------------------
-- 5. Permisos: los auxiliares nuevos son internos
-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION private.editorial_target_effective_state(public.sistema_task_publication_targets, public.sistema_zernio_accounts) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_publication_date_kinds() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_card_dates(UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_card_filter_match(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_card_class(public.sistema_tasks) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_build_card(UUID, BOOLEAN, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_compact_card(JSONB) FROM PUBLIC, anon, authenticated, service_role;
