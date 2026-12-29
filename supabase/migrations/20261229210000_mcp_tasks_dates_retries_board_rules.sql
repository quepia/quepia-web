-- Tareas del MCP, entrega 2 (auditoría del 29/12/2026):
--
--   1. Una fecha sin hora vale a las 12:00 de la zona del proyecto, y en la
--      búsqueda cubre el día local completo. Los vencimientos ya guardados no
--      se tocan.
--   2. Repetir un pedido con la misma clave devuelve el resultado original.
--   3. El MCP respeta las reglas del tablero que ya aplicaba la web: límite de
--      la columna, subtareas bloqueantes y dependencias abiertas.
--   4. Búsqueda con nombres, fechas locales, enlace, filtros nuevos y sin
--      distinguir acentos. `tasks_get_task` respeta el proyecto indicado.
--   5. `task_type`, selector de responsable contradictorio, mismo orden de
--      bloqueos (columna y después tarjeta) y aviso cuando la tarjeta ya está
--      programada en Zernio.
--
-- Las funciones parten de su definición vigente en producción. No borra ni
-- modifica filas existentes.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- Reintentos: el pedido tal como llegó, para reconocerlo antes de mirar un
-- estado que la propia operación ya cambió.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS private.mcp_tasks_operation_requests (
  operation_id UUID PRIMARY KEY
    REFERENCES private.mcp_operations(id) ON DELETE CASCADE,
  request_hash TEXT NOT NULL
);
ALTER TABLE private.mcp_tasks_operation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.mcp_tasks_operation_requests
  FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.mcp_tasks_operation_requests IS
  'Huella del pedido original de cada escritura de tareas del MCP. Permite devolver el resultado guardado cuando se repite la misma clave.';

CREATE OR REPLACE FUNCTION private.mcp_tasks_request_hash(p_request JSONB)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $mcp_tasks_request_hash$
  -- El token de vista previa vence; el pedido que autorizó es el mismo.
  SELECT encode(
    pg_catalog.sha256(
      convert_to((p_request - 'idempotency_key' - 'preview_token')::TEXT, 'UTF8')
    ),
    'hex'
  );
$mcp_tasks_request_hash$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_remember_request(
  p_operation_id UUID,
  p_request JSONB
)
RETURNS VOID
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_remember_request$
  INSERT INTO private.mcp_tasks_operation_requests(operation_id, request_hash)
  VALUES (p_operation_id, private.mcp_tasks_request_hash(p_request))
  ON CONFLICT (operation_id) DO NOTHING;
$mcp_tasks_remember_request$;

-- NULL cuando no hay nada que repetir: la función sigue su camino normal, y
-- ahí una clave usada para otro pedido termina en `idempotency_conflict`.
CREATE OR REPLACE FUNCTION private.mcp_tasks_replay(
  p_context JSONB,
  p_operation_type TEXT,
  p_idempotency_key UUID,
  p_request JSONB
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_replay$
  SELECT private.mcp_ok(
    private.mcp_direct_operation_view(operation.id)
    || jsonb_build_object('idempotent_replay', true)
  )
  FROM private.mcp_operations AS operation
  JOIN private.mcp_tasks_operation_requests AS request
    ON request.operation_id = operation.id
  WHERE operation.user_id = (p_context ->> 'user_id')::UUID
    AND operation.client_id = (p_context ->> 'client_id')::UUID
    AND operation.operation_type = p_operation_type
    AND operation.idempotency_key = p_idempotency_key::TEXT
    AND operation.status IN ('committed', 'voided')
    AND request.request_hash = private.mcp_tasks_request_hash(p_request)
  LIMIT 1;
$mcp_tasks_replay$;

-- ---------------------------------------------------------------------------
-- Texto y fechas
-- ---------------------------------------------------------------------------

-- Minúsculas y sin acentos, para comparar como busca una persona.
CREATE OR REPLACE FUNCTION private.mcp_tasks_fold(p_value TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $mcp_tasks_fold$
  SELECT lower(regexp_replace(normalize(p_value, NFD), '[\u0300-\u036f]', '', 'g'));
$mcp_tasks_fold$;

-- Borde de un rango. Sin hora, el día local completo; el borde final es
-- exclusivo, así que un instante explícito suma lo mínimo para quedar incluido.
CREATE OR REPLACE FUNCTION private.mcp_tasks_range_edge(
  p_value JSONB,
  p_tz TEXT,
  p_is_end BOOLEAN
)
RETURNS TIMESTAMPTZ
LANGUAGE SQL
STABLE
SET search_path = ''
AS $mcp_tasks_range_edge$
  SELECT CASE
    WHEN BTRIM(p_value #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      (
        (private.editorial_parse_instant(p_value, p_tz) AT TIME ZONE p_tz)::DATE
        + CASE WHEN p_is_end THEN 1 ELSE 0 END
      )::TIMESTAMP AT TIME ZONE p_tz
    ELSE
      private.editorial_parse_instant(p_value, p_tz)
        + CASE WHEN p_is_end THEN INTERVAL '1 microsecond' ELSE INTERVAL '0' END
  END;
$mcp_tasks_range_edge$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_type_value(p_value JSONB)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $mcp_tasks_type_value$
  SELECT CASE
    WHEN jsonb_typeof(p_value) = 'string'
      AND (p_value #>> '{}') IN (
        'diseno', 'copy', 'video', 'reel', 'story', 'strategy', 'revision', 'otro'
      )
    THEN p_value #>> '{}'
  END;
$mcp_tasks_type_value$;

-- ---------------------------------------------------------------------------
-- Reglas del tablero. Mismas que lib/sistema/board-rules.ts (findMoveBlocker),
-- evaluadas sobre cómo quedaría el tablero con todos los cambios juntos.
-- Cada cambio trae task_id y, si corresponde, column_id y completed.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mcp_tasks_move_blockers(p_changes JSONB)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_move_blockers$
  WITH changed AS (
    SELECT
      task.id AS task_id,
      task.titulo AS title,
      task.project_id,
      COALESCE(task.blocking_subtasks, false) AS blocking_subtasks,
      COALESCE((change.item ->> 'column_id')::UUID, task.column_id) AS column_id,
      COALESCE((change.item ->> 'completed')::BOOLEAN, task.completed, false) AS completed,
      COALESCE((change.item ->> 'column_id')::UUID <> task.column_id, false) AS moves
    FROM jsonb_array_elements(p_changes) AS change(item)
    JOIN public.sistema_tasks AS task
      ON task.id = (change.item ->> 'task_id')::UUID
  ),
  moving AS (
    SELECT
      changed.*,
      destination.nombre AS column_name,
      destination.wip_limit,
      last_column.id AS last_column_id
    FROM changed
    JOIN public.sistema_columns AS destination
      ON destination.id = changed.column_id
    CROSS JOIN LATERAL (
      SELECT board_column.id
      FROM public.sistema_columns AS board_column
      WHERE board_column.project_id = changed.project_id
      ORDER BY board_column.orden DESC, board_column.id DESC
      LIMIT 1
    ) AS last_column
    WHERE changed.moves
  ),
  -- Sólo ocupan lugar las tarjetas abiertas.
  full_columns AS (
    SELECT destination.column_id
    FROM (
      SELECT DISTINCT moving.column_id, moving.wip_limit
      FROM moving
      WHERE moving.wip_limit > 0 AND NOT moving.completed
    ) AS destination
    WHERE (
      SELECT COUNT(*)
      FROM changed
      WHERE changed.column_id = destination.column_id AND NOT changed.completed
    ) + (
      SELECT COUNT(*)
      FROM public.sistema_tasks AS task
      WHERE task.column_id = destination.column_id
        AND NOT COALESCE(task.completed, false)
        AND NOT EXISTS (SELECT 1 FROM changed WHERE changed.task_id = task.id)
    ) > destination.wip_limit
  ),
  blockers AS (
    SELECT moving.title, jsonb_build_object(
      'task_id', moving.task_id,
      'title', moving.title,
      'reason', 'column_full',
      'column_id', moving.column_id,
      'column_name', moving.column_name,
      'wip_limit', moving.wip_limit,
      'message', format(
        'La columna «%s» permite hasta %s tarjetas abiertas y no hay lugar para «%s».',
        moving.column_name, moving.wip_limit, moving.title
      )
    ) AS item
    FROM moving
    WHERE NOT moving.completed
      AND moving.column_id IN (SELECT full_columns.column_id FROM full_columns)

    UNION ALL

    SELECT moving.title, jsonb_build_object(
      'task_id', moving.task_id,
      'title', moving.title,
      'reason', 'blocking_subtasks',
      'column_id', moving.column_id,
      'column_name', moving.column_name,
      'pending', pending.total,
      'message', format(
        '«%s» no puede pasar a «%s»: le faltan %s subtareas bloqueantes.',
        moving.title, moving.column_name, pending.total
      )
    )
    FROM moving
    CROSS JOIN LATERAL (
      SELECT COUNT(*) AS total
      FROM public.sistema_subtasks AS subtask
      WHERE subtask.task_id = moving.task_id
        AND NOT COALESCE(subtask.completed, false)
    ) AS pending
    WHERE moving.column_id = moving.last_column_id AND moving.blocking_subtasks AND pending.total > 0

    UNION ALL

    SELECT moving.title, jsonb_build_object(
      'task_id', moving.task_id,
      'title', moving.title,
      'reason', 'open_dependencies',
      'column_id', moving.column_id,
      'column_name', moving.column_name,
      'blocked_by', open_dependency.items,
      'message', format(
        '«%s» depende de tarjetas sin terminar: %s.',
        moving.title, open_dependency.names
      )
    )
    FROM moving
    CROSS JOIN LATERAL (
      SELECT
        jsonb_agg(
          jsonb_build_object('task_id', blocker.id, 'title', blocker.titulo)
          ORDER BY blocker.titulo, blocker.id
        ) AS items,
        string_agg('«' || blocker.titulo || '»', ', ' ORDER BY blocker.titulo, blocker.id) AS names
      FROM public.sistema_task_dependencies AS dependency
      JOIN public.sistema_tasks AS blocker
        ON blocker.id = dependency.depends_on_id
        AND blocker.project_id = moving.project_id
      LEFT JOIN changed AS final_state
        ON final_state.task_id = blocker.id
      WHERE dependency.task_id = moving.task_id
        AND NOT COALESCE(final_state.completed, blocker.completed, false)
        AND COALESCE(final_state.column_id, blocker.column_id) <> moving.last_column_id
    ) AS open_dependency
    WHERE open_dependency.items IS NOT NULL
  )
  SELECT COALESCE(
    jsonb_agg(blockers.item ORDER BY blockers.title, blockers.item ->> 'reason', blockers.item ->> 'task_id'),
    '[]'::JSONB
  )
  FROM blockers;
$mcp_tasks_move_blockers$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_move_refusal(p_blockers JSONB)
RETURNS JSONB
LANGUAGE SQL
IMMUTABLE
SET search_path = ''
AS $mcp_tasks_move_refusal$
  SELECT private.mcp_error(
    'move_blocked',
    'No se movió nada. ' || (p_blockers -> 0 ->> 'message'),
    jsonb_build_object('blockers', p_blockers)
  );
$mcp_tasks_move_refusal$;

-- Cambiar la fecha prevista no reprograma lo que ya está en Zernio: se avisa.
CREATE OR REPLACE FUNCTION private.mcp_tasks_schedule_warnings(
  p_task_id UUID,
  p_planned_publish_at TIMESTAMPTZ,
  p_tz TEXT
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_schedule_warnings$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'code', 'publication_already_scheduled',
        'scheduled_for', publication.scheduled_for,
        'scheduled_for_local', private.editorial_format_local(publication.scheduled_for, p_tz),
        'message', 'La publicación ya está programada en Zernio para el '
          || to_char(publication.scheduled_for AT TIME ZONE p_tz, 'DD/MM/YYYY HH24:MI')
          || ' y no se reprogramó: sólo cambia la fecha prevista de la tarjeta.'
      )
      ORDER BY publication.scheduled_for, publication.id
    ),
    '[]'::JSONB
  )
  FROM public.sistema_zernio_publications AS publication
  WHERE publication.task_id = p_task_id
    AND publication.status = 'scheduled'
    AND publication.scheduled_for IS NOT NULL
    AND publication.scheduled_for IS DISTINCT FROM p_planned_publish_at;
$mcp_tasks_schedule_warnings$;

REVOKE ALL ON FUNCTION private.mcp_tasks_request_hash(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_remember_request(UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_replay(JSONB, TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_fold(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_range_edge(JSONB, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_type_value(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_move_blockers(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_move_refusal(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.mcp_tasks_schedule_warnings(UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Funciones existentes, desde su definición vigente
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mcp_tasks_insert_task(p_project_id uuid, p_normalized jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_insert_task$
DECLARE
  column_id_value UUID := (p_normalized ->> 'column_id')::UUID;
  next_position INTEGER;
  task_id_value UUID;
BEGIN
  PERFORM 1
  FROM public.sistema_columns AS board_column
  WHERE board_column.id = column_id_value
  FOR NO KEY UPDATE;

  SELECT COALESCE(MAX(task.orden), -1) + 1
  INTO next_position
  FROM public.sistema_tasks AS task
  WHERE task.column_id = column_id_value;

  INSERT INTO public.sistema_tasks(
    project_id,
    column_id,
    titulo,
    descripcion,
    priority,
    deadline,
    planned_publish_at,
    labels,
    assignee_id,
    estimated_hours,
    social_copy,
    type_metadata,
    task_type,
    orden
  )
  VALUES (
    p_project_id,
    column_id_value,
    p_normalized ->> 'title',
    p_normalized ->> 'description',
    p_normalized ->> 'priority',
    (p_normalized ->> 'deadline')::TIMESTAMPTZ,
    (p_normalized ->> 'planned_publish_at')::TIMESTAMPTZ,
    ARRAY(
      SELECT jsonb_array_elements_text(
        COALESCE(p_normalized -> 'labels', '[]'::JSONB)
      )
    ),
    (p_normalized ->> 'assignee_id')::UUID,
    (p_normalized ->> 'estimated_hours')::NUMERIC,
    p_normalized ->> 'social_copy',
    CASE
      WHEN jsonb_typeof(p_normalized -> 'story') = 'object'
        THEN jsonb_build_object('story', p_normalized -> 'story')
      ELSE '{}'::JSONB
    END,
    p_normalized ->> 'task_type',
    next_position
  )
  RETURNING id INTO task_id_value;

  RETURN task_id_value;
END
$mcp_tasks_insert_task$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_normalize_task(p_task jsonb, p_project_id uuid, p_default_column_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_normalize_task$
DECLARE
  text_result JSONB;
  optional_result JSONB;
  reference_result JSONB;
  story_value JSONB;
  task_type_value TEXT;
  title_value TEXT;
  description_value TEXT;
  social_copy_value TEXT;
  priority_value TEXT := 'P4';
  deadline_value TIMESTAMPTZ;
  planned_publish_value TIMESTAMPTZ;
  project_tz TEXT := 'America/Argentina/Cordoba';
  labels_value JSONB := '[]'::JSONB;
  assignee_id_value UUID;
  estimated_hours_value NUMERIC;
  column_id_value UUID;
BEGIN
  IF jsonb_typeof(COALESCE(p_task, 'null'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      p_task,
      ARRAY[
        'title',
        'description',
        'priority',
        'deadline',
        'planned_publish_at',
        'labels',
        'assignee_id',
        'assignee_query',
        'estimated_hours',
        'column_id',
        'column_query',
        'social_copy',
        'story',
        'task_type'
      ]
    )
  THEN
    RETURN private.mcp_error(
      'invalid_task',
      'Every task accepts only the documented fields.'
    );
  END IF;

  SELECT private.editorial_effective_timezone(project.timezone)
  INTO project_tz
  FROM public.sistema_projects AS project
  WHERE project.id = p_project_id;
  project_tz := COALESCE(project_tz, 'America/Argentina/Cordoba');

  IF p_task ? 'story' THEN
    optional_result := private.mcp_tasks_story_value(p_task -> 'story');
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    story_value := optional_result -> 'data';
    task_type_value := 'story';
  END IF;

  IF (p_task ? 'task_type') AND jsonb_typeof(p_task -> 'task_type') <> 'null' THEN
    task_type_value := private.mcp_tasks_type_value(p_task -> 'task_type');
    IF task_type_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_task_type',
        'task_type must be diseno, copy, video, reel, story, strategy, revision or otro.'
      );
    END IF;
  END IF;

  text_result := private.mcp_tasks_text_value(p_task, 'title', 1, 300);
  IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN text_result;
  END IF;
  title_value := text_result -> 'data' ->> 'value';

  optional_result := private.mcp_optional_text(p_task, 'description', 5000);
  IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN optional_result;
  END IF;
  description_value := optional_result -> 'data' ->> 'value';

  optional_result := private.mcp_optional_text(p_task, 'social_copy', 5000);
  IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN optional_result;
  END IF;
  social_copy_value := optional_result -> 'data' ->> 'value';

  IF (p_task ? 'priority') AND jsonb_typeof(p_task -> 'priority') <> 'null' THEN
    priority_value := private.mcp_tasks_priority_value(p_task -> 'priority');
    IF priority_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_priority',
        'priority must be P1, P2, P3 or P4.'
      );
    END IF;
  END IF;

  IF (p_task ? 'deadline') AND jsonb_typeof(p_task -> 'deadline') <> 'null' THEN
    deadline_value := private.editorial_parse_instant(p_task -> 'deadline', project_tz);
    IF deadline_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_deadline',
        'deadline must be a date or an ISO instant.'
      );
    END IF;
  END IF;

  IF (p_task ? 'planned_publish_at') AND jsonb_typeof(p_task -> 'planned_publish_at') <> 'null' THEN
    planned_publish_value := private.editorial_parse_instant(
      p_task -> 'planned_publish_at',
      project_tz
    );
    IF planned_publish_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_planned_publish_at',
        'planned_publish_at must be a date or an ISO instant.'
      );
    END IF;
  END IF;

  IF (p_task ? 'labels') AND jsonb_typeof(p_task -> 'labels') <> 'null' THEN
    optional_result := private.mcp_tasks_labels_value(p_task -> 'labels');
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    labels_value := optional_result -> 'data' -> 'value';
  END IF;

  IF (p_task ? 'estimated_hours')
    AND jsonb_typeof(p_task -> 'estimated_hours') <> 'null'
  THEN
    optional_result := private.mcp_tasks_hours_value(p_task -> 'estimated_hours');
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    estimated_hours_value := (optional_result -> 'data' ->> 'value')::NUMERIC;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'member', p_task, 'assignee_id', 'assignee_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  reference_result := private.mcp_tasks_resolve_reference(
    'column', p_task, 'column_id', 'column_query', p_project_id
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  column_id_value := COALESCE(
    (reference_result -> 'data' ->> 'id')::UUID,
    p_default_column_id
  );

  IF column_id_value IS NULL THEN
    RETURN private.mcp_error(
      'column_required',
      'Supply a column for the task or a default column for the request.'
    );
  END IF;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'title', title_value,
      'description', description_value,
      'social_copy', social_copy_value,
      'story', story_value,
      'priority', priority_value,
      'deadline', deadline_value,
      'planned_publish_at', planned_publish_value,
      'labels', labels_value,
      'assignee_id', assignee_id_value,
      'estimated_hours', estimated_hours_value,
      'column_id', column_id_value
    )
    || jsonb_strip_nulls(jsonb_build_object('task_type', task_type_value))
  );
END
$mcp_tasks_normalize_task$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_resolve_reference(p_kind text, p_request jsonb, p_id_key text, p_query_key text, p_project_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_resolve_reference$
DECLARE
  has_id BOOLEAN;
  has_query BOOLEAN;
  id_value UUID;
  query_value TEXT;
  folded_query TEXT;
  match_count INTEGER;
  match_candidates JSONB;
  exists_value BOOLEAN;
BEGIN
  has_id := (p_request ? p_id_key)
    AND jsonb_typeof(p_request -> p_id_key) <> 'null';
  has_query := (p_request ? p_query_key)
    AND jsonb_typeof(p_request -> p_query_key) <> 'null';

  IF has_id AND has_query THEN
    RETURN private.mcp_error(
      'ambiguous_' || p_kind || '_selector',
      'Supply ' || p_id_key || ' or ' || p_query_key || ', not both.'
    );
  END IF;

  IF NOT has_id AND NOT has_query THEN
    RETURN private.mcp_ok(jsonb_build_object('id', NULL));
  END IF;

  IF has_id THEN
    IF jsonb_typeof(p_request -> p_id_key) <> 'string' THEN
      RETURN private.mcp_error(
        'invalid_' || p_id_key,
        p_id_key || ' must be a UUID string.'
      );
    END IF;
    id_value := private.mcp_parse_uuid(p_request ->> p_id_key);
    IF id_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_' || p_id_key,
        p_id_key || ' must be a UUID.'
      );
    END IF;

    exists_value := CASE p_kind
      WHEN 'project' THEN EXISTS (
        SELECT 1
        FROM public.sistema_projects AS project
        WHERE project.id = id_value
      )
      WHEN 'column' THEN EXISTS (
        SELECT 1
        FROM public.sistema_columns AS board_column
        WHERE board_column.id = id_value
          AND (p_project_id IS NULL OR board_column.project_id = p_project_id)
      )
      WHEN 'member' THEN EXISTS (
        SELECT 1
        FROM public.sistema_users AS member
        WHERE member.id = id_value
          AND member.is_active
          AND member.deleted_at IS NULL
      )
      WHEN 'task' THEN EXISTS (
        SELECT 1
        FROM public.sistema_tasks AS task
        WHERE task.id = id_value
          AND (p_project_id IS NULL OR task.project_id = p_project_id)
      )
      ELSE false
    END;

    IF NOT exists_value THEN
      RETURN private.mcp_error(
        'invalid_' || p_kind,
        p_id_key || ' does not identify an eligible ' || p_kind || '.'
      );
    END IF;

    RETURN private.mcp_ok(jsonb_build_object('id', id_value));
  END IF;

  IF jsonb_typeof(p_request -> p_query_key) <> 'string' THEN
    RETURN private.mcp_error(
      'invalid_' || p_query_key,
      p_query_key || ' must be a string.'
    );
  END IF;
  query_value := BTRIM(p_request ->> p_query_key);
  IF char_length(query_value) NOT BETWEEN 1 AND 200 THEN
    RETURN private.mcp_error(
      'invalid_' || p_query_key,
      p_query_key || ' must contain 1-200 characters.'
    );
  END IF;

  folded_query := private.mcp_tasks_fold(query_value);

  IF p_kind = 'project' THEN
    SELECT
      COUNT(*)::INTEGER,
      COALESCE(
        jsonb_agg(
          jsonb_build_object('id', candidate.id, 'name', candidate.nombre)
          ORDER BY candidate.nombre, candidate.id
        ),
        '[]'::JSONB
      )
    INTO match_count, match_candidates
    FROM (
      SELECT project.id, project.nombre
      FROM public.sistema_projects AS project
      WHERE strpos(private.mcp_tasks_fold(project.nombre), folded_query) > 0
      ORDER BY project.nombre, project.id
      LIMIT 6
    ) AS candidate;
  ELSIF p_kind = 'column' THEN
    SELECT
      COUNT(*)::INTEGER,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', candidate.id,
            'name', candidate.nombre,
            'project_id', candidate.project_id
          )
          ORDER BY candidate.orden, candidate.nombre, candidate.id
        ),
        '[]'::JSONB
      )
    INTO match_count, match_candidates
    FROM (
      SELECT
        board_column.id,
        board_column.nombre,
        board_column.project_id,
        board_column.orden
      FROM public.sistema_columns AS board_column
      WHERE strpos(private.mcp_tasks_fold(board_column.nombre), folded_query) > 0
        AND (p_project_id IS NULL OR board_column.project_id = p_project_id)
      ORDER BY board_column.orden, board_column.nombre, board_column.id
      LIMIT 6
    ) AS candidate;
  ELSIF p_kind = 'member' THEN
    SELECT
      COUNT(*)::INTEGER,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', candidate.id,
            'name', candidate.nombre,
            'email', candidate.email
          )
          ORDER BY candidate.nombre, candidate.id
        ),
        '[]'::JSONB
      )
    INTO match_count, match_candidates
    FROM (
      SELECT member.id, member.nombre, member.email
      FROM public.sistema_users AS member
      WHERE member.is_active
        AND member.deleted_at IS NULL
        AND (
          strpos(private.mcp_tasks_fold(member.nombre), folded_query) > 0
          OR strpos(private.mcp_tasks_fold(member.email), folded_query) > 0
        )
      ORDER BY member.nombre, member.id
      LIMIT 6
    ) AS candidate;
  ELSIF p_kind = 'task' THEN
    SELECT
      COUNT(*)::INTEGER,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', candidate.id,
            'title', candidate.titulo,
            'project_id', candidate.project_id
          )
          ORDER BY candidate.titulo, candidate.id
        ),
        '[]'::JSONB
      )
    INTO match_count, match_candidates
    FROM (
      SELECT task.id, task.titulo, task.project_id
      FROM public.sistema_tasks AS task
      WHERE strpos(private.mcp_tasks_fold(task.titulo), folded_query) > 0
        AND (p_project_id IS NULL OR task.project_id = p_project_id)
      ORDER BY task.titulo, task.id
      LIMIT 6
    ) AS candidate;
  ELSE
    RETURN private.mcp_error(
      'invalid_reference_kind',
      'The reference kind is not supported.'
    );
  END IF;

  IF match_count = 0 THEN
    RETURN private.mcp_error(
      p_kind || '_not_found',
      p_query_key || ' did not match an eligible ' || p_kind || '.'
    );
  ELSIF match_count > 1 THEN
    RETURN private.mcp_error(
      'ambiguous_' || p_query_key,
      p_query_key || ' matched more than one ' || p_kind || '.',
      jsonb_build_object('candidates', match_candidates)
    );
  END IF;

  RETURN private.mcp_ok(
    jsonb_build_object('id', (match_candidates -> 0 ->> 'id')::UUID)
  );
END
$mcp_tasks_resolve_reference$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_summary(p_task_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_summary$
  SELECT jsonb_build_object(
    'task_id', task.id,
    'title', task.titulo,
    'story', task.type_metadata -> 'story',
    'project_id', task.project_id,
    'column_id', task.column_id,
    'task_type', task.task_type,
    'priority', task.priority,
    'deadline', task.deadline,
    'planned_publish_at', task.planned_publish_at,
    'assignee_id', task.assignee_id,
    'completed', COALESCE(task.completed, false)
  )
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
$mcp_tasks_summary$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_add_links(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_add_links$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  optional_result JSONB;
  url_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  task_id_value UUID;
  link_elements JSONB;
  link_element JSONB;
  link_count INTEGER;
  link_limit INTEGER;
  link_index INTEGER;
  normalized_links JSONB := '[]'::JSONB;
  link_id_value UUID;
  created_links JSONB := '[]'::JSONB;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_add_links',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['idempotency_key', 'task_id', 'task_query', 'links']
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'links'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, links and one task selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.add_links', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task', p_request, 'task_id', 'task_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  link_elements := p_request -> 'links';
  IF jsonb_typeof(link_elements) <> 'array' THEN
    RETURN private.mcp_error('invalid_links', 'links must be an array.');
  END IF;

  link_count := jsonb_array_length(link_elements);
  link_limit := private.mcp_config_integer('tasks_link_batch_max', 20);
  IF link_count = 0 THEN
    RETURN private.mcp_error('invalid_links', 'links must not be empty.');
  END IF;
  IF link_count > link_limit THEN
    RETURN private.mcp_error(
      'batch_too_large',
      'The link batch exceeds the configured maximum.',
      jsonb_build_object('max_links', link_limit, 'received', link_count)
    );
  END IF;

  FOR link_index IN 0 .. link_count - 1
  LOOP
    link_element := link_elements -> link_index;

    IF jsonb_typeof(link_element) = 'string' THEN
      link_element := jsonb_build_object('url', link_element);
    END IF;

    IF jsonb_typeof(link_element) <> 'object'
      OR NOT private.mcp_json_has_only_keys(link_element, ARRAY['url', 'title'])
      OR NOT (link_element ? 'url')
    THEN
      RETURN private.mcp_error(
        'invalid_links',
        'Every link is a url or an object with url and title.',
        jsonb_build_object('index', link_index)
      );
    END IF;

    url_result := private.mcp_tasks_url_value(link_element -> 'url');
    IF NOT COALESCE((url_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN private.mcp_error(
        url_result -> 'error' ->> 'code',
        'Link ' || (link_index + 1) || ' was rejected: '
          || (url_result -> 'error' ->> 'message'),
        jsonb_build_object('index', link_index)
      );
    END IF;

    optional_result := private.mcp_optional_text(link_element, 'title', 200);
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;

    normalized_links := normalized_links || jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'url', url_result -> 'data' ->> 'value',
          'title', optional_result -> 'data' ->> 'value'
        )
      )
    );
  END LOOP;

  normalized_payload := jsonb_build_object(
    'task_id', task_id_value,
    'link_count', link_count,
    'links', normalized_links
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.add_links',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(link_count)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  BEGIN
    FOR link_index IN 0 .. link_count - 1
    LOOP
      INSERT INTO public.sistema_task_links(task_id, url, titulo)
      VALUES (
        task_id_value,
        normalized_links -> link_index ->> 'url',
        normalized_links -> link_index ->> 'title'
      )
      RETURNING id INTO link_id_value;

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        link_index,
        'delete_row',
        'sistema_task_links',
        link_id_value
      );

      created_links := created_links || jsonb_build_array(
        jsonb_build_object(
          'link_id', link_id_value,
          'url', normalized_links -> link_index ->> 'url'
        )
      );
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'link_insert_failed'
      );
      RETURN private.mcp_error(
        'link_create_failed',
        'No link was added: the batch is written whole or not at all.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_task_links',
    (created_links -> 0 ->> 'link_id')::UUID,
    jsonb_build_object(
      'task_id', task_id_value,
      'link_count', link_count,
      'links', created_links
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.links.added',
    'mcp_tasks_add_links',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object('task_id', task_id_value, 'link_count', link_count)
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'link_create_failed',
      'The links could not be added.'
    );
END
$mcp_tasks_add_links$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_add_subtasks(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_add_subtasks$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  task_id_value UUID;
  subtask_elements JSONB;
  subtask_element JSONB;
  subtask_count INTEGER;
  subtask_limit INTEGER;
  subtask_index INTEGER;
  normalized_subtasks JSONB := '[]'::JSONB;
  assignee_id_value UUID;
  title_value TEXT;
  next_position INTEGER;
  subtask_id_value UUID;
  created_subtasks JSONB := '[]'::JSONB;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_add_subtasks',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['idempotency_key', 'task_id', 'task_query', 'subtasks']
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'subtasks'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, subtasks and one task selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.create_subtasks', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task', p_request, 'task_id', 'task_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  subtask_elements := p_request -> 'subtasks';
  IF jsonb_typeof(subtask_elements) <> 'array' THEN
    RETURN private.mcp_error('invalid_subtasks', 'subtasks must be an array.');
  END IF;

  subtask_count := jsonb_array_length(subtask_elements);
  subtask_limit := private.mcp_config_integer('tasks_subtask_batch_max', 50);
  IF subtask_count = 0 THEN
    RETURN private.mcp_error('invalid_subtasks', 'subtasks must not be empty.');
  END IF;
  IF subtask_count > subtask_limit THEN
    RETURN private.mcp_error(
      'batch_too_large',
      'The subtask batch exceeds the configured maximum.',
      jsonb_build_object('max_subtasks', subtask_limit, 'received', subtask_count)
    );
  END IF;

  FOR subtask_index IN 0 .. subtask_count - 1
  LOOP
    subtask_element := subtask_elements -> subtask_index;

    IF jsonb_typeof(subtask_element) = 'string' THEN
      subtask_element := jsonb_build_object('title', subtask_element);
    END IF;

    IF jsonb_typeof(subtask_element) <> 'object'
      OR NOT private.mcp_json_has_only_keys(
        subtask_element,
        ARRAY['title', 'assignee_id', 'assignee_query']
      )
    THEN
      RETURN private.mcp_error(
        'invalid_subtasks',
        'Every subtask is a title or an object with title and an assignee selector.',
        jsonb_build_object('index', subtask_index)
      );
    END IF;

    text_result := private.mcp_tasks_text_value(subtask_element, 'title', 1, 300);
    IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN private.mcp_error(
        text_result -> 'error' ->> 'code',
        'Subtask ' || (subtask_index + 1) || ' was rejected: '
          || (text_result -> 'error' ->> 'message'),
        jsonb_build_object('index', subtask_index)
      );
    END IF;
    title_value := text_result -> 'data' ->> 'value';

    reference_result := private.mcp_tasks_resolve_reference(
      'member', subtask_element, 'assignee_id', 'assignee_query'
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;

    normalized_subtasks := normalized_subtasks || jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object('title', title_value, 'assignee_id', assignee_id_value)
      )
    );
  END LOOP;

  normalized_payload := jsonb_build_object(
    'task_id', task_id_value,
    'subtask_count', subtask_count,
    'subtasks', normalized_subtasks
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.create_subtasks',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(subtask_count)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  SELECT COALESCE(MAX(subtask.orden), -1) + 1
  INTO next_position
  FROM public.sistema_subtasks AS subtask
  WHERE subtask.task_id = task_id_value;

  BEGIN
    FOR subtask_index IN 0 .. subtask_count - 1
    LOOP
      INSERT INTO public.sistema_subtasks(task_id, titulo, assignee_id, orden)
      VALUES (
        task_id_value,
        normalized_subtasks -> subtask_index ->> 'title',
        (normalized_subtasks -> subtask_index ->> 'assignee_id')::UUID,
        next_position + subtask_index
      )
      RETURNING id INTO subtask_id_value;

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        subtask_index,
        'delete_row',
        'sistema_subtasks',
        subtask_id_value
      );

      created_subtasks := created_subtasks || jsonb_build_array(
        jsonb_build_object(
          'subtask_id', subtask_id_value,
          'title', normalized_subtasks -> subtask_index ->> 'title'
        )
      );
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'subtask_insert_failed'
      );
      RETURN private.mcp_error(
        'subtask_create_failed',
        'No subtask was created: the batch is written whole or not at all.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_subtasks',
    (created_subtasks -> 0 ->> 'subtask_id')::UUID,
    jsonb_build_object(
      'task_id', task_id_value,
      'subtask_count', subtask_count,
      'subtasks', created_subtasks
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.subtasks.created',
    'mcp_tasks_add_subtasks',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object('task_id', task_id_value, 'subtask_count', subtask_count)
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'subtask_create_failed',
      'The subtasks could not be created.'
    );
END
$mcp_tasks_add_subtasks$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_apply_batch_update(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_apply_batch_update$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  actor_name_value TEXT;
  client_id_value UUID;
  idempotency_uuid UUID;
  replay_result JSONB;
  token_result JSONB;
  token_payload JSONB;
  ops JSONB;
  op_count INTEGER;
  batch_limit INTEGER;
  op_index INTEGER;
  op_item JSONB;
  op_changes JSONB;
  task_id_value UUID;
  seen_task_ids UUID[] := '{}';
  task_row public.sistema_tasks%ROWTYPE;
  project_tz TEXT;
  reference_result JSONB;
  new_col_id UUID;
  dest_col_ids UUID[] := '{}';
  new_assignee_id UUID;
  new_deadline TIMESTAMPTZ;
  new_planned_publish TIMESTAMPTZ;
  new_priority TEXT;
  new_completed BOOLEAN;
  set_col BOOLEAN;
  set_assignee BOOLEAN;
  set_deadline BOOLEAN;
  set_planned_publish BOOLEAN;
  set_priority BOOLEAN;
  set_completed BOOLEAN;
  resolved_ops JSONB := '[]'::JSONB;
  sorted_ops JSONB;
  ops_hash TEXT;
  reason_value TEXT;
  normalized_payload JSONB;
  payload_hash_value TEXT;
  existing_op private.mcp_operations%ROWTYPE;
  open_result JSONB;
  operation_id_value UUID;
  expected_entry JSONB;
  expected_hash TEXT;
  actual_hash TEXT;
  locked_count INTEGER := 0;
  conflicts JSONB := '[]'::JSONB;
  dest_col_id UUID;
  next_position INTEGER;
  previous_snapshot JSONB;
  after_snapshot JSONB;
  move_blockers JSONB;
  schedule_warnings JSONB;
  changed_fields TEXT[];
  updated_summaries JSONB := '[]'::JSONB;
  first_task_id UUID;
  undo_ordinal INTEGER := 0;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['idempotency_key', 'preview_token', 'operations', 'reason']
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'preview_token'
      AND p_request ? 'operations'
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Se requieren idempotency_key, preview_token y operations.'
    );
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_apply_batch_update',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  client_id_value := (context_data ->> 'client_id')::UUID;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error('invalid_idempotency_key', 'idempotency_key debe ser un UUID.');
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.apply_batch_update', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  token_result := private.editorial_batch_verify_token(
    p_request ->> 'preview_token',
    actor_id_value,
    client_id_value
  );
  IF NOT COALESCE((token_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN token_result;
  END IF;
  token_payload := token_result -> 'data';

  reason_value := left(NULLIF(BTRIM(p_request ->> 'reason'), ''), 300);

  ops := p_request -> 'operations';
  IF jsonb_typeof(ops) <> 'array' THEN
    RETURN private.mcp_error('invalid_operations', 'operations debe ser un arreglo.');
  END IF;

  op_count := jsonb_array_length(ops);
  batch_limit := private.mcp_config_integer('tasks_batch_max', 50);
  IF op_count = 0 THEN
    RETURN private.mcp_error('invalid_operations', 'operations no puede estar vacío.');
  END IF;
  IF op_count > batch_limit THEN
    RETURN private.mcp_error(
      'batch_too_large',
      'El lote supera el límite configurado.',
      jsonb_build_object('max_operations', batch_limit, 'received', op_count)
    );
  END IF;

  FOR op_index IN 0 .. op_count - 1 LOOP
    op_item := ops -> op_index;
    IF jsonb_typeof(op_item) <> 'object'
      OR NOT private.mcp_json_has_only_keys(op_item, ARRAY['task_id', 'changes'])
      OR NOT (op_item ? 'task_id' AND op_item ? 'changes')
    THEN
      RETURN private.mcp_error('invalid_operation', 'Cada operación debe incluir task_id y changes.');
    END IF;

    task_id_value := private.mcp_parse_uuid(op_item ->> 'task_id');
    IF task_id_value IS NULL THEN
      RETURN private.mcp_error('invalid_task_id', 'task_id inválido.');
    END IF;
    IF task_id_value = ANY(seen_task_ids) THEN
      RETURN private.mcp_error('duplicate_task_in_batch', 'No se permiten tarjetas duplicadas.');
    END IF;
    seen_task_ids := array_append(seen_task_ids, task_id_value);

    op_changes := op_item -> 'changes';
    IF jsonb_typeof(op_changes) <> 'object'
      OR NOT private.mcp_json_has_only_keys(
        op_changes,
        ARRAY['column_id', 'column_query', 'assignee_id', 'assignee_query', 'deadline', 'planned_publish_at', 'priority', 'completed']
      )
    THEN
      RETURN private.mcp_error('invalid_changes', 'changes contiene campos no permitidos.');
    END IF;

    SELECT task.* INTO task_row
    FROM public.sistema_tasks AS task
    WHERE task.id = task_id_value;
    IF NOT FOUND THEN
      RETURN private.mcp_error('task_not_found', 'Tarjeta inexistente: ' || task_id_value::TEXT);
    END IF;

    SELECT private.editorial_effective_timezone(project.timezone)
    INTO project_tz
    FROM public.sistema_projects AS project
    WHERE project.id = task_row.project_id;
    project_tz := COALESCE(project_tz, 'America/Argentina/Cordoba');

    set_col := false;
    set_assignee := false;
    set_deadline := false;
    set_planned_publish := false;
    set_priority := false;
    set_completed := false;
    new_col_id := NULL;
    new_assignee_id := NULL;
    new_deadline := NULL;
    new_planned_publish := NULL;
    new_priority := NULL;
    new_completed := NULL;

    IF (op_changes ? 'column_id') OR (op_changes ? 'column_query') THEN
      reference_result := private.mcp_tasks_resolve_reference(
        'column', op_changes, 'column_id', 'column_query', task_row.project_id
      );
      IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN reference_result;
      END IF;
      new_col_id := (reference_result -> 'data' ->> 'id')::UUID;
      IF new_col_id IS NULL THEN
        RETURN private.mcp_error('invalid_column', 'Columna inválida para el proyecto.');
      END IF;
      set_col := true;
      dest_col_ids := array_append(dest_col_ids, new_col_id);
    END IF;

    IF jsonb_typeof(op_changes -> 'assignee_id') = 'null'
      AND COALESCE(jsonb_typeof(op_changes -> 'assignee_query'), 'null') <> 'null'
    THEN
      RETURN private.mcp_error(
        'ambiguous_member_selector',
        'Supply assignee_id null to clear the assignee or assignee_query to set one, not both.'
      );
    END IF;

    IF (op_changes ? 'assignee_id') AND jsonb_typeof(op_changes -> 'assignee_id') = 'null' THEN
      new_assignee_id := NULL;
      set_assignee := true;
    ELSIF (op_changes ? 'assignee_id') OR (op_changes ? 'assignee_query') THEN
      reference_result := private.mcp_tasks_resolve_reference(
        'member', op_changes, 'assignee_id', 'assignee_query'
      );
      IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN reference_result;
      END IF;
      new_assignee_id := (reference_result -> 'data' ->> 'id')::UUID;
      set_assignee := true;
    END IF;

    IF op_changes ? 'deadline' THEN
      IF jsonb_typeof(op_changes -> 'deadline') <> 'null' THEN
        new_deadline := private.editorial_parse_instant(op_changes -> 'deadline', project_tz);
        IF new_deadline IS NULL THEN
          RETURN private.mcp_error('invalid_deadline', 'deadline inválido.');
        END IF;
      END IF;
      set_deadline := true;
    END IF;

    IF op_changes ? 'planned_publish_at' THEN
      IF jsonb_typeof(op_changes -> 'planned_publish_at') <> 'null' THEN
        new_planned_publish := private.editorial_parse_instant(
          op_changes -> 'planned_publish_at',
          project_tz
        );
        IF new_planned_publish IS NULL THEN
          RETURN private.mcp_error('invalid_planned_publish_at', 'planned_publish_at inválido.');
        END IF;
      END IF;
      set_planned_publish := true;
    END IF;

    IF op_changes ? 'priority' THEN
      new_priority := private.mcp_tasks_priority_value(op_changes -> 'priority');
      IF new_priority IS NULL THEN
        RETURN private.mcp_error('invalid_priority', 'priority inválido.');
      END IF;
      set_priority := true;
    END IF;

    IF op_changes ? 'completed' THEN
      IF jsonb_typeof(op_changes -> 'completed') <> 'boolean' THEN
        RETURN private.mcp_error('invalid_completed', 'completed debe ser booleano.');
      END IF;
      new_completed := (op_changes ->> 'completed')::BOOLEAN;
      set_completed := true;
    END IF;

    resolved_ops := resolved_ops || jsonb_build_array(
      jsonb_build_object(
        'task_id', task_row.id::TEXT,
        'has_col', set_col,
        'column_id', CASE WHEN set_col THEN new_col_id::TEXT ELSE NULL END,
        'has_assignee', set_assignee,
        'assignee_id', CASE WHEN set_assignee THEN new_assignee_id::TEXT ELSE NULL END,
        'has_deadline', set_deadline,
        'deadline_utc', CASE WHEN set_deadline AND new_deadline IS NOT NULL THEN to_char(new_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE NULL END,
        'has_planned_publish', set_planned_publish,
        'planned_publish_utc', CASE WHEN set_planned_publish AND new_planned_publish IS NOT NULL THEN to_char(new_planned_publish AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE NULL END,
        'has_priority', set_priority,
        'priority', CASE WHEN set_priority THEN new_priority ELSE NULL END,
        'has_completed', set_completed,
        'completed', CASE WHEN set_completed THEN new_completed ELSE NULL END
      )
    );
  END LOOP;

  SELECT COALESCE(jsonb_agg(item ORDER BY (item ->> 'task_id')), '[]'::JSONB)
  INTO sorted_ops
  FROM jsonb_array_elements(resolved_ops) AS item;

  ops_hash := encode(
    pg_catalog.sha256(convert_to(sorted_ops::TEXT, 'UTF8')),
    'hex'
  );

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'ops_hash', ops_hash,
      'operations', sorted_ops,
      'reason', reason_value
    )
  );
  payload_hash_value := encode(
    pg_catalog.sha256(convert_to(normalized_payload::TEXT, 'UTF8')),
    'hex'
  );

  -- Check idempotent replay BEFORE checking current task state hashes so a retry
  -- after timeout returns the original committed result rather than false conflict.
  SELECT op.* INTO existing_op
  FROM private.mcp_operations AS op
  WHERE op.user_id = actor_id_value
    AND op.client_id = client_id_value
    AND op.operation_type = 'tasks.apply_batch_update'
    AND op.idempotency_key = idempotency_uuid::TEXT
    AND op.status IN ('committed', 'voided')
  FOR UPDATE;

  IF FOUND THEN
    IF existing_op.payload_hash <> payload_hash_value THEN
      RETURN private.mcp_error(
        'idempotency_conflict',
        'La clave de idempotencia ya corresponde a otro lote diferente.',
        jsonb_build_object('operation_id', existing_op.id)
      );
    END IF;
    RETURN private.mcp_ok(
      private.mcp_direct_operation_view(existing_op.id)
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  IF ops_hash <> (token_payload ->> 'oh') THEN
    RETURN private.mcp_error(
      'preview_mismatch',
      'Las operaciones enviadas no coinciden con la vista previa firmada.'
    );
  END IF;

  -- Lock destination columns first in deterministic order to serialize MAX(orden)+1.
  IF cardinality(dest_col_ids) > 0 THEN
    PERFORM col.id
    FROM public.sistema_columns AS col
    WHERE col.id = ANY(dest_col_ids)
    ORDER BY col.id ASC
    FOR NO KEY UPDATE;
  END IF;

  -- Lock all target tasks in deterministic order and validate ACL + concurrency hashes.
  FOR task_row IN
    SELECT task.*
    FROM public.sistema_tasks AS task
    WHERE task.id = ANY(seen_task_ids)
    ORDER BY task.id ASC
    FOR UPDATE
  LOOP
    locked_count := locked_count + 1;
    IF NOT public.sistema_can_write_project(task_row.project_id, actor_id_value) THEN
      RETURN private.mcp_error(
        'forbidden',
        'Ya no tenés permisos de escritura sobre la tarjeta ' || task_row.id::TEXT
      );
    END IF;

    SELECT elem
    INTO expected_entry
    FROM jsonb_array_elements(token_payload -> 'tasks') AS elem
    WHERE (elem ->> 'task_id') = task_row.id::TEXT
    LIMIT 1;

    expected_hash := expected_entry ->> 'state_hash';
    actual_hash := private.mcp_task_state_hash(task_row);

    IF expected_hash IS NULL OR expected_hash <> actual_hash THEN
      conflicts := conflicts || jsonb_build_array(
        jsonb_build_object(
          'task_id', task_row.id,
          'title', task_row.titulo,
          'expected_hash', expected_hash,
          'actual_hash', actual_hash,
          'current_updated_at', task_row.updated_at
        )
      );
    END IF;
  END LOOP;

  IF locked_count <> op_count THEN
    RETURN private.mcp_error(
      'concurrent_modification',
      'Al menos una tarjeta fue eliminada desde la vista previa; no se aplicó ningún cambio.',
      jsonb_build_object('expected_count', op_count, 'locked_count', locked_count)
    );
  END IF;

  IF jsonb_array_length(conflicts) > 0 THEN
    -- El conflicto puede ser este mismo lote, aplicado por otro intento
    -- mientras éste esperaba los bloqueos.
    replay_result := private.mcp_tasks_replay(
      context_data, 'tasks.apply_batch_update', idempotency_uuid, p_request
    );
    IF replay_result IS NOT NULL THEN
      RETURN replay_result;
    END IF;

    PERFORM private.mcp_audit_event(
      'tasks.batch_update.conflict',
      'mcp_tasks_apply_batch_update',
      'denied',
      actor_id_value,
      client_id_value,
      (context_data ->> 'session_id')::UUID,
      NULL,
      'tasks.write',
      jsonb_build_object('conflicts', conflicts)
    );
    RETURN private.mcp_error(
      'concurrent_modification',
      'Al menos una tarjeta fue modificada desde la vista previa; no se aplicó ningún cambio.',
      jsonb_build_object('conflicts', conflicts)
    );
  END IF;

  move_blockers := private.mcp_tasks_move_blockers((
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'task_id', item -> 'task_id',
          'column_id', item -> 'column_id',
          'completed', item -> 'completed'
        )
      ),
      '[]'::JSONB
    )
    FROM jsonb_array_elements(sorted_ops) AS item
  ));
  IF jsonb_array_length(move_blockers) > 0 THEN
    RETURN private.mcp_tasks_move_refusal(move_blockers);
  END IF;

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.apply_batch_update',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(op_count)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  SELECT member.nombre INTO actor_name_value
  FROM public.sistema_users AS member
  WHERE member.id = actor_id_value;

  PERFORM pg_catalog.set_config('quepia.actor_user_id', actor_id_value::TEXT, true);
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', operation_id_value::TEXT, true);

  BEGIN
    FOR op_item IN
      SELECT elem
      FROM jsonb_array_elements(sorted_ops) AS elem
      ORDER BY (elem ->> 'task_id') ASC
    LOOP
      task_id_value := (op_item ->> 'task_id')::UUID;
      IF first_task_id IS NULL THEN
        first_task_id := task_id_value;
      END IF;

      SELECT task.* INTO task_row
      FROM public.sistema_tasks AS task
      WHERE task.id = task_id_value;

      previous_snapshot := private.mcp_tasks_snapshot(task_id_value);
      set_col := COALESCE((op_item ->> 'has_col')::BOOLEAN, false)
        AND (op_item ->> 'column_id')::UUID IS DISTINCT FROM task_row.column_id;
      set_assignee := COALESCE((op_item ->> 'has_assignee')::BOOLEAN, false)
        AND (op_item ->> 'assignee_id')::UUID IS DISTINCT FROM task_row.assignee_id;
      set_deadline := COALESCE((op_item ->> 'has_deadline')::BOOLEAN, false)
        AND (op_item ->> 'deadline_utc')::TIMESTAMPTZ IS DISTINCT FROM task_row.deadline;
      set_planned_publish := COALESCE((op_item ->> 'has_planned_publish')::BOOLEAN, false)
        AND (op_item ->> 'planned_publish_utc')::TIMESTAMPTZ IS DISTINCT FROM task_row.planned_publish_at;
      set_priority := COALESCE((op_item ->> 'has_priority')::BOOLEAN, false)
        AND (op_item ->> 'priority') IS DISTINCT FROM task_row.priority;
      set_completed := COALESCE((op_item ->> 'has_completed')::BOOLEAN, false)
        AND (op_item ->> 'completed')::BOOLEAN IS DISTINCT FROM COALESCE(task_row.completed, false);

      IF set_col THEN
        dest_col_id := (op_item ->> 'column_id')::UUID;
        SELECT COALESCE(MAX(task.orden), -1) + 1
        INTO next_position
        FROM public.sistema_tasks AS task
        WHERE task.column_id = dest_col_id;
      END IF;

      UPDATE public.sistema_tasks AS task
      SET
        column_id = CASE WHEN set_col THEN dest_col_id ELSE task.column_id END,
        orden = CASE WHEN set_col THEN next_position ELSE task.orden END,
        assignee_id = CASE WHEN set_assignee THEN (op_item ->> 'assignee_id')::UUID ELSE task.assignee_id END,
        deadline = CASE WHEN set_deadline THEN (op_item ->> 'deadline_utc')::TIMESTAMPTZ ELSE task.deadline END,
        planned_publish_at = CASE WHEN set_planned_publish THEN (op_item ->> 'planned_publish_utc')::TIMESTAMPTZ ELSE task.planned_publish_at END,
        priority = CASE WHEN set_priority THEN (op_item ->> 'priority') ELSE task.priority END,
        completed = CASE WHEN set_completed THEN (op_item ->> 'completed')::BOOLEAN ELSE task.completed END,
        completed_at = CASE
          WHEN set_completed AND COALESCE((op_item ->> 'completed')::BOOLEAN, false)
            THEN COALESCE(task.completed_at, clock_timestamp())
          WHEN set_completed THEN NULL
          ELSE task.completed_at
        END
      WHERE task.id = task_id_value;

      after_snapshot := private.mcp_tasks_snapshot(task_id_value);
      changed_fields := array_remove(ARRAY[
        CASE WHEN set_col THEN 'column_id' END,
        CASE WHEN set_assignee THEN 'assignee_id' END,
        CASE WHEN set_deadline THEN 'deadline' END,
        CASE WHEN set_planned_publish THEN 'planned_publish_at' END,
        CASE WHEN set_priority THEN 'priority' END,
        CASE WHEN set_completed THEN 'completed' END
      ]::TEXT[], NULL);

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        undo_ordinal,
        'restore_row',
        'sistema_tasks',
        task_id_value,
        previous_snapshot
      );
      undo_ordinal := undo_ordinal + 1;

      INSERT INTO public.sistema_kanban_change_log(
        project_id,
        task_id,
        actor_id,
        actor_name,
        source,
        mcp_operation_id,
        mcp_client_id,
        before_state,
        after_state,
        changed_fields,
        reason
      )
      VALUES (
        task_row.project_id,
        task_id_value,
        actor_id_value,
        actor_name_value,
        'mcp',
        operation_id_value,
        client_id_value,
        previous_snapshot,
        after_snapshot,
        changed_fields,
        reason_value
      );

      schedule_warnings := '[]'::JSONB;
      IF set_planned_publish THEN
        SELECT private.mcp_tasks_schedule_warnings(
          task_id_value,
          (op_item ->> 'planned_publish_utc')::TIMESTAMPTZ,
          private.editorial_effective_timezone(project.timezone)
        )
        INTO schedule_warnings
        FROM public.sistema_projects AS project
        WHERE project.id = task_row.project_id;
      END IF;

      updated_summaries := updated_summaries || jsonb_build_array(
        private.mcp_tasks_summary(task_id_value)
        || CASE
          WHEN jsonb_array_length(schedule_warnings) > 0
            THEN jsonb_build_object('warnings', schedule_warnings)
          ELSE '{}'::JSONB
        END
      );
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'batch_update_failed'
      );
      PERFORM private.mcp_audit_event(
        'tasks.batch.update_failed',
        'mcp_tasks_apply_batch_update',
        'failed',
        actor_id_value,
        client_id_value,
        (context_data ->> 'session_id')::UUID,
        operation_id_value,
        'tasks.write',
        jsonb_build_object('sqlstate', SQLSTATE)
      );
      RETURN private.mcp_error(
        'batch_update_failed',
        'No se aplicó ningún cambio del lote.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_tasks',
    first_task_id,
    jsonb_build_object(
      'task_count', op_count,
      'tasks', updated_summaries
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.batch.updated',
    'mcp_tasks_apply_batch_update',
    'success',
    actor_id_value,
    client_id_value,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'task_count', op_count,
      'ops_hash', ops_hash,
      'idempotency_key', idempotency_uuid
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
END
$mcp_tasks_apply_batch_update$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_column(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_create_column$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  project_id_value UUID;
  name_value TEXT;
  wip_limit_value INTEGER;
  next_position INTEGER;
  column_id_value UUID;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.structure.write',
    'mcp_tasks_create_column',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'project_id',
        'project_query',
        'name',
        'wip_limit'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'name'
      AND (p_request ? 'project_id' OR p_request ? 'project_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, name and one project selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.create_column', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  project_id_value := (reference_result -> 'data' ->> 'id')::UUID;
  IF project_id_value IS NULL THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Exactly one project selector is required.'
    );
  END IF;

  text_result := private.mcp_tasks_text_value(p_request, 'name', 1, 120);
  IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN text_result;
  END IF;
  name_value := text_result -> 'data' ->> 'value';

  IF (p_request ? 'wip_limit')
    AND jsonb_typeof(p_request -> 'wip_limit') <> 'null'
  THEN
    IF jsonb_typeof(p_request -> 'wip_limit') <> 'number'
      OR (p_request ->> 'wip_limit') !~ '^[0-9]+$'
    THEN
      RETURN private.mcp_error(
        'invalid_wip_limit',
        'wip_limit must be a positive integer.'
      );
    END IF;
    wip_limit_value := (p_request ->> 'wip_limit')::INTEGER;
    IF wip_limit_value NOT BETWEEN 1 AND 999 THEN
      RETURN private.mcp_error(
        'invalid_wip_limit',
        'wip_limit must be between 1 and 999.'
      );
    END IF;
  END IF;

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'project_id', project_id_value,
      'name', name_value,
      'wip_limit', wip_limit_value
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.create_column',
    'tasks.structure.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  IF EXISTS (
    SELECT 1
    FROM public.sistema_columns AS board_column
    WHERE board_column.project_id = project_id_value
      AND LOWER(board_column.nombre) = LOWER(name_value)
  ) THEN
    PERFORM private.mcp_direct_operation_fail(operation_id_value, 'column_already_exists');
    RETURN private.mcp_error(
      'column_already_exists',
      'The project already has a column with that name.'
    );
  END IF;

  SELECT COALESCE(MAX(board_column.orden), -1) + 1
  INTO next_position
  FROM public.sistema_columns AS board_column
  WHERE board_column.project_id = project_id_value;

  INSERT INTO public.sistema_columns(project_id, nombre, orden, wip_limit)
  VALUES (project_id_value, name_value, next_position, wip_limit_value)
  RETURNING id INTO column_id_value;

  PERFORM private.mcp_tasks_record_undo(
    operation_id_value,
    0,
    'delete_row',
    'sistema_columns',
    column_id_value
  );

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_columns',
    column_id_value,
    jsonb_build_object(
      'column_id', column_id_value,
      'project_id', project_id_value,
      'name', name_value,
      'position', next_position
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.column.created',
    'mcp_tasks_create_column',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.structure.write',
    jsonb_build_object(
      'column_id', column_id_value,
      'project_id', project_id_value
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'column_create_failed',
      'The column could not be created.'
    );
END
$mcp_tasks_create_column$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_project(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_create_project$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  text_result JSONB;
  optional_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  name_value TEXT;
  description_value TEXT;
  parent_id_value UUID;
  column_elements JSONB;
  column_names TEXT[] := ARRAY[
    'PLANIFICACION',
    'MATERIAL A PRODUCIR',
    'EDICION',
    'LISTO PARA PUBLICAR'
  ];
  column_index INTEGER;
  column_name TEXT;
  column_id_value UUID;
  created_columns JSONB := '[]'::JSONB;
  project_id_value UUID;
  undo_ordinal INTEGER := 1;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.structure.write',
    'mcp_tasks_create_project',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'name',
        'description',
        'parent_project_id',
        'parent_project_query',
        'columns'
      ]
    )
    OR NOT (p_request ? 'idempotency_key' AND p_request ? 'name')
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key and name are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.create_project', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  text_result := private.mcp_tasks_text_value(p_request, 'name', 1, 200);
  IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN text_result;
  END IF;
  name_value := text_result -> 'data' ->> 'value';

  optional_result := private.mcp_optional_text(p_request, 'description', 2000);
  IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN optional_result;
  END IF;
  description_value := optional_result -> 'data' ->> 'value';

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'parent_project_id', 'parent_project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  parent_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  IF (p_request ? 'columns') AND jsonb_typeof(p_request -> 'columns') <> 'null'
  THEN
    column_elements := p_request -> 'columns';
    IF jsonb_typeof(column_elements) <> 'array'
      OR jsonb_array_length(column_elements) NOT BETWEEN 1 AND 12
    THEN
      RETURN private.mcp_error(
        'invalid_columns',
        'columns must be an array of 1-12 column names.'
      );
    END IF;

    column_names := ARRAY[]::TEXT[];
    FOR column_index IN 0 .. jsonb_array_length(column_elements) - 1
    LOOP
      IF jsonb_typeof(column_elements -> column_index) <> 'string' THEN
        RETURN private.mcp_error(
          'invalid_columns',
          'Every column name must be a string.'
        );
      END IF;
      column_name := BTRIM(column_elements ->> column_index);
      IF char_length(column_name) NOT BETWEEN 1 AND 120 THEN
        RETURN private.mcp_error(
          'invalid_columns',
          'Every column name must contain 1-120 characters.'
        );
      END IF;
      IF column_name = ANY(column_names) THEN
        RETURN private.mcp_error(
          'invalid_columns',
          'Column names must not repeat.'
        );
      END IF;
      column_names := column_names || column_name;
    END LOOP;
  END IF;

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'name', name_value,
      'description', description_value,
      'parent_project_id', parent_id_value,
      'columns', to_jsonb(column_names)
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.create_project',
    'tasks.structure.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  IF EXISTS (
    SELECT 1
    FROM public.sistema_projects AS project
    WHERE LOWER(project.nombre) = LOWER(name_value)
      AND project.parent_id IS NOT DISTINCT FROM parent_id_value
  ) THEN
    PERFORM private.mcp_direct_operation_fail(operation_id_value, 'project_already_exists');
    RETURN private.mcp_error(
      'project_already_exists',
      'A project with that name already exists at the same level.'
    );
  END IF;

  BEGIN
    INSERT INTO public.sistema_projects(nombre, descripcion, parent_id, owner_id)
    VALUES (
      name_value,
      description_value,
      parent_id_value,
      (context_data ->> 'user_id')::UUID
    )
    RETURNING id INTO project_id_value;

    PERFORM private.mcp_tasks_record_undo(
      operation_id_value,
      0,
      'delete_row',
      'sistema_projects',
      project_id_value
    );

    FOR column_index IN 1 .. array_length(column_names, 1)
    LOOP
      INSERT INTO public.sistema_columns(project_id, nombre, orden)
      VALUES (project_id_value, column_names[column_index], column_index - 1)
      RETURNING id INTO column_id_value;

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        undo_ordinal,
        'delete_row',
        'sistema_columns',
        column_id_value
      );
      undo_ordinal := undo_ordinal + 1;

      created_columns := created_columns || jsonb_build_array(
        jsonb_build_object(
          'column_id', column_id_value,
          'name', column_names[column_index]
        )
      );
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'project_insert_failed'
      );
      RETURN private.mcp_error(
        'project_create_failed',
        'The project could not be created.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_projects',
    project_id_value,
    jsonb_build_object(
      'project_id', project_id_value,
      'name', name_value,
      'columns', created_columns
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.project.created',
    'mcp_tasks_create_project',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.structure.write',
    jsonb_build_object(
      'project_id', project_id_value,
      'column_count', jsonb_array_length(created_columns)
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'project_create_failed',
      'The project could not be created.'
    );
END
$mcp_tasks_create_project$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_task(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_create_task$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  target_result JSONB;
  normalize_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  project_id_value UUID;
  column_id_value UUID;
  normalized JSONB;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  task_id_value UUID;
  actor_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_create_task',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'project_id',
        'project_query',
        'column_id',
        'column_query',
        'title',
        'description',
        'priority',
        'deadline',
        'planned_publish_at',
        'labels',
        'assignee_id',
        'assignee_query',
        'estimated_hours',
        'social_copy',
        'story',
        'task_type'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'title'
      AND (p_request ? 'project_id' OR p_request ? 'project_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, title and one project selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.create_task', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  target_result := private.mcp_tasks_resolve_target(p_request);
  IF NOT COALESCE((target_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN target_result;
  END IF;
  project_id_value := (target_result -> 'data' ->> 'project_id')::UUID;
  column_id_value := (target_result -> 'data' ->> 'column_id')::UUID;

  IF NOT public.sistema_can_write_project(project_id_value, actor_id_value) THEN
    RETURN private.mcp_error(
      'forbidden',
      'You do not have write permission on this project.'
    );
  END IF;

  normalize_result := private.mcp_tasks_normalize_task(
    p_request
      - 'idempotency_key'
      - 'project_id'
      - 'project_query'
      - 'column_id'
      - 'column_query',
    project_id_value,
    column_id_value
  );
  IF NOT COALESCE((normalize_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN normalize_result;
  END IF;
  normalized := normalize_result -> 'data';

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object('project_id', project_id_value, 'task', normalized)
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.create_task',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  PERFORM pg_catalog.set_config('quepia.actor_user_id', actor_id_value::TEXT, true);
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', operation_id_value::TEXT, true);

  BEGIN
    task_id_value := private.mcp_tasks_insert_task(project_id_value, normalized);
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'task_insert_failed'
      );
      PERFORM private.mcp_audit_event(
        'tasks.task.create_failed',
        'mcp_tasks_create_task',
        'failed',
        actor_id_value,
        (context_data ->> 'client_id')::UUID,
        (context_data ->> 'session_id')::UUID,
        operation_id_value,
        'tasks.write',
        jsonb_build_object('sqlstate', SQLSTATE)
      );
      RETURN private.mcp_error(
        'task_create_failed',
        'The task could not be created.'
      );
  END;

  PERFORM private.mcp_tasks_record_undo(
    operation_id_value,
    0,
    'delete_row',
    'sistema_tasks',
    task_id_value
  );

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_tasks',
    task_id_value,
    private.mcp_tasks_summary(task_id_value)
  );

  PERFORM private.mcp_audit_event(
    'tasks.task.created',
    'mcp_tasks_create_task',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'task_id', task_id_value,
      'project_id', project_id_value,
      'idempotency_key', idempotency_uuid
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'tasks.task.create_failed',
      'mcp_tasks_create_task',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      operation_id_value,
      'tasks.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'task_create_failed',
      'The task could not be created.'
    );
END
$mcp_tasks_create_task$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_tasks_batch(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_create_tasks_batch$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  target_result JSONB;
  normalize_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  project_id_value UUID;
  column_id_value UUID;
  task_elements JSONB;
  task_count INTEGER;
  batch_limit INTEGER;
  normalized_tasks JSONB := '[]'::JSONB;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  task_index INTEGER;
  task_id_value UUID;
  created_tasks JSONB := '[]'::JSONB;
  actor_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_create_tasks_batch',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'project_id',
        'project_query',
        'column_id',
        'column_query',
        'tasks'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'tasks'
      AND (p_request ? 'project_id' OR p_request ? 'project_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, tasks and one project selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.create_tasks_batch', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  task_elements := p_request -> 'tasks';
  IF jsonb_typeof(task_elements) <> 'array' THEN
    RETURN private.mcp_error('invalid_tasks', 'tasks must be an array.');
  END IF;

  task_count := jsonb_array_length(task_elements);
  batch_limit := private.mcp_config_integer('tasks_batch_max', 50);
  IF task_count = 0 THEN
    RETURN private.mcp_error('invalid_tasks', 'tasks must not be empty.');
  END IF;
  IF task_count > batch_limit THEN
    RETURN private.mcp_error(
      'batch_too_large',
      'The batch exceeds the configured maximum.',
      jsonb_build_object('max_tasks', batch_limit, 'received', task_count)
    );
  END IF;

  target_result := private.mcp_tasks_resolve_target(p_request);
  IF NOT COALESCE((target_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN target_result;
  END IF;
  project_id_value := (target_result -> 'data' ->> 'project_id')::UUID;
  column_id_value := (target_result -> 'data' ->> 'column_id')::UUID;

  IF NOT public.sistema_can_write_project(project_id_value, actor_id_value) THEN
    RETURN private.mcp_error(
      'forbidden',
      'You do not have write permission on this project.'
    );
  END IF;

  FOR task_index IN 0 .. task_count - 1
  LOOP
    normalize_result := private.mcp_tasks_normalize_task(
      task_elements -> task_index,
      project_id_value,
      column_id_value
    );
    IF NOT COALESCE((normalize_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN private.mcp_error(
        normalize_result -> 'error' ->> 'code',
        'Task ' || (task_index + 1) || ' of the batch was rejected: '
          || (normalize_result -> 'error' ->> 'message'),
        jsonb_build_object(
          'index', task_index,
          'details', normalize_result -> 'error' -> 'details'
        )
      );
    END IF;
    normalized_tasks := normalized_tasks
      || jsonb_build_array(normalize_result -> 'data');
  END LOOP;

  normalized_payload := jsonb_build_object(
    'project_id', project_id_value,
    'task_count', task_count,
    'tasks', normalized_tasks
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.create_tasks_batch',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(task_count)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  PERFORM pg_catalog.set_config('quepia.actor_user_id', actor_id_value::TEXT, true);
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', operation_id_value::TEXT, true);

  BEGIN
    FOR task_index IN 0 .. task_count - 1
    LOOP
      task_id_value := private.mcp_tasks_insert_task(
        project_id_value,
        normalized_tasks -> task_index
      );

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        task_index,
        'delete_row',
        'sistema_tasks',
        task_id_value
      );

      created_tasks := created_tasks
        || jsonb_build_array(private.mcp_tasks_summary(task_id_value));
    END LOOP;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'task_batch_insert_failed'
      );
      PERFORM private.mcp_audit_event(
        'tasks.batch.create_failed',
        'mcp_tasks_create_tasks_batch',
        'failed',
        actor_id_value,
        (context_data ->> 'client_id')::UUID,
        (context_data ->> 'session_id')::UUID,
        operation_id_value,
        'tasks.write',
        jsonb_build_object('sqlstate', SQLSTATE, 'task_count', task_count)
      );
      RETURN private.mcp_error(
        'task_batch_failed',
        'No task was created: the batch is written whole or not at all.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_tasks',
    (created_tasks -> 0 ->> 'task_id')::UUID,
    jsonb_build_object('task_count', task_count, 'tasks', created_tasks)
  );

  PERFORM private.mcp_audit_event(
    'tasks.batch.created',
    'mcp_tasks_create_tasks_batch',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'project_id', project_id_value,
      'task_count', task_count,
      'idempotency_key', idempotency_uuid
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'tasks.batch.create_failed',
      'mcp_tasks_create_tasks_batch',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      operation_id_value,
      'tasks.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'task_batch_failed',
      'No task was created: the batch is written whole or not at all.'
    );
END
$mcp_tasks_create_tasks_batch$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_get_task(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_get_task$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  task_id_value UUID;
  task_row public.sistema_tasks%ROWTYPE;
  project_tz TEXT := 'America/Argentina/Cordoba';
  actor_id_value UUID;
  detail JSONB;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['task_id', 'task_query', 'project_id', 'project_query']
    )
    OR NOT (p_request ? 'task_id' OR p_request ? 'task_query')
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Exactly one task selector is required.'
    );
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_tasks_get_task',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task',
    p_request,
    'task_id',
    'task_query',
    (reference_result -> 'data' ->> 'id')::UUID
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  SELECT task.*
  INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = task_id_value;

  IF NOT FOUND THEN
    RETURN private.mcp_error('task_not_found', 'The task no longer exists.');
  END IF;

  IF NOT public.sistema_can_access_project(task_row.project_id, actor_id_value) THEN
    RETURN private.mcp_error(
      'forbidden',
      'You do not have read access to this project.'
    );
  END IF;

  SELECT private.editorial_effective_timezone(project.timezone)
  INTO project_tz
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;
  project_tz := COALESCE(project_tz, 'America/Argentina/Cordoba');

  detail := jsonb_build_object(
    'id', task_row.id,
    'project_id', task_row.project_id,
    'project_timezone', project_tz,
    'column_id', task_row.column_id,
    'title', task_row.titulo,
    'description', task_row.descripcion,
    'priority', task_row.priority,
    'deadline', task_row.deadline,
    'deadline_local', private.editorial_format_local(task_row.deadline, project_tz),
    'planned_publish_at', task_row.planned_publish_at,
    'planned_publish_local', private.editorial_format_local(task_row.planned_publish_at, project_tz),
    'labels', to_jsonb(task_row.labels),
    'assignee_id', task_row.assignee_id,
    'estimated_hours', task_row.estimated_hours,
    'completed', COALESCE(task_row.completed, false),
    'completed_at', task_row.completed_at,
    'parent_task_id', task_row.parent_task_id,
    'task_type', task_row.task_type,
    'link', task_row.link,
    'task_path', '/sistema?taskId=' || task_row.id::TEXT,
    'blocking_subtasks', COALESCE(task_row.blocking_subtasks, false),
    'files', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', asset.id,
            'name', asset.nombre,
            'type', asset.asset_type,
            'file_type', (
              SELECT version.file_type
              FROM public.sistema_asset_versions AS version
              WHERE version.asset_id = asset.id
              ORDER BY version.version_number DESC
              LIMIT 1
            ),
            'version', asset.current_version,
            'approval_status', asset.approval_status,
            'created_at', asset.created_at
          )
          ORDER BY asset.created_at, asset.id
        ),
        '[]'::JSONB
      )
      FROM public.sistema_assets AS asset
      WHERE asset.task_id = task_row.id
    ),
    'social_copy', task_row.social_copy,
    'story', task_row.type_metadata -> 'story',
    'created_at', task_row.created_at,
    'updated_at', task_row.updated_at,
    'project_name', (
      SELECT project.nombre
      FROM public.sistema_projects AS project
      WHERE project.id = task_row.project_id
    ),
    'column_name', (
      SELECT board_column.nombre
      FROM public.sistema_columns AS board_column
      WHERE board_column.id = task_row.column_id
    ),
    'assignee_name', (
      SELECT member.nombre
      FROM public.sistema_users AS member
      WHERE member.id = task_row.assignee_id
    ),
    'subtasks', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', subtask.id,
            'title', subtask.titulo,
            'completed', COALESCE(subtask.completed, false),
            'assignee_id', subtask.assignee_id,
            'position', subtask.orden
          )
          ORDER BY subtask.orden, subtask.id
        ),
        '[]'::JSONB
      )
      FROM public.sistema_subtasks AS subtask
      WHERE subtask.task_id = task_row.id
    ),
    'links', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', link.id,
            'url', link.url,
            'title', link.titulo
          )
          ORDER BY link.created_at, link.id
        ),
        '[]'::JSONB
      )
      FROM public.sistema_task_links AS link
      WHERE link.task_id = task_row.id
    ),
    'depends_on', (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'task_id', dependency.depends_on_id,
            'title', blocker.titulo,
            'completed', COALESCE(blocker.completed, false)
          )
          ORDER BY blocker.titulo, dependency.depends_on_id
        ),
        '[]'::JSONB
      )
      FROM public.sistema_task_dependencies AS dependency
      LEFT JOIN public.sistema_tasks AS blocker
        ON blocker.id = dependency.depends_on_id
      WHERE dependency.task_id = task_row.id
    ),
    'recent_comments', (
      SELECT COALESCE(
        jsonb_agg(recent.entry ORDER BY recent.created_at DESC),
        '[]'::JSONB
      )
      FROM (
        SELECT
          comment.created_at,
          jsonb_build_object(
            'id', comment.id,
            'content', comment.contenido,
            'author_name', COALESCE(
              comment.author_name,
              (
                SELECT member.nombre
                FROM public.sistema_users AS member
                WHERE member.id = comment.user_id
              )
            ),
            'is_client', comment.is_client,
            'created_at', comment.created_at
          ) AS entry
        FROM public.sistema_comments AS comment
        WHERE comment.task_id = task_row.id
        ORDER BY comment.created_at DESC
        LIMIT 20
      ) AS recent
    ),
    'publications', private.mcp_task_publications_summary(
      task_row.id,
      private.editorial_caller_has_social_access(context_data)
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.task.read',
    'mcp_tasks_get_task',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    'tasks.read',
    jsonb_build_object('task_id', task_id_value)
  );

  RETURN private.mcp_ok(detail);
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'tasks_read_failed',
      'The task could not be read.'
    );
END
$mcp_tasks_get_task$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_list_projects(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_list_projects$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  page_size INTEGER := 50;
  query_filter TEXT;
  cursor_value JSONB;
  cursor_name TEXT;
  cursor_id UUID;
  fetched_count INTEGER;
  project_list JSONB;
  next_cursor_value JSONB;
  next_cursor_text TEXT;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['query', 'page_size', 'cursor']
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Only query, page_size, and cursor are accepted.'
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
    RETURN private.mcp_error(
      'invalid_page_size',
      'page_size must be between 1 and 100.'
    );
  END IF;

  IF (p_request ? 'query') AND jsonb_typeof(p_request -> 'query') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'query') <> 'string' THEN
      RETURN private.mcp_error('invalid_query', 'query must be a string.');
    END IF;
    query_filter := BTRIM(p_request ->> 'query');
    IF char_length(query_filter) NOT BETWEEN 1 AND 200 THEN
      RETURN private.mcp_error(
        'invalid_query',
        'query must contain 1-200 characters.'
      );
    END IF;
  END IF;

  IF (p_request ? 'cursor') AND jsonb_typeof(p_request -> 'cursor') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'cursor') <> 'string' THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor must be a string.');
    END IF;
    cursor_value := private.mcp_decode_cursor(p_request ->> 'cursor');
    IF cursor_value IS NULL
      OR jsonb_typeof(cursor_value) <> 'object'
      OR NOT private.mcp_json_has_only_keys(cursor_value, ARRAY['name', 'id'])
      OR NOT (cursor_value ? 'name' AND cursor_value ? 'id')
      OR jsonb_typeof(cursor_value -> 'name') <> 'string'
    THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
    END IF;
    cursor_name := cursor_value ->> 'name';
    cursor_id := private.mcp_parse_uuid(cursor_value ->> 'id');
    IF cursor_id IS NULL THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
    END IF;
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_tasks_list_projects',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  WITH visible AS (
    SELECT
      project.id,
      project.nombre,
      project.descripcion,
      project.parent_id,
      project.owner_id,
      project.created_at,
      (
        SELECT COUNT(*)
        FROM public.sistema_tasks AS task
        WHERE task.project_id = project.id
          AND NOT COALESCE(task.completed, false)
      ) AS open_task_count
    FROM public.sistema_projects AS project
    WHERE (query_filter IS NULL OR strpos(private.mcp_tasks_fold(project.nombre), private.mcp_tasks_fold(query_filter)) > 0)
      AND (
        cursor_id IS NULL
        OR project.nombre > cursor_name
        OR (project.nombre = cursor_name AND project.id > cursor_id)
      )
  ),
  page AS (
    SELECT *
    FROM visible
    ORDER BY nombre, id
    LIMIT page_size + 1
  ),
  numbered AS (
    SELECT page.*, row_number() OVER (ORDER BY nombre, id) AS row_number
    FROM page
  )
  SELECT
    COUNT(*)::INTEGER,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', numbered.id,
          'name', numbered.nombre,
          'description', numbered.descripcion,
          'parent_id', numbered.parent_id,
          'owner_id', numbered.owner_id,
          'open_task_count', numbered.open_task_count,
          'created_at', numbered.created_at
        )
        ORDER BY numbered.nombre, numbered.id
      ) FILTER (WHERE numbered.row_number <= page_size),
      '[]'::JSONB
    ),
    (
      jsonb_agg(
        jsonb_build_object('name', numbered.nombre, 'id', numbered.id)
      ) FILTER (WHERE numbered.row_number = page_size)
    ) -> 0
  INTO fetched_count, project_list, next_cursor_value
  FROM numbered;

  IF fetched_count > page_size THEN
    next_cursor_text := private.mcp_encode_cursor(next_cursor_value);
  END IF;

  PERFORM private.mcp_audit_event(
    'tasks.projects.listed',
    'mcp_tasks_list_projects',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    'tasks.read',
    jsonb_build_object('result_count', jsonb_array_length(project_list))
  );

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', project_list,
      'count', jsonb_array_length(project_list),
      'page_size', page_size,
      'has_more', fetched_count > page_size,
      'next_cursor', next_cursor_text
    )
  );
EXCEPTION
  WHEN invalid_text_representation
    OR invalid_parameter_value
    OR character_not_in_repertoire
  THEN
    RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'tasks_read_failed',
      'Projects could not be read.'
    );
END
$mcp_tasks_list_projects$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_post_update(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_post_update$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  task_id_value UUID;
  task_row public.sistema_tasks%ROWTYPE;
  actor_user_id UUID;
  actor_name TEXT;
  message_value TEXT;
  notify_requested BOOLEAN := true;
  recipient_id UUID;
  in_app_enabled BOOLEAN;
  comment_id_value UUID;
  notification_id_value UUID;
  notification_title TEXT;
  notification_link TEXT;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.notify',
    'mcp_tasks_post_update',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_user_id := (context_data ->> 'user_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'task_id',
        'task_query',
        'message',
        'notify',
        'recipient_id',
        'recipient_query'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'message'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, message and one task selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.post_update', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  text_result := private.mcp_tasks_text_value(p_request, 'message', 1, 2000);
  IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN text_result;
  END IF;
  message_value := text_result -> 'data' ->> 'value';

  IF (p_request ? 'notify') AND jsonb_typeof(p_request -> 'notify') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'notify') <> 'boolean' THEN
      RETURN private.mcp_error('invalid_notify', 'notify must be a boolean.');
    END IF;
    notify_requested := (p_request ->> 'notify')::BOOLEAN;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task', p_request, 'task_id', 'task_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  SELECT task.*
  INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = task_id_value;

  IF NOT FOUND THEN
    RETURN private.mcp_error('task_not_found', 'The task no longer exists.');
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'member', p_request, 'recipient_id', 'recipient_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  recipient_id := COALESCE(
    (reference_result -> 'data' ->> 'id')::UUID,
    task_row.assignee_id
  );

  -- Avisarse a uno mismo es ruido: el comentario queda igual.
  IF recipient_id = actor_user_id THEN
    recipient_id := NULL;
  END IF;

  SELECT member.nombre
  INTO actor_name
  FROM public.sistema_users AS member
  WHERE member.id = actor_user_id;

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'task_id', task_id_value,
      'project_id', task_row.project_id,
      'message', message_value,
      'notify', notify_requested,
      'recipient_id', recipient_id
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.post_update',
    'tasks.notify',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  BEGIN
    -- El autor queda marcado para que en la tarea se lea quien escribio.
    INSERT INTO public.sistema_comments(
      task_id,
      user_id,
      contenido,
      author_name,
      source
    )
    VALUES (
      task_id_value,
      actor_user_id,
      message_value,
      COALESCE(actor_name, 'Asistente') || ' (asistente)',
      'task_comment'
    )
    RETURNING id INTO comment_id_value;

    PERFORM private.mcp_tasks_record_undo(
      operation_id_value,
      0,
      'delete_row',
      'sistema_comments',
      comment_id_value
    );

    IF notify_requested AND recipient_id IS NOT NULL THEN
      SELECT COALESCE(preference.in_app_enabled, true)
      INTO in_app_enabled
      FROM public.sistema_users AS member
      LEFT JOIN public.sistema_notification_preferences AS preference
        ON preference.user_id = member.id
      WHERE member.id = recipient_id;

      notification_title := 'Novedad en ' || task_row.titulo;
      -- Misma forma de enlace que usa la app: el tablero abre la tarjeta.
      notification_link := '/sistema?taskId=' || task_id_value::TEXT;

      IF COALESCE(in_app_enabled, true) THEN
        INSERT INTO public.sistema_notifications(
          user_id,
          actor_id,
          type,
          title,
          content,
          link,
          data
        )
        VALUES (
          recipient_id,
          actor_user_id,
          'comment',
          notification_title,
          message_value,
          notification_link,
          jsonb_build_object(
            'source', 'mcp',
            'task_id', task_id_value,
            'operation_id', operation_id_value
          )
        )
        RETURNING id INTO notification_id_value;

        PERFORM private.mcp_tasks_record_undo(
          operation_id_value,
          1,
          'delete_row',
          'sistema_notifications',
          notification_id_value
        );
      END IF;
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'task_update_post_failed'
      );
      RETURN private.mcp_error(
        'task_update_post_failed',
        'The update could not be posted.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_comments',
    comment_id_value,
    jsonb_strip_nulls(
      jsonb_build_object(
        'comment_id', comment_id_value,
        'task_id', task_id_value,
        'notification_id', notification_id_value,
        'recipient_id', recipient_id
      )
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.update.posted',
    'mcp_tasks_post_update',
    'success',
    actor_user_id,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.notify',
    jsonb_strip_nulls(
      jsonb_build_object(
        'task_id', task_id_value,
        'recipient_id', recipient_id,
        'notified', notification_id_value IS NOT NULL
      )
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'task_update_post_failed',
      'The update could not be posted.'
    );
END
$mcp_tasks_post_update$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_preview_batch_update(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_preview_batch_update$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  client_id_value UUID;
  reference_result JSONB;
  scope_project_id UUID;
  ops JSONB;
  op_count INTEGER;
  batch_limit INTEGER;
  op_index INTEGER;
  op_item JSONB;
  op_changes JSONB;
  task_id_value UUID;
  seen_task_ids UUID[] := '{}';
  task_row public.sistema_tasks%ROWTYPE;
  project_row public.sistema_projects%ROWTYPE;
  project_tz TEXT;
  cur_col_name TEXT;
  cur_assignee_name TEXT;
  new_col_id UUID;
  new_col_name TEXT;
  new_assignee_id UUID;
  new_assignee_name TEXT;
  new_deadline TIMESTAMPTZ;
  new_planned_publish TIMESTAMPTZ;
  new_priority TEXT;
  new_completed BOOLEAN;
  set_col BOOLEAN;
  set_assignee BOOLEAN;
  set_deadline BOOLEAN;
  set_planned_publish BOOLEAN;
  set_priority BOOLEAN;
  set_completed BOOLEAN;
  changed_fields TEXT[];
  move_blockers JSONB;
  schedule_warnings JSONB;
  preview_items JSONB := '[]'::JSONB;
  canonical_ops JSONB := '[]'::JSONB;
  canonical_hashes JSONB := '[]'::JSONB;
  ops_hash TEXT;
  now_epoch BIGINT;
  exp_epoch BIGINT;
  preview_token TEXT;
  rec RECORD;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['project_id', 'project_query', 'operations']
    )
    OR NOT (p_request ? 'operations')
  THEN
    RETURN private.mcp_error('invalid_request', 'Se requiere el arreglo operations.');
  END IF;

  ops := p_request -> 'operations';
  IF jsonb_typeof(ops) <> 'array' THEN
    RETURN private.mcp_error('invalid_operations', 'operations debe ser un arreglo.');
  END IF;

  op_count := jsonb_array_length(ops);
  batch_limit := private.mcp_config_integer('tasks_batch_max', 50);
  IF op_count = 0 THEN
    RETURN private.mcp_error('invalid_operations', 'operations no puede estar vacío.');
  END IF;
  IF op_count > batch_limit THEN
    RETURN private.mcp_error(
      'batch_too_large',
      'El lote supera el límite configurado.',
      jsonb_build_object('max_operations', batch_limit, 'received', op_count)
    );
  END IF;

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_tasks_preview_batch_update',
    'read',
    false
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;
  client_id_value := (context_data ->> 'client_id')::UUID;

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  scope_project_id := (reference_result -> 'data' ->> 'id')::UUID;

  IF scope_project_id IS NOT NULL
    AND NOT public.sistema_can_write_project(scope_project_id, actor_id_value)
  THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de escritura en ese proyecto.');
  END IF;

  FOR op_index IN 0 .. op_count - 1 LOOP
    op_item := ops -> op_index;
    IF jsonb_typeof(op_item) <> 'object'
      OR NOT private.mcp_json_has_only_keys(op_item, ARRAY['task_id', 'changes'])
      OR NOT (op_item ? 'task_id' AND op_item ? 'changes')
    THEN
      RETURN private.mcp_error(
        'invalid_operation',
        'Cada operación del lote debe tener task_id y changes.'
      );
    END IF;

    task_id_value := private.mcp_parse_uuid(op_item ->> 'task_id');
    IF task_id_value IS NULL THEN
      RETURN private.mcp_error('invalid_task_id', 'task_id inválido en posición ' || (op_index + 1));
    END IF;

    IF task_id_value = ANY(seen_task_ids) THEN
      RETURN private.mcp_error(
        'duplicate_task_in_batch',
        'No se puede repetir la misma tarjeta dentro de un lote.',
        jsonb_build_object('task_id', task_id_value)
      );
    END IF;
    seen_task_ids := array_append(seen_task_ids, task_id_value);

    op_changes := op_item -> 'changes';
    IF jsonb_typeof(op_changes) <> 'object'
      OR NOT private.mcp_json_has_only_keys(
        op_changes,
        ARRAY[
          'column_id',
          'column_query',
          'assignee_id',
          'assignee_query',
          'deadline',
          'planned_publish_at',
          'priority',
          'completed'
        ]
      )
    THEN
      RETURN private.mcp_error('invalid_changes', 'changes contiene campos no permitidos.');
    END IF;

    SELECT task.* INTO task_row
    FROM public.sistema_tasks AS task
    WHERE task.id = task_id_value;
    IF NOT FOUND THEN
      RETURN private.mcp_error('task_not_found', 'Tarjeta inexistente: ' || task_id_value::TEXT);
    END IF;

    IF scope_project_id IS NOT NULL AND task_row.project_id <> scope_project_id THEN
      RETURN private.mcp_error('project_mismatch', 'La tarjeta pertenece a otro proyecto.');
    END IF;

    IF NOT public.sistema_can_write_project(task_row.project_id, actor_id_value) THEN
      RETURN private.mcp_error('forbidden', 'No tenés permisos de escritura sobre la tarjeta ' || task_id_value::TEXT);
    END IF;

    SELECT project.* INTO project_row
    FROM public.sistema_projects AS project
    WHERE project.id = task_row.project_id;
    project_tz := private.editorial_effective_timezone(project_row.timezone);

    SELECT col.nombre INTO cur_col_name
    FROM public.sistema_columns AS col WHERE col.id = task_row.column_id;
    IF task_row.assignee_id IS NOT NULL THEN
      SELECT m.nombre INTO cur_assignee_name
      FROM public.sistema_users AS m WHERE m.id = task_row.assignee_id;
    ELSE
      cur_assignee_name := NULL;
    END IF;

    set_col := false;
    set_assignee := false;
    set_deadline := false;
    set_planned_publish := false;
    set_priority := false;
    set_completed := false;
    new_col_id := task_row.column_id;
    new_col_name := cur_col_name;
    new_assignee_id := task_row.assignee_id;
    new_assignee_name := cur_assignee_name;
    new_deadline := task_row.deadline;
    new_planned_publish := task_row.planned_publish_at;
    new_priority := task_row.priority;
    new_completed := COALESCE(task_row.completed, false);

    IF (op_changes ? 'column_id') OR (op_changes ? 'column_query') THEN
      reference_result := private.mcp_tasks_resolve_reference(
        'column', op_changes, 'column_id', 'column_query', task_row.project_id
      );
      IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN reference_result;
      END IF;
      new_col_id := (reference_result -> 'data' ->> 'id')::UUID;
      IF new_col_id IS NULL THEN
        RETURN private.mcp_error('invalid_column', 'La columna debe pertenecer al proyecto de la tarjeta.');
      END IF;
      SELECT col.nombre INTO new_col_name
      FROM public.sistema_columns AS col WHERE col.id = new_col_id;
      set_col := new_col_id IS DISTINCT FROM task_row.column_id;
    END IF;

    IF jsonb_typeof(op_changes -> 'assignee_id') = 'null'
      AND COALESCE(jsonb_typeof(op_changes -> 'assignee_query'), 'null') <> 'null'
    THEN
      RETURN private.mcp_error(
        'ambiguous_member_selector',
        'Supply assignee_id null to clear the assignee or assignee_query to set one, not both.'
      );
    END IF;

    IF (op_changes ? 'assignee_id') AND jsonb_typeof(op_changes -> 'assignee_id') = 'null' THEN
      new_assignee_id := NULL;
      new_assignee_name := NULL;
      set_assignee := task_row.assignee_id IS NOT NULL;
    ELSIF (op_changes ? 'assignee_id') OR (op_changes ? 'assignee_query') THEN
      reference_result := private.mcp_tasks_resolve_reference(
        'member', op_changes, 'assignee_id', 'assignee_query'
      );
      IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN reference_result;
      END IF;
      new_assignee_id := (reference_result -> 'data' ->> 'id')::UUID;
      SELECT m.nombre INTO new_assignee_name
      FROM public.sistema_users AS m WHERE m.id = new_assignee_id;
      set_assignee := new_assignee_id IS DISTINCT FROM task_row.assignee_id;
    END IF;

    IF op_changes ? 'deadline' THEN
      IF jsonb_typeof(op_changes -> 'deadline') = 'null' THEN
        new_deadline := NULL;
      ELSE
        new_deadline := private.editorial_parse_instant(op_changes -> 'deadline', project_tz);
        IF new_deadline IS NULL THEN
          RETURN private.mcp_error('invalid_deadline', 'deadline inválido en operación ' || (op_index + 1));
        END IF;
      END IF;
      set_deadline := new_deadline IS DISTINCT FROM task_row.deadline;
    END IF;

    IF op_changes ? 'planned_publish_at' THEN
      IF jsonb_typeof(op_changes -> 'planned_publish_at') = 'null' THEN
        new_planned_publish := NULL;
      ELSE
        new_planned_publish := private.editorial_parse_instant(
          op_changes -> 'planned_publish_at',
          project_tz
        );
        IF new_planned_publish IS NULL THEN
          RETURN private.mcp_error('invalid_planned_publish_at', 'planned_publish_at inválido en operación ' || (op_index + 1));
        END IF;
      END IF;
      set_planned_publish := new_planned_publish IS DISTINCT FROM task_row.planned_publish_at;
    END IF;

    IF op_changes ? 'priority' THEN
      new_priority := private.mcp_tasks_priority_value(op_changes -> 'priority');
      IF new_priority IS NULL THEN
        RETURN private.mcp_error('invalid_priority', 'priority debe ser P1, P2, P3 o P4.');
      END IF;
      set_priority := new_priority IS DISTINCT FROM task_row.priority;
    END IF;

    IF op_changes ? 'completed' THEN
      IF jsonb_typeof(op_changes -> 'completed') <> 'boolean' THEN
        RETURN private.mcp_error('invalid_completed', 'completed debe ser booleano.');
      END IF;
      new_completed := (op_changes ->> 'completed')::BOOLEAN;
      set_completed := new_completed IS DISTINCT FROM COALESCE(task_row.completed, false);
    END IF;

    changed_fields := array_remove(ARRAY[
      CASE WHEN set_col THEN 'column_id' END,
      CASE WHEN set_assignee THEN 'assignee_id' END,
      CASE WHEN set_deadline THEN 'deadline' END,
      CASE WHEN set_planned_publish THEN 'planned_publish_at' END,
      CASE WHEN set_priority THEN 'priority' END,
      CASE WHEN set_completed THEN 'completed' END
    ]::TEXT[], NULL);

    IF cardinality(changed_fields) = 0 THEN
      RETURN private.mcp_error(
        'nothing_to_update',
        'La operación para "' || task_row.titulo || '" no produce ningún cambio real.',
        jsonb_build_object('task_id', task_id_value)
      );
    END IF;

    schedule_warnings := CASE
      WHEN set_planned_publish THEN private.mcp_tasks_schedule_warnings(
        task_row.id, new_planned_publish, project_tz
      )
      ELSE '[]'::JSONB
    END;

    preview_items := preview_items || jsonb_build_array(
      jsonb_build_object(
        'warnings', schedule_warnings,
        'task_id', task_row.id,
        'project_id', task_row.project_id,
        'project_name', project_row.nombre,
        'project_timezone', project_tz,
        'task_path', '/sistema?taskId=' || task_row.id::TEXT,
        'title', task_row.titulo,
        'changed_fields', to_jsonb(changed_fields),
        'before', jsonb_build_object(
          'column_id', task_row.column_id,
          'column_name', cur_col_name,
          'assignee_id', task_row.assignee_id,
          'assignee_name', COALESCE(cur_assignee_name, 'desconocido'),
          'deadline', task_row.deadline,
          'deadline_local', private.editorial_format_local(task_row.deadline, project_tz),
          'planned_publish_at', task_row.planned_publish_at,
          'planned_publish_local', private.editorial_format_local(task_row.planned_publish_at, project_tz),
          'priority', task_row.priority,
          'completed', COALESCE(task_row.completed, false)
        ),
        'after', jsonb_build_object(
          'column_id', new_col_id,
          'column_name', new_col_name,
          'assignee_id', new_assignee_id,
          'assignee_name', COALESCE(new_assignee_name, 'desconocido'),
          'deadline', new_deadline,
          'deadline_local', private.editorial_format_local(new_deadline, project_tz),
          'planned_publish_at', new_planned_publish,
          'planned_publish_local', private.editorial_format_local(new_planned_publish, project_tz),
          'priority', new_priority,
          'completed', new_completed
        )
      )
    );

    canonical_ops := canonical_ops || jsonb_build_array(
      jsonb_build_object(
        'task_id', task_row.id::TEXT,
        'has_col', ((op_changes ? 'column_id') OR (op_changes ? 'column_query')),
        'column_id', CASE WHEN ((op_changes ? 'column_id') OR (op_changes ? 'column_query')) THEN new_col_id::TEXT ELSE NULL END,
        'has_assignee', ((op_changes ? 'assignee_id') OR (op_changes ? 'assignee_query')),
        'assignee_id', CASE WHEN ((op_changes ? 'assignee_id') OR (op_changes ? 'assignee_query')) THEN new_assignee_id::TEXT ELSE NULL END,
        'has_deadline', (op_changes ? 'deadline'),
        'deadline_utc', CASE WHEN (op_changes ? 'deadline') AND new_deadline IS NOT NULL THEN to_char(new_deadline AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE NULL END,
        'has_planned_publish', (op_changes ? 'planned_publish_at'),
        'planned_publish_utc', CASE WHEN (op_changes ? 'planned_publish_at') AND new_planned_publish IS NOT NULL THEN to_char(new_planned_publish AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE NULL END,
        'has_priority', (op_changes ? 'priority'),
        'priority', CASE WHEN (op_changes ? 'priority') THEN new_priority ELSE NULL END,
        'has_completed', (op_changes ? 'completed'),
        'completed', CASE WHEN (op_changes ? 'completed') THEN new_completed ELSE NULL END
      )
    );

    canonical_hashes := canonical_hashes || jsonb_build_array(
      jsonb_build_object(
        'task_id', task_row.id::TEXT,
        'state_hash', private.mcp_task_state_hash(task_row)
      )
    );
  END LOOP;

  -- Sort canonically by task_id so order does not cause false mismatches.
  SELECT
    COALESCE(jsonb_agg(item ORDER BY (item ->> 'task_id')), '[]'::JSONB)
  INTO canonical_ops
  FROM jsonb_array_elements(canonical_ops) AS item;

  SELECT
    COALESCE(jsonb_agg(item ORDER BY (item ->> 'task_id')), '[]'::JSONB)
  INTO canonical_hashes
  FROM jsonb_array_elements(canonical_hashes) AS item;

  ops_hash := encode(
    pg_catalog.sha256(convert_to(canonical_ops::TEXT, 'UTF8')),
    'hex'
  );

  now_epoch := EXTRACT(EPOCH FROM clock_timestamp())::BIGINT;
  exp_epoch := now_epoch + 900;

  preview_token := private.editorial_batch_sign_token(
    actor_id_value,
    client_id_value,
    jsonb_build_object(
      'v', 1,
      'u', actor_id_value::TEXT,
      'c', client_id_value::TEXT,
      'iat', now_epoch,
      'exp', exp_epoch,
      'oh', ops_hash,
      'tasks', canonical_hashes
    )
  );

  move_blockers := private.mcp_tasks_move_blockers((
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'task_id', item -> 'task_id',
          'column_id', item -> 'column_id',
          'completed', item -> 'completed'
        )
      ),
      '[]'::JSONB
    )
    FROM jsonb_array_elements(canonical_ops) AS item
  ));

  RETURN private.mcp_ok(
    jsonb_build_object(
      'write_applied', false,
      'can_apply', jsonb_array_length(move_blockers) = 0,
      'blockers', move_blockers,
      'count', op_count,
      'preview_hash', ops_hash,
      'preview_token', preview_token,
      'expires_at', to_timestamp(exp_epoch),
      'items', preview_items
    )
  );
END
$mcp_tasks_preview_batch_update$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_search_tasks(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_search_tasks$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  actor_id_value UUID;
  project_id_value UUID;
  column_id_value UUID;
  assignee_id_value UUID;
  completed_filter BOOLEAN;
  priority_filter TEXT;
  range_key TEXT;
  unassigned_only BOOLEAN := false;
  include_description BOOLEAN := false;
  query_filter TEXT;
  folded_query TEXT;
  page_size INTEGER := 50;
  cursor_value JSONB;
  cursor_created_at TIMESTAMPTZ;
  cursor_id UUID;
  fetched_count INTEGER;
  task_list JSONB;
  next_cursor_value JSONB;
  next_cursor_text TEXT;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'project_id',
        'project_query',
        'column_id',
        'column_query',
        'assignee_id',
        'assignee_query',
        'completed',
        'priority',
        'deadline_from',
        'deadline_to',
        'planned_publish_from',
        'planned_publish_to',
        'unassigned',
        'include_description',
        'query',
        'page_size',
        'cursor'
      ]
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'The request carries a field this search does not accept.'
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
    RETURN private.mcp_error(
      'invalid_page_size',
      'page_size must be between 1 and 100.'
    );
  END IF;

  IF (p_request ? 'completed')
    AND jsonb_typeof(p_request -> 'completed') <> 'null'
  THEN
    IF jsonb_typeof(p_request -> 'completed') <> 'boolean' THEN
      RETURN private.mcp_error(
        'invalid_completed',
        'completed must be a boolean.'
      );
    END IF;
    completed_filter := (p_request ->> 'completed')::BOOLEAN;
  END IF;

  IF (p_request ? 'priority')
    AND jsonb_typeof(p_request -> 'priority') <> 'null'
  THEN
    priority_filter := private.mcp_tasks_priority_value(p_request -> 'priority');
    IF priority_filter IS NULL THEN
      RETURN private.mcp_error(
        'invalid_priority',
        'priority must be P1, P2, P3 or P4.'
      );
    END IF;
  END IF;

  FOREACH range_key IN ARRAY ARRAY[
    'deadline_from', 'deadline_to', 'planned_publish_from', 'planned_publish_to'
  ]
  LOOP
    IF COALESCE(jsonb_typeof(p_request -> range_key), 'null') <> 'null'
      AND private.editorial_parse_instant(p_request -> range_key) IS NULL
    THEN
      RETURN private.mcp_error(
        'invalid_' || range_key,
        range_key || ' must be a date or an ISO instant.'
      );
    END IF;
  END LOOP;

  FOREACH range_key IN ARRAY ARRAY['deadline', 'planned_publish']
  LOOP
    IF private.mcp_tasks_range_edge(
        NULLIF(p_request -> (range_key || '_from'), 'null'::JSONB), 'America/Argentina/Cordoba', false
      ) >= private.mcp_tasks_range_edge(
        NULLIF(p_request -> (range_key || '_to'), 'null'::JSONB), 'America/Argentina/Cordoba', true
      )
    THEN
      RETURN private.mcp_error(
        'invalid_' || range_key || '_range',
        range_key || '_from must not be after ' || range_key || '_to.'
      );
    END IF;
  END LOOP;

  FOREACH range_key IN ARRAY ARRAY['unassigned', 'include_description']
  LOOP
    IF COALESCE(jsonb_typeof(p_request -> range_key), 'null') NOT IN ('null', 'boolean') THEN
      RETURN private.mcp_error(
        'invalid_' || range_key,
        range_key || ' must be a boolean.'
      );
    END IF;
  END LOOP;
  unassigned_only := COALESCE((p_request ->> 'unassigned')::BOOLEAN, false);
  include_description := COALESCE((p_request ->> 'include_description')::BOOLEAN, false);

  IF unassigned_only AND (
    COALESCE(jsonb_typeof(p_request -> 'assignee_id'), 'null') <> 'null'
    OR COALESCE(jsonb_typeof(p_request -> 'assignee_query'), 'null') <> 'null'
  ) THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Supply unassigned or an assignee selector, not both.'
    );
  END IF;

  IF (p_request ? 'query') AND jsonb_typeof(p_request -> 'query') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'query') <> 'string' THEN
      RETURN private.mcp_error('invalid_query', 'query must be a string.');
    END IF;
    query_filter := BTRIM(p_request ->> 'query');
    IF char_length(query_filter) NOT BETWEEN 1 AND 200 THEN
      RETURN private.mcp_error(
        'invalid_query',
        'query must contain 1-200 characters.'
      );
    END IF;
  END IF;

  IF (p_request ? 'cursor') AND jsonb_typeof(p_request -> 'cursor') <> 'null' THEN
    IF jsonb_typeof(p_request -> 'cursor') <> 'string' THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor must be a string.');
    END IF;
    cursor_value := private.mcp_decode_cursor(p_request ->> 'cursor');
    IF cursor_value IS NULL
      OR jsonb_typeof(cursor_value) <> 'object'
      OR NOT private.mcp_json_has_only_keys(cursor_value, ARRAY['created_at', 'id'])
      OR NOT (cursor_value ? 'created_at' AND cursor_value ? 'id')
      OR jsonb_typeof(cursor_value -> 'created_at') <> 'string'
    THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
    END IF;
    cursor_created_at := (cursor_value ->> 'created_at')::TIMESTAMPTZ;
    cursor_id := private.mcp_parse_uuid(cursor_value ->> 'id');
    IF cursor_id IS NULL THEN
      RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
    END IF;
  END IF;

  folded_query := private.mcp_tasks_fold(query_filter);

  authorization_result := private.mcp_authorize(
    'tasks.read',
    'mcp_tasks_search_tasks',
    'read'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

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
    RETURN private.mcp_error(
      'forbidden',
      'You do not have read access to this project.'
    );
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'column', p_request, 'column_id', 'column_query', project_id_value
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  column_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  reference_result := private.mcp_tasks_resolve_reference(
    'member', p_request, 'assignee_id', 'assignee_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  -- Permiso, zona y bordes se calculan una vez por proyecto, no por tarjeta.
  WITH board AS MATERIALIZED (
    SELECT
      project.id,
      project.nombre,
      zone.name AS tz,
      private.mcp_tasks_range_edge(NULLIF(p_request -> 'deadline_from', 'null'::JSONB), zone.name, false) AS deadline_from,
      private.mcp_tasks_range_edge(NULLIF(p_request -> 'deadline_to', 'null'::JSONB), zone.name, true) AS deadline_to,
      private.mcp_tasks_range_edge(NULLIF(p_request -> 'planned_publish_from', 'null'::JSONB), zone.name, false) AS planned_from,
      private.mcp_tasks_range_edge(NULLIF(p_request -> 'planned_publish_to', 'null'::JSONB), zone.name, true) AS planned_to
    FROM public.sistema_projects AS project
    CROSS JOIN LATERAL (
      SELECT private.editorial_effective_timezone(project.timezone) AS name
    ) AS zone
    WHERE (project_id_value IS NULL OR project.id = project_id_value)
      AND public.sistema_can_access_project(project.id, actor_id_value)
  ),
  visible AS (
    SELECT
      board.nombre AS project_name,
      board.tz,
      task.task_type,
      task.link,
      task.id,
      task.project_id,
      task.column_id,
      task.titulo,
      task.descripcion,
      task.priority,
      task.deadline,
      task.planned_publish_at,
      task.labels,
      task.assignee_id,
      task.estimated_hours,
      task.completed,
      task.completed_at,
      task.parent_task_id,
      task.created_at
    FROM public.sistema_tasks AS task
    JOIN board ON board.id = task.project_id
    WHERE (column_id_value IS NULL OR task.column_id = column_id_value)
      AND (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
      AND (NOT unassigned_only OR task.assignee_id IS NULL)
      AND (
        completed_filter IS NULL
        OR COALESCE(task.completed, false) = completed_filter
      )
      AND (priority_filter IS NULL OR task.priority = priority_filter)
      AND (board.deadline_from IS NULL OR task.deadline >= board.deadline_from)
      AND (board.deadline_to IS NULL OR task.deadline < board.deadline_to)
      AND (board.planned_from IS NULL OR task.planned_publish_at >= board.planned_from)
      AND (board.planned_to IS NULL OR task.planned_publish_at < board.planned_to)
      AND (
        query_filter IS NULL
        OR strpos(private.mcp_tasks_fold(task.titulo), folded_query) > 0
        OR strpos(private.mcp_tasks_fold(task.descripcion), folded_query) > 0
      )
      AND (
        cursor_id IS NULL
        OR task.created_at < cursor_created_at
        OR (task.created_at = cursor_created_at AND task.id < cursor_id)
      )
  ),
  page AS (
    SELECT *
    FROM visible
    ORDER BY created_at DESC, id DESC
    LIMIT page_size + 1
  ),
  numbered AS (
    SELECT
      page.*,
      row_number() OVER (ORDER BY created_at DESC, id DESC) AS row_number
    FROM page
  )
  SELECT
    COUNT(*)::INTEGER,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', numbered.id,
          'project_id', numbered.project_id,
          'project_name', numbered.project_name,
          'project_timezone', numbered.tz,
          'column_id', numbered.column_id,
          'column_name', (
            SELECT board_column.nombre
            FROM public.sistema_columns AS board_column
            WHERE board_column.id = numbered.column_id
          ),
          'task_path', '/sistema?taskId=' || numbered.id::TEXT,
          'link', numbered.link,
          'task_type', numbered.task_type,
          'title', numbered.titulo,
          'description', CASE
            WHEN include_description OR char_length(numbered.descripcion) <= 240
              THEN numbered.descripcion
            ELSE left(numbered.descripcion, 240) || '…'
          END,
          'description_truncated', NOT include_description
            AND COALESCE(char_length(numbered.descripcion) > 240, false),
          'priority', numbered.priority,
          'deadline', numbered.deadline,
          'deadline_local', private.editorial_format_local(numbered.deadline, numbered.tz),
          'planned_publish_at', numbered.planned_publish_at,
          'planned_publish_local', private.editorial_format_local(numbered.planned_publish_at, numbered.tz),
          'labels', to_jsonb(numbered.labels),
          'assignee_id', numbered.assignee_id,
          'assignee_name', (
            SELECT member.nombre
            FROM public.sistema_users AS member
            WHERE member.id = numbered.assignee_id
          ),
          'estimated_hours', numbered.estimated_hours,
          'completed', COALESCE(numbered.completed, false),
          'completed_at', numbered.completed_at,
          'parent_task_id', numbered.parent_task_id,
          'created_at', numbered.created_at
        )
        ORDER BY numbered.created_at DESC, numbered.id DESC
      ) FILTER (WHERE numbered.row_number <= page_size),
      '[]'::JSONB
    ),
    (
      jsonb_agg(
        jsonb_build_object(
          'created_at', numbered.created_at,
          'id', numbered.id
        )
      ) FILTER (WHERE numbered.row_number = page_size)
    ) -> 0
  INTO fetched_count, task_list, next_cursor_value
  FROM numbered;

  IF fetched_count > page_size THEN
    next_cursor_text := private.mcp_encode_cursor(next_cursor_value);
  END IF;

  PERFORM private.mcp_audit_event(
    'tasks.tasks.searched',
    'mcp_tasks_search_tasks',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    'tasks.read',
    jsonb_build_object(
      'project_id', project_id_value,
      'result_count', jsonb_array_length(task_list),
      'has_more', fetched_count > page_size
    )
  );

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', task_list,
      'count', jsonb_array_length(task_list),
      'page_size', page_size,
      'has_more', fetched_count > page_size,
      'next_cursor', next_cursor_text
    )
  );
EXCEPTION
  WHEN invalid_text_representation
    OR invalid_parameter_value
    OR invalid_datetime_format
    OR character_not_in_repertoire
  THEN
    RETURN private.mcp_error('invalid_cursor', 'cursor is malformed.');
  WHEN OTHERS THEN
    RETURN private.mcp_error('tasks_read_failed', 'Tasks could not be read.');
END
$mcp_tasks_search_tasks$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_set_dependencies(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_set_dependencies$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  task_id_value UUID;
  dependency_elements JSONB;
  dependency_count INTEGER;
  dependency_limit INTEGER;
  dependency_index INTEGER;
  dependency_id UUID;
  dependency_ids UUID[] := ARRAY[]::UUID[];
  removed_id UUID;
  undo_ordinal INTEGER := 0;
  created_count INTEGER := 0;
  removed_count INTEGER := 0;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  creates_cycle BOOLEAN;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_set_dependencies',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['idempotency_key', 'task_id', 'task_query', 'depends_on_task_ids']
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND p_request ? 'depends_on_task_ids'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, depends_on_task_ids and one task selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.set_dependencies', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task', p_request, 'task_id', 'task_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  dependency_elements := p_request -> 'depends_on_task_ids';
  IF jsonb_typeof(dependency_elements) <> 'array' THEN
    RETURN private.mcp_error(
      'invalid_depends_on_task_ids',
      'depends_on_task_ids must be an array of task UUIDs.'
    );
  END IF;

  dependency_count := jsonb_array_length(dependency_elements);
  dependency_limit := private.mcp_config_integer('tasks_dependency_max', 20);
  IF dependency_count > dependency_limit THEN
    RETURN private.mcp_error(
      'too_many_dependencies',
      'The task exceeds the configured dependency maximum.',
      jsonb_build_object('max_dependencies', dependency_limit)
    );
  END IF;

  FOR dependency_index IN 0 .. GREATEST(dependency_count - 1, -1)
  LOOP
    EXIT WHEN dependency_count = 0;

    IF jsonb_typeof(dependency_elements -> dependency_index) <> 'string' THEN
      RETURN private.mcp_error(
        'invalid_depends_on_task_ids',
        'Every dependency must be a task UUID.'
      );
    END IF;

    dependency_id := private.mcp_parse_uuid(
      dependency_elements ->> dependency_index
    );
    IF dependency_id IS NULL THEN
      RETURN private.mcp_error(
        'invalid_depends_on_task_ids',
        'Every dependency must be a task UUID.'
      );
    END IF;

    IF dependency_id = task_id_value THEN
      RETURN private.mcp_error(
        'invalid_dependency',
        'A task cannot depend on itself.'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.sistema_tasks AS blocker
      WHERE blocker.id = dependency_id
    ) THEN
      RETURN private.mcp_error(
        'dependency_not_found',
        'A dependency does not identify an existing task.',
        jsonb_build_object('task_id', dependency_id)
      );
    END IF;

    IF NOT (dependency_id = ANY(dependency_ids)) THEN
      dependency_ids := dependency_ids || dependency_id;
    END IF;
  END LOOP;

  normalized_payload := jsonb_build_object(
    'task_id', task_id_value,
    'depends_on_task_ids', to_jsonb(dependency_ids)
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.set_dependencies',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  -- El sub-bloque actua como savepoint: si el conjunto final cierra un ciclo,
  -- el reemplazo entero se revierte y la tarea queda como estaba.
  BEGIN
    FOR removed_id IN
      SELECT dependency.depends_on_id
      FROM public.sistema_task_dependencies AS dependency
      WHERE dependency.task_id = task_id_value
        AND NOT (dependency.depends_on_id = ANY(dependency_ids))
    LOOP
      DELETE FROM public.sistema_task_dependencies AS dependency
      WHERE dependency.task_id = task_id_value
        AND dependency.depends_on_id = removed_id;

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        undo_ordinal,
        'insert_row',
        'sistema_task_dependencies',
        removed_id,
        jsonb_build_object(
          'task_id', task_id_value,
          'depends_on_id', removed_id
        )
      );
      undo_ordinal := undo_ordinal + 1;
      removed_count := removed_count + 1;
    END LOOP;

    FOREACH dependency_id IN ARRAY dependency_ids
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM public.sistema_task_dependencies AS dependency
        WHERE dependency.task_id = task_id_value
          AND dependency.depends_on_id = dependency_id
      ) THEN
        INSERT INTO public.sistema_task_dependencies(task_id, depends_on_id)
        VALUES (task_id_value, dependency_id);

        PERFORM private.mcp_tasks_record_undo(
          operation_id_value,
          undo_ordinal,
          'delete_row',
          'sistema_task_dependencies',
          dependency_id,
          jsonb_build_object(
            'task_id', task_id_value,
            'depends_on_id', dependency_id
          )
        );
        undo_ordinal := undo_ordinal + 1;
        created_count := created_count + 1;
      END IF;
    END LOOP;

    WITH RECURSIVE reachable(node) AS (
      SELECT dependency.depends_on_id
      FROM public.sistema_task_dependencies AS dependency
      WHERE dependency.task_id = task_id_value
      UNION
      SELECT dependency.depends_on_id
      FROM public.sistema_task_dependencies AS dependency
      JOIN reachable ON dependency.task_id = reachable.node
    )
    SELECT EXISTS (
      SELECT 1 FROM reachable WHERE reachable.node = task_id_value
    )
    INTO creates_cycle;

    IF creates_cycle THEN
      RAISE EXCEPTION 'dependency cycle' USING ERRCODE = '23514';
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'dependency_write_failed'
      );
      RETURN private.mcp_error(
        'invalid_dependency',
        'The dependencies were not changed: the requested set would block the task on itself.'
      );
  END;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_task_dependencies',
    task_id_value,
    jsonb_build_object(
      'task_id', task_id_value,
      'added', created_count,
      'removed', removed_count,
      'depends_on_task_ids', to_jsonb(dependency_ids)
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.dependencies.set',
    'mcp_tasks_set_dependencies',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'task_id', task_id_value,
      'added', created_count,
      'removed', removed_count
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'dependency_write_failed',
      'The dependencies could not be changed.'
    );
END
$mcp_tasks_set_dependencies$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_update_subtask(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_update_subtask$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  subtask_id_value UUID;
  subtask_row public.sistema_subtasks%ROWTYPE;
  previous_snapshot JSONB;
  set_title BOOLEAN := false;
  set_completed BOOLEAN := false;
  set_assignee BOOLEAN := false;
  title_value TEXT;
  completed_value BOOLEAN;
  assignee_id_value UUID;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_update_subtask',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'subtask_id',
        'title',
        'completed',
        'assignee_id',
        'assignee_query'
      ]
    )
    OR NOT (p_request ? 'idempotency_key' AND p_request ? 'subtask_id')
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key and subtask_id are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.update_subtask', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  subtask_id_value := private.mcp_parse_uuid(p_request ->> 'subtask_id');
  IF subtask_id_value IS NULL THEN
    RETURN private.mcp_error('invalid_subtask_id', 'subtask_id must be a UUID.');
  END IF;

  SELECT subtask.*
  INTO subtask_row
  FROM public.sistema_subtasks AS subtask
  WHERE subtask.id = subtask_id_value
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error('subtask_not_found', 'The subtask does not exist.');
  END IF;

  IF p_request ? 'title' THEN
    text_result := private.mcp_tasks_text_value(p_request, 'title', 1, 300);
    IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN text_result;
    END IF;
    title_value := text_result -> 'data' ->> 'value';
    set_title := true;
  END IF;

  IF p_request ? 'completed' THEN
    IF jsonb_typeof(p_request -> 'completed') <> 'boolean' THEN
      RETURN private.mcp_error(
        'invalid_completed',
        'completed must be a boolean.'
      );
    END IF;
    completed_value := (p_request ->> 'completed')::BOOLEAN;
    set_completed := true;
  END IF;

  IF jsonb_typeof(p_request -> 'assignee_id') = 'null'
    AND COALESCE(jsonb_typeof(p_request -> 'assignee_query'), 'null') <> 'null'
  THEN
    RETURN private.mcp_error(
      'ambiguous_member_selector',
      'Supply assignee_id null to clear the assignee or assignee_query to set one, not both.'
    );
  END IF;

  IF (p_request ? 'assignee_id')
    AND jsonb_typeof(p_request -> 'assignee_id') = 'null'
  THEN
    assignee_id_value := NULL;
    set_assignee := true;
  ELSIF (p_request ? 'assignee_id') OR (p_request ? 'assignee_query') THEN
    reference_result := private.mcp_tasks_resolve_reference(
      'member', p_request, 'assignee_id', 'assignee_query'
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;
    set_assignee := true;
  END IF;

  IF NOT (set_title OR set_completed OR set_assignee) THEN
    RETURN private.mcp_error(
      'nothing_to_update',
      'The request does not change any field of the subtask.'
    );
  END IF;

  previous_snapshot := private.mcp_tasks_subtask_snapshot(subtask_id_value);

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'subtask_id', subtask_id_value,
      'task_id', subtask_row.task_id,
      'changes', jsonb_strip_nulls(
        jsonb_build_object(
          'title', CASE WHEN set_title THEN title_value END,
          'completed', CASE WHEN set_completed THEN completed_value END,
          'assignee_id', CASE WHEN set_assignee THEN assignee_id_value END
        )
      ),
      'cleared_fields', CASE
        WHEN set_assignee AND assignee_id_value IS NULL THEN '["assignee_id"]'::JSONB
      END
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.update_subtask',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  UPDATE public.sistema_subtasks AS subtask
  SET
    titulo = CASE WHEN set_title THEN title_value ELSE subtask.titulo END,
    completed = CASE
      WHEN set_completed THEN completed_value
      ELSE subtask.completed
    END,
    assignee_id = CASE
      WHEN set_assignee THEN assignee_id_value
      ELSE subtask.assignee_id
    END
  WHERE subtask.id = subtask_id_value;

  PERFORM private.mcp_tasks_record_undo(
    operation_id_value,
    0,
    'restore_row',
    'sistema_subtasks',
    subtask_id_value,
    previous_snapshot
  );

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_subtasks',
    subtask_id_value,
    jsonb_build_object(
      'subtask_id', subtask_id_value,
      'task_id', subtask_row.task_id
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.subtask.updated',
    'mcp_tasks_update_subtask',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object('subtask_id', subtask_id_value)
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN private.mcp_error(
      'subtask_update_failed',
      'The subtask could not be updated.'
    );
END
$mcp_tasks_update_subtask$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_update_task(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_tasks_update_task$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  optional_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
  replay_result JSONB;
  task_id_value UUID;
  task_row public.sistema_tasks%ROWTYPE;
  previous_snapshot JSONB;
  after_snapshot JSONB;
  project_tz TEXT := 'America/Argentina/Cordoba';
  actor_id_value UUID;
  actor_name_value TEXT;
  set_title BOOLEAN := false;
  set_description BOOLEAN := false;
  set_social_copy BOOLEAN := false;
  set_story BOOLEAN := false;
  story_value JSONB;
  set_priority BOOLEAN := false;
  set_deadline BOOLEAN := false;
  set_planned_publish_at BOOLEAN := false;
  set_labels BOOLEAN := false;
  set_assignee BOOLEAN := false;
  set_hours BOOLEAN := false;
  column_requested BOOLEAN := false;
  set_column BOOLEAN := false;
  set_task_type BOOLEAN := false;
  task_type_value TEXT;
  move_blockers JSONB;
  schedule_warnings JSONB := '[]'::JSONB;
  set_completed BOOLEAN := false;
  title_value TEXT;
  description_value TEXT;
  social_copy_value TEXT;
  priority_value TEXT;
  deadline_value TIMESTAMPTZ;
  planned_publish_at_value TIMESTAMPTZ;
  labels_value TEXT[];
  assignee_id_value UUID;
  hours_value NUMERIC;
  column_id_value UUID;
  completed_value BOOLEAN;
  next_position INTEGER;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  changed_fields_list TEXT[];
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_tasks_update_task',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'task_id',
        'task_query',
        'project_id',
        'project_query',
        'title',
        'description',
        'social_copy',
        'story',
        'task_type',
        'priority',
        'deadline',
        'planned_publish_at',
        'labels',
        'assignee_id',
        'assignee_query',
        'estimated_hours',
        'column_id',
        'column_query',
        'completed'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key and one task selector are required.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error(
      'invalid_idempotency_key',
      'idempotency_key must be a UUID.'
    );
  END IF;

  replay_result := private.mcp_tasks_replay(
    context_data, 'tasks.update_task', idempotency_uuid, p_request
  );
  IF replay_result IS NOT NULL THEN
    RETURN replay_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'project', p_request, 'project_id', 'project_query'
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;

  reference_result := private.mcp_tasks_resolve_reference(
    'task',
    p_request,
    'task_id',
    'task_query',
    (reference_result -> 'data' ->> 'id')::UUID
  );
  IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN reference_result;
  END IF;
  task_id_value := (reference_result -> 'data' ->> 'id')::UUID;

  SELECT task.*
  INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = task_id_value;

  IF NOT FOUND THEN
    RETURN private.mcp_error('task_not_found', 'The task no longer exists.');
  END IF;

  IF NOT public.sistema_can_write_project(task_row.project_id, actor_id_value) THEN
    RETURN private.mcp_error(
      'forbidden',
      'You do not have write permission on this project.'
    );
  END IF;

  SELECT private.editorial_effective_timezone(project.timezone)
  INTO project_tz
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;
  project_tz := COALESCE(project_tz, 'America/Argentina/Cordoba');

  IF p_request ? 'title' THEN
    text_result := private.mcp_tasks_text_value(p_request, 'title', 1, 300);
    IF NOT COALESCE((text_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN text_result;
    END IF;
    title_value := text_result -> 'data' ->> 'value';
    set_title := true;
  END IF;

  IF p_request ? 'description' THEN
    optional_result := private.mcp_optional_text(p_request, 'description', 5000);
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    description_value := optional_result -> 'data' ->> 'value';
    set_description := true;
  END IF;

  IF p_request ? 'social_copy' THEN
    optional_result := private.mcp_optional_text(p_request, 'social_copy', 5000);
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    social_copy_value := optional_result -> 'data' ->> 'value';
    set_social_copy := true;
  END IF;

  IF p_request ? 'story' THEN
    optional_result := private.mcp_tasks_story_value(p_request -> 'story');
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    story_value := optional_result -> 'data';
    set_story := true;
  END IF;

  IF p_request ? 'task_type' THEN
    IF jsonb_typeof(p_request -> 'task_type') <> 'null' THEN
      task_type_value := private.mcp_tasks_type_value(p_request -> 'task_type');
      IF task_type_value IS NULL THEN
        RETURN private.mcp_error(
          'invalid_task_type',
          'task_type must be diseno, copy, video, reel, story, strategy, revision, otro, or null to clear it.'
        );
      END IF;
    END IF;
    set_task_type := true;
  END IF;

  IF p_request ? 'priority' THEN
    priority_value := private.mcp_tasks_priority_value(p_request -> 'priority');
    IF priority_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_priority',
        'priority must be P1, P2, P3 or P4.'
      );
    END IF;
    set_priority := true;
  END IF;

  IF p_request ? 'deadline' THEN
    IF jsonb_typeof(p_request -> 'deadline') = 'null' THEN
      deadline_value := NULL;
    ELSE
      deadline_value := private.editorial_parse_instant(p_request -> 'deadline', project_tz);
      IF deadline_value IS NULL THEN
        RETURN private.mcp_error(
          'invalid_deadline',
          'deadline must be a date, an ISO instant, or null to clear it.'
        );
      END IF;
    END IF;
    set_deadline := true;
  END IF;

  IF p_request ? 'planned_publish_at' THEN
    IF jsonb_typeof(p_request -> 'planned_publish_at') = 'null' THEN
      planned_publish_at_value := NULL;
    ELSE
      planned_publish_at_value := private.editorial_parse_instant(
        p_request -> 'planned_publish_at',
        project_tz
      );
      IF planned_publish_at_value IS NULL THEN
        RETURN private.mcp_error(
          'invalid_planned_publish_at',
          'planned_publish_at must be a date, an ISO instant, or null to clear it.'
        );
      END IF;
    END IF;
    set_planned_publish_at := true;
  END IF;

  IF p_request ? 'labels' THEN
    optional_result := private.mcp_tasks_labels_value(
      COALESCE(NULLIF(p_request -> 'labels', 'null'::JSONB), '[]'::JSONB)
    );
    IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN optional_result;
    END IF;
    labels_value := ARRAY(
      SELECT jsonb_array_elements_text(optional_result -> 'data' -> 'value')
    );
    set_labels := true;
  END IF;

  IF p_request ? 'estimated_hours' THEN
    IF jsonb_typeof(p_request -> 'estimated_hours') = 'null' THEN
      hours_value := NULL;
    ELSE
      optional_result := private.mcp_tasks_hours_value(
        p_request -> 'estimated_hours'
      );
      IF NOT COALESCE((optional_result ->> 'ok')::BOOLEAN, false) THEN
        RETURN optional_result;
      END IF;
      hours_value := (optional_result -> 'data' ->> 'value')::NUMERIC;
    END IF;
    set_hours := true;
  END IF;

  IF jsonb_typeof(p_request -> 'assignee_id') = 'null'
    AND COALESCE(jsonb_typeof(p_request -> 'assignee_query'), 'null') <> 'null'
  THEN
    RETURN private.mcp_error(
      'ambiguous_member_selector',
      'Supply assignee_id null to clear the assignee or assignee_query to set one, not both.'
    );
  END IF;

  IF (p_request ? 'assignee_id') AND jsonb_typeof(p_request -> 'assignee_id') = 'null' THEN
    assignee_id_value := NULL;
    set_assignee := true;
  ELSIF (p_request ? 'assignee_id') OR (p_request ? 'assignee_query') THEN
    reference_result := private.mcp_tasks_resolve_reference(
      'member', p_request, 'assignee_id', 'assignee_query'
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    assignee_id_value := (reference_result -> 'data' ->> 'id')::UUID;
    set_assignee := true;
  END IF;

  IF (p_request ? 'column_id') OR (p_request ? 'column_query') THEN
    reference_result := private.mcp_tasks_resolve_reference(
      'column', p_request, 'column_id', 'column_query', task_row.project_id
    );
    IF NOT COALESCE((reference_result ->> 'ok')::BOOLEAN, false) THEN
      RETURN reference_result;
    END IF;
    column_id_value := (reference_result -> 'data' ->> 'id')::UUID;
    IF column_id_value IS NULL THEN
      RETURN private.mcp_error(
        'invalid_column',
        'The column must belong to the same project as the task.'
      );
    END IF;
    column_requested := true;
  END IF;

  IF p_request ? 'completed' THEN
    IF jsonb_typeof(p_request -> 'completed') <> 'boolean' THEN
      RETURN private.mcp_error(
        'invalid_completed',
        'completed must be a boolean.'
      );
    END IF;
    completed_value := (p_request ->> 'completed')::BOOLEAN;
    set_completed := true;
  END IF;

  IF NOT (
    set_title OR set_description OR set_social_copy OR set_story OR set_priority
    OR set_deadline OR set_planned_publish_at OR set_labels OR set_assignee
    OR set_hours OR column_requested OR set_completed OR set_task_type
  ) THEN
    RETURN private.mcp_error(
      'nothing_to_update',
      'The request does not change any field of the task.'
    );
  END IF;

  -- Mismo orden que el lote: primero la columna de destino, después la tarjeta.
  IF column_requested THEN
    PERFORM 1
    FROM public.sistema_columns AS board_column
    WHERE board_column.id = column_id_value
    FOR NO KEY UPDATE;
  END IF;

  SELECT task.*
  INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = task_id_value
    AND task.project_id = task_row.project_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN private.mcp_error(
      'concurrent_modification',
      'The task was deleted or moved to another project while this request was running.'
    );
  END IF;

  set_column := column_requested
    AND column_id_value IS DISTINCT FROM task_row.column_id;

  previous_snapshot := private.mcp_tasks_snapshot(task_id_value);

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'task_id', task_id_value,
      'project_id', task_row.project_id,
      'changes', jsonb_strip_nulls(
        jsonb_build_object(
          'title', CASE WHEN set_title THEN title_value END,
          'description', CASE WHEN set_description THEN description_value END,
          'social_copy', CASE WHEN set_social_copy THEN social_copy_value END,
          'story', CASE WHEN set_story THEN story_value END,
          'priority', CASE WHEN set_priority THEN priority_value END,
          'deadline', CASE WHEN set_deadline THEN deadline_value END,
          'planned_publish_at', CASE WHEN set_planned_publish_at THEN planned_publish_at_value END,
          'labels', CASE WHEN set_labels THEN to_jsonb(labels_value) END,
          'assignee_id', CASE WHEN set_assignee THEN assignee_id_value END,
          'estimated_hours', CASE WHEN set_hours THEN hours_value END,
          'task_type', CASE WHEN set_task_type THEN task_type_value END,
          'column_id', CASE WHEN column_requested THEN column_id_value END,
          'completed', CASE WHEN set_completed THEN completed_value END
        )
      ),
      'cleared_fields', (
        SELECT COALESCE(jsonb_agg(field.name), '[]'::JSONB)
        FROM (
          SELECT 'deadline' AS name WHERE set_deadline AND deadline_value IS NULL
          UNION ALL
          SELECT 'planned_publish_at' WHERE set_planned_publish_at AND planned_publish_at_value IS NULL
          UNION ALL
          SELECT 'assignee_id' WHERE set_assignee AND assignee_id_value IS NULL
          UNION ALL
          SELECT 'estimated_hours' WHERE set_hours AND hours_value IS NULL
          UNION ALL
          SELECT 'description' WHERE set_description AND description_value IS NULL
          UNION ALL
          SELECT 'social_copy' WHERE set_social_copy AND social_copy_value IS NULL
          UNION ALL
          SELECT 'task_type' WHERE set_task_type AND task_type_value IS NULL
        ) AS field
      )
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.update_task',
    'tasks.write',
    idempotency_uuid::TEXT,
    normalized_payload,
    private.mcp_tasks_risk(1)
  );
  IF NOT COALESCE((open_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN open_result;
  END IF;
  operation_id_value := (open_result -> 'data' ->> 'operation_id')::UUID;

  IF COALESCE((open_result -> 'data' ->> 'idempotent_replay')::BOOLEAN, false) THEN
    RETURN private.mcp_ok(
      (open_result -> 'data' -> 'view')
      || jsonb_build_object('idempotent_replay', true)
    );
  END IF;

  PERFORM private.mcp_tasks_remember_request(operation_id_value, p_request);

  IF column_requested AND NOT set_column AND NOT (
    set_title OR set_description OR set_social_copy OR set_story OR set_priority
    OR set_deadline OR set_planned_publish_at OR set_labels OR set_assignee
    OR set_hours OR set_completed OR set_task_type
  ) THEN
    PERFORM private.mcp_direct_operation_fail(operation_id_value, 'nothing_to_update');
    RETURN private.mcp_error(
      'nothing_to_update',
      'The request does not change any field of the task.'
    );
  END IF;

  -- Una historia sin tipo es una historia: así la reconoce la web.
  IF set_story AND NOT set_task_type AND task_row.task_type IS NULL THEN
    task_type_value := 'story';
    set_task_type := true;
  END IF;

  IF set_column THEN
    move_blockers := private.mcp_tasks_move_blockers(
      jsonb_build_array(
        jsonb_build_object(
          'task_id', task_id_value,
          'column_id', column_id_value,
          'completed', completed_value
        )
      )
    );
    IF jsonb_array_length(move_blockers) > 0 THEN
      PERFORM private.mcp_direct_operation_fail(operation_id_value, 'move_blocked');
      RETURN private.mcp_tasks_move_refusal(move_blockers);
    END IF;

    SELECT COALESCE(MAX(task.orden), -1) + 1
    INTO next_position
    FROM public.sistema_tasks AS task
    WHERE task.column_id = column_id_value;
  END IF;

  PERFORM pg_catalog.set_config('quepia.actor_user_id', actor_id_value::TEXT, true);
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', operation_id_value::TEXT, true);

  BEGIN
    UPDATE public.sistema_tasks AS task
    SET
      titulo = CASE WHEN set_title THEN title_value ELSE task.titulo END,
      descripcion = CASE
        WHEN set_description THEN description_value
        ELSE task.descripcion
      END,
      social_copy = CASE
        WHEN set_social_copy THEN social_copy_value
        ELSE task.social_copy
      END,
      type_metadata = CASE
        WHEN set_story THEN
          COALESCE(task.type_metadata, '{}'::JSONB) || jsonb_build_object(
            'story',
            (
              CASE
                WHEN jsonb_typeof(task.type_metadata -> 'story') = 'object'
                  THEN task.type_metadata -> 'story'
                ELSE '{}'::JSONB
              END
            ) || story_value || jsonb_build_object('prompt', '', 'renderMode', 'ai-overlay')
          )
        ELSE task.type_metadata
      END,
      task_type = CASE WHEN set_task_type THEN task_type_value ELSE task.task_type END,
      priority = CASE WHEN set_priority THEN priority_value ELSE task.priority END,
      deadline = CASE WHEN set_deadline THEN deadline_value ELSE task.deadline END,
      planned_publish_at = CASE
        WHEN set_planned_publish_at THEN planned_publish_at_value
        ELSE task.planned_publish_at
      END,
      labels = CASE WHEN set_labels THEN labels_value ELSE task.labels END,
      assignee_id = CASE
        WHEN set_assignee THEN assignee_id_value
        ELSE task.assignee_id
      END,
      estimated_hours = CASE
        WHEN set_hours THEN hours_value
        ELSE task.estimated_hours
      END,
      column_id = CASE WHEN set_column THEN column_id_value ELSE task.column_id END,
      orden = CASE WHEN set_column THEN next_position ELSE task.orden END,
      completed = CASE WHEN set_completed THEN completed_value ELSE task.completed END,
      completed_at = CASE
        WHEN set_completed AND completed_value THEN
          COALESCE(task.completed_at, clock_timestamp())
        WHEN set_completed THEN NULL
        ELSE task.completed_at
      END
    WHERE task.id = task_id_value;
  EXCEPTION
    WHEN OTHERS THEN
      PERFORM private.mcp_direct_operation_fail(
        operation_id_value,
        'task_update_failed'
      );
      PERFORM private.mcp_audit_event(
        'tasks.task.update_failed',
        'mcp_tasks_update_task',
        'failed',
        actor_id_value,
        (context_data ->> 'client_id')::UUID,
        (context_data ->> 'session_id')::UUID,
        operation_id_value,
        'tasks.write',
        jsonb_build_object('sqlstate', SQLSTATE, 'task_id', task_id_value)
      );
      RETURN private.mcp_error(
        'task_update_failed',
        'The task could not be updated.'
      );
  END;

  after_snapshot := private.mcp_tasks_snapshot(task_id_value);
  changed_fields_list := array_remove(ARRAY[
    CASE WHEN set_title THEN 'titulo' END,
    CASE WHEN set_description THEN 'descripcion' END,
    CASE WHEN set_social_copy THEN 'social_copy' END,
    CASE WHEN set_story THEN 'story' END,
    CASE WHEN set_task_type THEN 'task_type' END,
    CASE WHEN set_priority THEN 'priority' END,
    CASE WHEN set_deadline THEN 'deadline' END,
    CASE WHEN set_planned_publish_at THEN 'planned_publish_at' END,
    CASE WHEN set_labels THEN 'labels' END,
    CASE WHEN set_assignee THEN 'assignee_id' END,
    CASE WHEN set_hours THEN 'estimated_hours' END,
    CASE WHEN set_column THEN 'column_id' END,
    CASE WHEN set_completed THEN 'completed' END
  ]::TEXT[], NULL);

  SELECT member.nombre INTO actor_name_value
  FROM public.sistema_users AS member
  WHERE member.id = actor_id_value;

  INSERT INTO public.sistema_kanban_change_log(
    project_id,
    task_id,
    actor_id,
    actor_name,
    source,
    mcp_operation_id,
    mcp_client_id,
    before_state,
    after_state,
    changed_fields,
    reason
  )
  VALUES (
    task_row.project_id,
    task_id_value,
    actor_id_value,
    actor_name_value,
    'mcp',
    operation_id_value,
    (context_data ->> 'client_id')::UUID,
    previous_snapshot,
    after_snapshot,
    changed_fields_list,
    'Actualización individual por MCP'
  );

  PERFORM private.mcp_tasks_record_undo(
    operation_id_value,
    0,
    'restore_row',
    'sistema_tasks',
    task_id_value,
    previous_snapshot
  );

  IF set_planned_publish_at
    AND planned_publish_at_value IS DISTINCT FROM task_row.planned_publish_at
  THEN
    schedule_warnings := private.mcp_tasks_schedule_warnings(
      task_id_value, planned_publish_at_value, project_tz
    );
  END IF;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_tasks',
    task_id_value,
    private.mcp_tasks_summary(task_id_value)
      || CASE
        WHEN jsonb_array_length(schedule_warnings) > 0
          THEN jsonb_build_object('warnings', schedule_warnings)
        ELSE '{}'::JSONB
      END
  );

  PERFORM private.mcp_audit_event(
    'tasks.task.updated',
    'mcp_tasks_update_task',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'task_id', task_id_value,
      'idempotency_key', idempotency_uuid
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object('idempotent_replay', false)
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'tasks.task.update_failed',
      'mcp_tasks_update_task',
      'failed',
      private.mcp_parse_uuid(context_data ->> 'user_id'),
      private.mcp_parse_uuid(context_data ->> 'client_id'),
      private.mcp_parse_uuid(context_data ->> 'session_id'),
      operation_id_value,
      'tasks.write',
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'task_update_failed',
      'The task could not be updated.'
    );
END
$mcp_tasks_update_task$;

-- Interpretaba las fechas sin hora a las 12:00 UTC. Ya no la usa nadie.
DROP FUNCTION IF EXISTS private.mcp_tasks_deadline_value(JSONB);
