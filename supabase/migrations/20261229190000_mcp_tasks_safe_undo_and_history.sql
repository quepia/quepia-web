-- Tareas del MCP, entrega 1 (auditoría del 29/12/2026):
--
--   1. El historial del tablero deja de depender de la tarjeta. Sus claves
--      foráneas borraban o modificaban filas que el trigger append-only
--      protege, y por eso no se podía eliminar ninguna tarjeta con historial.
--   2. Deshacer compara contenido en vez de la hora de edición y se niega si
--      hay algo que la operación no creó, diciendo qué es.
--
-- Quitar un vencimiento ya lo resuelve 20261229170000 en el mismo trigger.
-- No borra ni modifica filas existentes.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Historial independiente de la vida de la tarjeta
-- ---------------------------------------------------------------------------

ALTER TABLE public.sistema_kanban_change_log
  DROP CONSTRAINT IF EXISTS sistema_kanban_change_log_task_id_fkey,
  DROP CONSTRAINT IF EXISTS sistema_kanban_change_log_project_id_fkey,
  DROP CONSTRAINT IF EXISTS sistema_kanban_change_log_actor_id_fkey;

COMMENT ON TABLE public.sistema_kanban_change_log IS
  'Historial inalterable del tablero. task_id, project_id y actor_id son datos históricos sin clave foránea: la fila sobrevive a lo que describe.';

-- ---------------------------------------------------------------------------
-- 2. Cómo quedó cada fila después de la operación
-- ---------------------------------------------------------------------------

ALTER TABLE private.mcp_operation_undo
  ADD COLUMN IF NOT EXISTS after_snapshot JSONB;

COMMENT ON COLUMN private.mcp_operation_undo.after_snapshot IS
  'Estado de la fila apenas terminó la operación. Deshacer lo compara con el actual para no pisar cambios posteriores. NULL en operaciones previas al 29/12/2026.';

CREATE OR REPLACE FUNCTION private.mcp_tasks_snapshot(p_task_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_snapshot$
  SELECT jsonb_build_object(
    'titulo', task.titulo,
    'descripcion', task.descripcion,
    'priority', task.priority,
    'deadline', task.deadline,
    'planned_publish_at', task.planned_publish_at,
    'labels', to_jsonb(task.labels),
    'assignee_id', task.assignee_id,
    'estimated_hours', task.estimated_hours,
    'column_id', task.column_id,
    'orden', task.orden,
    'completed', task.completed,
    'completed_at', task.completed_at,
    'social_copy', task.social_copy,
    'type_metadata', task.type_metadata,
    'task_type', task.task_type,
    'link', task.link,
    'blocking_subtasks', task.blocking_subtasks,
    'parent_task_id', task.parent_task_id,
    'updated_at', task.updated_at
  )
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
$mcp_tasks_snapshot$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_entity_state(
  p_entity_table TEXT,
  p_entity_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_entity_state$
DECLARE
  state_value JSONB;
BEGIN
  IF p_entity_table = 'sistema_tasks' THEN
    state_value := private.mcp_tasks_snapshot(p_entity_id);
  ELSIF p_entity_table = 'sistema_subtasks' THEN
    state_value := private.mcp_tasks_subtask_snapshot(p_entity_id);
  ELSIF p_entity_table IN (
    'sistema_columns', 'sistema_projects', 'sistema_comments', 'sistema_task_links'
  ) THEN
    EXECUTE pg_catalog.format(
      'SELECT to_jsonb(entity) FROM public.%I AS entity WHERE entity.id = $1',
      p_entity_table
    )
    INTO state_value
    USING p_entity_id;
  END IF;

  -- El orden y las marcas de tiempo cambian sin que nadie edite la fila.
  RETURN state_value - ARRAY['orden', 'updated_at', 'created_at'];
END
$mcp_tasks_entity_state$;

REVOKE ALL ON FUNCTION private.mcp_tasks_entity_state(TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role;

-- Los que escriben llaman a esta función después de escribir, así que acá se
-- puede guardar el estado final sin tocar cada herramienta. Los destinos de
-- publicación se registran antes y se validan por la evidencia del proveedor.
CREATE OR REPLACE FUNCTION private.mcp_tasks_record_undo(
  p_operation_id UUID,
  p_ordinal INTEGER,
  p_undo_action TEXT,
  p_entity_table TEXT,
  p_entity_id UUID,
  p_snapshot JSONB DEFAULT NULL::JSONB
)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_record_undo$
  INSERT INTO private.mcp_operation_undo(
    operation_id,
    ordinal,
    undo_action,
    entity_table,
    entity_id,
    snapshot,
    after_snapshot
  )
  VALUES (
    p_operation_id,
    p_ordinal,
    p_undo_action,
    p_entity_table,
    p_entity_id,
    p_snapshot,
    private.mcp_tasks_entity_state(p_entity_table, p_entity_id)
  );
$mcp_tasks_record_undo$;

-- ---------------------------------------------------------------------------
-- 3. Qué cuelga de una fila que la operación no creó
-- ---------------------------------------------------------------------------

-- Recorre las claves foráneas en vez de una lista fija: una tabla nueva que
-- apunte a tarjetas o proyectos frena la anulación desde el primer día.
CREATE OR REPLACE FUNCTION private.mcp_tasks_undo_children(
  p_operation_id UUID,
  p_parent REGCLASS,
  p_parent_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_undo_children$
DECLARE
  -- Registros automáticos o preferencias: no son trabajo de nadie.
  ignored_tables CONSTANT TEXT[] := ARRAY[
    'sistema_editorial_events',
    'sistema_asset_access_logs',
    'sistema_asset_zip_cache',
    'sistema_telegram_message_links',
    'sistema_favorites'
  ];
  parent_key TEXT := CASE p_parent
    WHEN 'public.sistema_projects'::REGCLASS THEN 'project_id'
    WHEN 'public.sistema_columns'::REGCLASS THEN 'column_id'
    ELSE 'task_id'
  END;
  reference RECORD;
  found_items JSONB;
  result JSONB := '[]'::JSONB;
BEGIN
  IF COALESCE(cardinality(p_parent_ids), 0) = 0 THEN
    RETURN result;
  END IF;

  FOR reference IN
    SELECT DISTINCT child.oid::REGCLASS AS child_table, child.relname, child_column.attname
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_class AS child ON child.oid = con.conrelid
    CROSS JOIN LATERAL unnest(con.conkey, con.confkey) AS pair(child_attnum, parent_attnum)
    JOIN pg_catalog.pg_attribute AS parent_column
      ON parent_column.attrelid = con.confrelid
      AND parent_column.attnum = pair.parent_attnum
      AND parent_column.attname = 'id'
    JOIN pg_catalog.pg_attribute AS child_column
      ON child_column.attrelid = con.conrelid
      AND child_column.attnum = pair.child_attnum
    WHERE con.contype = 'f'
      AND con.confrelid = p_parent
      AND NOT (child.relname = ANY(ignored_tables))
    ORDER BY child.relname, child_column.attname
  LOOP
    EXECUTE pg_catalog.format(
      $query$
        SELECT jsonb_agg(
          jsonb_build_object(
            %2$L, grouped.parent_id,
            'kind', %3$L::TEXT,
            'count', grouped.total,
            'ids', to_jsonb(grouped.ids)
          )
          ORDER BY grouped.parent_id
        )
        FROM (
          SELECT
            child.%4$I AS parent_id,
            COUNT(*)::INTEGER AS total,
            (array_agg(to_jsonb(child) ->> 'id'))[1:5] AS ids
          FROM %1$s AS child
          WHERE child.%4$I = ANY($1)
            AND NOT EXISTS (
              SELECT 1
              FROM private.mcp_operation_undo AS undo
              WHERE undo.operation_id = $2
                AND undo.undo_action = 'delete_row'
                AND undo.entity_table = %3$L
                AND undo.entity_id::TEXT = to_jsonb(child) ->> 'id'
            )
            %5$s
          GROUP BY child.%4$I
        ) AS grouped
      $query$,
      reference.child_table,
      parent_key,
      reference.relname,
      reference.attname,
      -- El dueño entra como miembro por un trigger al crear el proyecto.
      CASE WHEN reference.relname = 'sistema_project_members' THEN
        'AND NOT EXISTS (
          SELECT 1 FROM public.sistema_projects AS owned
          WHERE owned.id = child.project_id AND owned.owner_id = child.user_id
        )'
      ELSE '' END
    )
    INTO found_items
    USING p_parent_ids, p_operation_id;

    result := result || COALESCE(found_items, '[]'::JSONB);
  END LOOP;

  RETURN result;
END
$mcp_tasks_undo_children$;

REVOKE ALL ON FUNCTION private.mcp_tasks_undo_children(UUID, REGCLASS, UUID[])
  FROM PUBLIC, anon, authenticated, service_role;

-- Convierte los bloqueos en un error que dice qué se perdería y dónde.
CREATE OR REPLACE FUNCTION private.mcp_tasks_undo_refusal(p_blockers JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_undo_refusal$
DECLARE
  has_children BOOLEAN;
  summary_value TEXT;
BEGIN
  has_children := EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_blockers) AS item
    WHERE item ->> 'reason' = 'added_later'
  );

  SELECT string_agg(line.text_value, '; ' ORDER BY line.position)
  INTO summary_value
  FROM (
    SELECT
      entry.position,
      COALESCE('«' || left(entry.item ->> 'title', 80) || '»: ', '')
        || CASE entry.item ->> 'reason'
          WHEN 'added_later' THEN
            (entry.item ->> 'count') || ' ' || CASE entry.item ->> 'kind'
              WHEN 'sistema_assets' THEN 'archivo(s)'
              WHEN 'sistema_comments' THEN 'comentario(s)'
              WHEN 'sistema_subtasks' THEN 'subtarea(s)'
              WHEN 'sistema_task_links' THEN 'enlace(s)'
              WHEN 'sistema_task_dependencies' THEN 'dependencia(s)'
              WHEN 'sistema_zernio_publications' THEN 'publicación(es) de Zernio'
              WHEN 'sistema_task_publication_targets' THEN 'destino(s) de publicación'
              WHEN 'sistema_calendar_events' THEN 'evento(s) de calendario'
              WHEN 'sistema_story_generations' THEN 'historia(s) generadas'
              WHEN 'sistema_client_notification_schedules' THEN 'aviso(s) programados al cliente'
              WHEN 'sistema_tasks' THEN 'tarjeta(s)'
              WHEN 'sistema_projects' THEN 'subproyecto(s)'
              WHEN 'sistema_columns' THEN 'columna(s)'
              WHEN 'sistema_project_members' THEN 'miembro(s)'
              ELSE 'registro(s) en ' || (entry.item ->> 'kind')
            END
          WHEN 'dependency_cycle' THEN 'volver a poner la dependencia dejaría dos tarjetas esperándose entre sí'
          WHEN 'missing' THEN 'ya no existe'
          ELSE 'cambió después de la operación'
        END AS text_value
    FROM jsonb_array_elements(p_blockers) WITH ORDINALITY AS entry(item, position)
    WHERE entry.position <= 6
  ) AS line;

  IF jsonb_array_length(p_blockers) > 6 THEN
    summary_value := summary_value || '; y '
      || (jsonb_array_length(p_blockers) - 6)::TEXT || ' más';
  END IF;

  RETURN private.mcp_error(
    CASE
      WHEN has_children
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_blockers) AS item
          WHERE item ->> 'reason' = 'dependency_cycle'
        )
      THEN 'undo_blocked'
      ELSE 'undo_superseded'
    END,
    CASE
      WHEN has_children THEN 'No se anuló nada, porque se perdería trabajo agregado después. '
      ELSE 'No se anuló nada. '
    END || summary_value || '.',
    jsonb_build_object('blockers', p_blockers)
  );
END
$mcp_tasks_undo_refusal$;

REVOKE ALL ON FUNCTION private.mcp_tasks_undo_refusal(JSONB)
  FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Deshacer
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mcp_tasks_undo_operation(
  p_operation_id UUID,
  p_committed_at TIMESTAMPTZ,
  p_actor_id UUID DEFAULT NULL::UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_undo_operation$
DECLARE
  -- Estos campos no se restauran, así que cambiarlos no impide deshacer una edición.
  untouched_task_fields CONSTANT TEXT[] := ARRAY['link', 'blocking_subtasks', 'parent_task_id'];
  operation_row private.mcp_operations%ROWTYPE;
  undo_row private.mcp_operation_undo%ROWTYPE;
  task_row public.sistema_tasks%ROWTYPE;
  target_row public.sistema_task_publication_targets%ROWTYPE;
  publication_id_value UUID;
  publication_task_id UUID;
  linked_task_id UUID;
  previous_task_id UUID;
  entity_project_id UUID;
  current_state JSONB;
  expected_state JSONB;
  changed_fields_list TEXT[];
  is_superseded BOOLEAN;
  title_value TEXT;
  task_ids UUID[];
  column_ids UUID[];
  project_ids UUID[];
  blockers JSONB := '[]'::JSONB;
  live_count INTEGER := 0;
  restore_count INTEGER := 0;
  creates_cycle BOOLEAN;
  actor_name_value TEXT;
  before_json JSONB;
  after_json JSONB;
BEGIN
  SELECT operation.*
  INTO operation_row
  FROM private.mcp_operations AS operation
  WHERE operation.id = p_operation_id;

  IF EXISTS (
    SELECT 1
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
      AND undo.entity_table NOT IN (
        'sistema_tasks',
        'sistema_task_publication_targets',
        'sistema_columns',
        'sistema_projects',
        'sistema_subtasks',
        'sistema_comments',
        'sistema_notifications',
        'sistema_task_links',
        'sistema_task_dependencies'
      )
  ) THEN
    RETURN private.mcp_error(
      'operation_not_voidable',
      'The operation points at a table this undo does not know.'
    );
  END IF;

  -- Fase 1: bloquear y validar todo antes de escribir. El orden es siempre el
  -- mismo (proyecto, columna, tarjeta, publicación). Con la fila bloqueada,
  -- nadie puede colgarle nada nuevo hasta que esto termine.
  PERFORM 1 FROM public.sistema_projects AS project
  WHERE project.id IN (
    SELECT undo.entity_id FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id AND undo.entity_table = 'sistema_projects'
  )
  ORDER BY project.id
  FOR UPDATE;

  PERFORM 1 FROM public.sistema_columns AS board_column
  WHERE board_column.id IN (
    SELECT undo.entity_id FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id AND undo.entity_table = 'sistema_columns'
  )
  ORDER BY board_column.id
  FOR UPDATE;

  PERFORM 1 FROM public.sistema_columns AS board_column
  WHERE board_column.id IN (
    SELECT (undo.snapshot ->> 'column_id')::UUID FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
      AND undo.entity_table = 'sistema_tasks'
      AND undo.undo_action = 'restore_row'
  )
  ORDER BY board_column.id
  FOR KEY SHARE;

  PERFORM 1 FROM public.sistema_tasks AS task
  WHERE task.id IN (
    SELECT undo.entity_id FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id AND undo.entity_table = 'sistema_tasks'
  )
  ORDER BY task.id
  FOR UPDATE;

  -- Un vínculo mueve la publicación además de sus destinos.
  IF operation_row.operation_type = 'tasks.link_publication' THEN
    publication_id_value := private.mcp_parse_uuid(operation_row.normalized_payload ->> 'publication_id');
    linked_task_id := private.mcp_parse_uuid(operation_row.normalized_payload ->> 'task_id');
  END IF;

  IF publication_id_value IS NOT NULL THEN
    SELECT private.mcp_parse_uuid(undo.snapshot ->> 'task_id')
    INTO previous_task_id
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
      AND undo.entity_table = 'sistema_task_publication_targets'
      AND undo.undo_action = 'restore_row'
    ORDER BY undo.ordinal
    LIMIT 1;

    SELECT publication.task_id
    INTO publication_task_id
    FROM public.sistema_zernio_publications AS publication
    WHERE publication.id = publication_id_value
    FOR UPDATE;

    IF FOUND THEN
      IF previous_task_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM public.sistema_tasks AS task WHERE task.id = previous_task_id)
      THEN
        RETURN private.mcp_error(
          'undo_blocked',
          'No se anuló nada: no consta la tarjeta anterior de la publicación, o ya no existe. Vinculala a mano a la que corresponda.',
          jsonb_build_object('publication_id', publication_id_value)
        );
      END IF;
      IF publication_task_id IS DISTINCT FROM linked_task_id THEN
        RETURN private.mcp_error(
          'undo_superseded',
          'No se anuló nada: la publicación se movió a otra tarjeta después de este vínculo.',
          jsonb_build_object('publication_id', publication_id_value, 'task_id', publication_task_id)
        );
      END IF;
    ELSE
      publication_id_value := NULL;
    END IF;
  END IF;

  FOR undo_row IN
    SELECT undo.*
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
    ORDER BY undo.ordinal
  LOOP
    current_state := NULL;
    expected_state := undo_row.after_snapshot;
    changed_fields_list := NULL;
    is_superseded := false;
    title_value := NULL;
    entity_project_id := NULL;

    IF undo_row.undo_action = 'restore_row' THEN
      restore_count := restore_count + 1;
    END IF;

    IF undo_row.entity_table = 'sistema_task_publication_targets' THEN
      SELECT target.*
      INTO target_row
      FROM public.sistema_task_publication_targets AS target
      WHERE target.id = undo_row.entity_id
      FOR UPDATE;

      IF NOT FOUND THEN
        CONTINUE;
      END IF;
      live_count := live_count + 1;

      IF p_actor_id IS NOT NULL
        AND NOT public.sistema_can_write_project(target_row.project_id, p_actor_id)
      THEN
        RETURN private.mcp_error(
          'forbidden',
          'You no longer have write permission on the project for this link.',
          jsonb_build_object('target_id', undo_row.entity_id)
        );
      END IF;

      IF (
        target_row.provider_event_at IS NOT NULL
        AND p_committed_at IS NOT NULL
        AND target_row.provider_event_at > p_committed_at
      ) OR (
        target_row.last_verified_at IS NOT NULL
        AND p_committed_at IS NOT NULL
        AND target_row.last_verified_at > p_committed_at
        AND target_row.evidence_type IN ('provider_webhook', 'provider_sync', 'provider_analytics_link')
      ) OR (
        target_row.linked_at IS NOT NULL
        AND p_committed_at IS NOT NULL
        AND target_row.linked_at > p_committed_at
      ) OR (
        undo_row.undo_action = 'delete_row'
        AND target_row.publication_id IS NOT NULL
      ) THEN
        RETURN private.mcp_error(
          'undo_superseded',
          'No se anuló nada: el destino de publicación cambió después de este vínculo.',
          jsonb_build_object('target_id', undo_row.entity_id)
        );
      END IF;
      CONTINUE;
    END IF;

    IF undo_row.entity_table IN ('sistema_notifications', 'sistema_task_dependencies') THEN
      live_count := live_count + 1;
      CONTINUE;
    END IF;

    IF undo_row.entity_table = 'sistema_subtasks' THEN
      PERFORM 1 FROM public.sistema_subtasks AS subtask
      WHERE subtask.id = undo_row.entity_id
      FOR UPDATE;
    END IF;

    current_state := private.mcp_tasks_entity_state(undo_row.entity_table, undo_row.entity_id);
    IF current_state IS NULL THEN
      CONTINUE;
    END IF;
    live_count := live_count + 1;
    title_value := COALESCE(
      current_state ->> 'titulo', current_state ->> 'nombre', left(current_state ->> 'contenido', 80)
    );

    IF undo_row.entity_table = 'sistema_tasks' THEN
      SELECT task.* INTO task_row
      FROM public.sistema_tasks AS task
      WHERE task.id = undo_row.entity_id;
      entity_project_id := task_row.project_id;
    ELSIF undo_row.entity_table = 'sistema_columns' THEN
      entity_project_id := (current_state ->> 'project_id')::UUID;
    ELSIF undo_row.entity_table = 'sistema_projects' THEN
      entity_project_id := undo_row.entity_id;
    END IF;

    IF entity_project_id IS NOT NULL
      AND p_actor_id IS NOT NULL
      AND NOT public.sistema_can_write_project(entity_project_id, p_actor_id)
    THEN
      RETURN private.mcp_error(
        'forbidden',
        'You no longer have write permission on the project for this operation.',
        jsonb_build_object('project_id', entity_project_id, 'id', undo_row.entity_id)
      );
    END IF;

    -- Operaciones previas a `after_snapshot`: se reconstruye lo que dejaron con
    -- el historial o con el pedido original.
    IF expected_state IS NULL AND undo_row.entity_table = 'sistema_tasks' THEN
      SELECT log.after_state
      INTO expected_state
      FROM public.sistema_kanban_change_log AS log
      WHERE log.mcp_operation_id = p_operation_id
        AND log.task_id = undo_row.entity_id
      ORDER BY log.created_at
      LIMIT 1;

      IF expected_state IS NULL THEN
        is_superseded := task_row.updated_at IS NOT NULL
          AND p_committed_at IS NOT NULL
          AND task_row.updated_at > p_committed_at;
      END IF;
    ELSIF expected_state IS NULL AND undo_row.entity_table = 'sistema_subtasks' THEN
      IF undo_row.undo_action = 'delete_row' THEN
        expected_state := jsonb_build_object(
          'titulo', operation_row.normalized_payload -> 'subtasks' -> undo_row.ordinal -> 'title',
          'completed', false,
          'assignee_id', operation_row.normalized_payload -> 'subtasks' -> undo_row.ordinal -> 'assignee_id'
        );
      ELSE
        expected_state := undo_row.snapshot || jsonb_strip_nulls(jsonb_build_object(
          'titulo', operation_row.normalized_payload -> 'changes' -> 'title',
          'completed', operation_row.normalized_payload -> 'changes' -> 'completed',
          'assignee_id', operation_row.normalized_payload -> 'changes' -> 'assignee_id'
        ));
        -- El pedido viejo no guardaba «quitar responsable».
        IF NOT (COALESCE(operation_row.normalized_payload -> 'changes', '{}'::JSONB) ? 'assignee_id')
          AND jsonb_typeof(current_state -> 'assignee_id') = 'null'
        THEN
          expected_state := expected_state - 'assignee_id';
        END IF;
      END IF;
    ELSIF expected_state IS NULL
      AND undo_row.entity_table IN ('sistema_projects', 'sistema_comments')
    THEN
      EXECUTE pg_catalog.format(
        'SELECT entity.updated_at > $2 FROM public.%I AS entity WHERE entity.id = $1',
        undo_row.entity_table
      )
      INTO is_superseded
      USING undo_row.entity_id, p_committed_at;
      is_superseded := COALESCE(is_superseded, false);
    END IF;

    IF expected_state IS NOT NULL THEN
      SELECT array_agg(expected.key ORDER BY expected.key)
      INTO changed_fields_list
      FROM jsonb_each(expected_state) AS expected
      WHERE expected.key NOT IN ('orden', 'updated_at', 'created_at')
        AND NOT (
          undo_row.undo_action = 'restore_row'
          AND expected.key = ANY(untouched_task_fields)
        )
        AND COALESCE(NULLIF(current_state -> expected.key, 'null'::JSONB), '""'::JSONB)
          IS DISTINCT FROM COALESCE(NULLIF(expected.value, 'null'::JSONB), '""'::JSONB);
      is_superseded := changed_fields_list IS NOT NULL;
    END IF;

    IF is_superseded THEN
      blockers := blockers || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'reason', 'changed_later',
        'kind', undo_row.entity_table,
        'id', undo_row.entity_id,
        'task_id', CASE WHEN undo_row.entity_table = 'sistema_tasks' THEN undo_row.entity_id END,
        'title', title_value,
        'changed_fields', to_jsonb(changed_fields_list)
      )));
    ELSIF undo_row.entity_table = 'sistema_tasks'
      AND undo_row.undo_action = 'restore_row'
      AND NOT EXISTS (
        SELECT 1 FROM public.sistema_columns AS board_column
        WHERE board_column.id = (undo_row.snapshot ->> 'column_id')::UUID
          AND board_column.project_id = task_row.project_id
      )
    THEN
      blockers := blockers || jsonb_build_array(jsonb_build_object(
        'reason', 'missing',
        'kind', 'sistema_columns',
        'id', undo_row.snapshot ->> 'column_id',
        'title', 'La columna anterior de ' || title_value
      ));
    END IF;
  END LOOP;

  IF restore_count > 0 AND live_count = 0 THEN
    RETURN private.mcp_error(
      'undo_superseded',
      'No se anuló nada: lo que cambió esta operación ya no existe.'
    );
  END IF;

  -- Todo lo que cuelga de las filas a borrar y no creó esta operación.
  SELECT
    COALESCE(array_agg(undo.entity_id) FILTER (WHERE undo.entity_table = 'sistema_tasks'), '{}'),
    COALESCE(array_agg(undo.entity_id) FILTER (WHERE undo.entity_table = 'sistema_columns'), '{}'),
    COALESCE(array_agg(undo.entity_id) FILTER (WHERE undo.entity_table = 'sistema_projects'), '{}')
  INTO task_ids, column_ids, project_ids
  FROM private.mcp_operation_undo AS undo
  WHERE undo.operation_id = p_operation_id
    AND undo.undo_action = 'delete_row';

  -- Las tarjetas de un proyecto ya cuentan por el proyecto.
  IF cardinality(project_ids) > 0 THEN
    column_ids := '{}';
  END IF;

  SELECT blockers || COALESCE(jsonb_agg(
    jsonb_strip_nulls(
      jsonb_build_object(
        'reason', 'added_later',
        'title', COALESCE(task.titulo, board_column.nombre, project.nombre)
      ) || child.item
    )
  ), '[]'::JSONB)
  INTO blockers
  FROM jsonb_array_elements(
    private.mcp_tasks_undo_children(p_operation_id, 'public.sistema_tasks'::REGCLASS, task_ids)
    || private.mcp_tasks_undo_children(p_operation_id, 'public.sistema_columns'::REGCLASS, column_ids)
    || private.mcp_tasks_undo_children(p_operation_id, 'public.sistema_projects'::REGCLASS, project_ids)
  ) AS child(item)
  LEFT JOIN public.sistema_tasks AS task ON task.id = (child.item ->> 'task_id')::UUID
  LEFT JOIN public.sistema_columns AS board_column ON board_column.id = (child.item ->> 'column_id')::UUID
  LEFT JOIN public.sistema_projects AS project ON project.id = (child.item ->> 'project_id')::UUID;

  -- Volver a poner una dependencia no puede cerrar un círculo.
  WITH RECURSIVE restored AS (
    SELECT
      (undo.snapshot ->> 'task_id')::UUID AS task_id,
      (undo.snapshot ->> 'depends_on_id')::UUID AS depends_on_id
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
      AND undo.entity_table = 'sistema_task_dependencies'
      AND undo.undo_action = 'insert_row'
  ), edges AS (
    SELECT dependency.task_id, dependency.depends_on_id
    FROM public.sistema_task_dependencies AS dependency
    WHERE NOT EXISTS (
      SELECT 1
      FROM private.mcp_operation_undo AS undo
      WHERE undo.operation_id = p_operation_id
        AND undo.entity_table = 'sistema_task_dependencies'
        AND undo.undo_action = 'delete_row'
        AND (undo.snapshot ->> 'task_id')::UUID = dependency.task_id
        AND undo.entity_id = dependency.depends_on_id
    )
    UNION
    SELECT restored.task_id, restored.depends_on_id FROM restored
  ), reachable(origin, node) AS (
    SELECT restored.task_id, restored.depends_on_id FROM restored
    UNION
    SELECT reachable.origin, edges.depends_on_id
    FROM reachable
    JOIN edges ON edges.task_id = reachable.node
  )
  SELECT EXISTS (SELECT 1 FROM reachable WHERE reachable.node = reachable.origin)
  INTO creates_cycle;

  IF creates_cycle THEN
    blockers := blockers || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'reason', 'dependency_cycle',
      'kind', 'sistema_task_dependencies',
      'task_id', operation_row.entity_id,
      'title', (SELECT task.titulo FROM public.sistema_tasks AS task WHERE task.id = operation_row.entity_id)
    )));
  END IF;

  IF jsonb_array_length(blockers) > 0 THEN
    RETURN private.mcp_tasks_undo_refusal(blockers);
  END IF;

  IF p_actor_id IS NOT NULL THEN
    SELECT member.nombre INTO actor_name_value
    FROM public.sistema_users AS member
    WHERE member.id = p_actor_id;
  END IF;

  -- Fase 2: escribir todo o nada.
  PERFORM pg_catalog.set_config('quepia.change_source', 'mcp', true);
  PERFORM pg_catalog.set_config('quepia.actor_user_id', COALESCE(p_actor_id::TEXT, ''), true);
  PERFORM pg_catalog.set_config('quepia.mcp_operation_id', p_operation_id::TEXT, true);

  IF publication_id_value IS NOT NULL THEN
    UPDATE public.sistema_zernio_publications AS publication
    SET task_id = previous_task_id, updated_at = now()
    WHERE publication.id = publication_id_value;
  END IF;

  FOR undo_row IN
    SELECT undo.*
    FROM private.mcp_operation_undo AS undo
    WHERE undo.operation_id = p_operation_id
    ORDER BY undo.ordinal DESC
  LOOP
    IF undo_row.undo_action = 'delete_row' THEN
      IF undo_row.entity_table = 'sistema_task_dependencies' THEN
        DELETE FROM public.sistema_task_dependencies AS dependency
        WHERE dependency.task_id = (undo_row.snapshot ->> 'task_id')::UUID
          AND dependency.depends_on_id = undo_row.entity_id;
      ELSE
        -- El nombre de la tabla ya se validó contra la lista de arriba.
        EXECUTE pg_catalog.format(
          'DELETE FROM public.%I AS entity WHERE entity.id = $1',
          undo_row.entity_table
        )
        USING undo_row.entity_id;
      END IF;

      -- Una notificación no tiene clave foránea: sin esto queda apuntando a
      -- una tarjeta que ya no existe.
      IF undo_row.entity_table = 'sistema_tasks' THEN
        DELETE FROM public.sistema_notifications AS notification
        WHERE notification.data ->> 'task_id' = undo_row.entity_id::TEXT
          OR notification.data ->> 'taskId' = undo_row.entity_id::TEXT
          OR notification.link = '/sistema?taskId=' || undo_row.entity_id::TEXT;
      END IF;
    ELSIF undo_row.undo_action = 'restore_row' THEN
      IF undo_row.entity_table = 'sistema_tasks' THEN
        SELECT task.*
        INTO task_row
        FROM public.sistema_tasks AS task
        WHERE task.id = undo_row.entity_id;

        IF NOT FOUND THEN
          CONTINUE;
        END IF;

        before_json := private.mcp_tasks_snapshot(undo_row.entity_id);

        UPDATE public.sistema_tasks AS task
        SET
          titulo = undo_row.snapshot ->> 'titulo',
          descripcion = undo_row.snapshot ->> 'descripcion',
          priority = undo_row.snapshot ->> 'priority',
          deadline = (undo_row.snapshot ->> 'deadline')::TIMESTAMPTZ,
          planned_publish_at = CASE
            WHEN undo_row.snapshot ? 'planned_publish_at' THEN
              (undo_row.snapshot ->> 'planned_publish_at')::TIMESTAMPTZ
            ELSE task.planned_publish_at
          END,
          labels = CASE
            WHEN jsonb_typeof(undo_row.snapshot -> 'labels') = 'array' THEN
              ARRAY(SELECT jsonb_array_elements_text(undo_row.snapshot -> 'labels'))
            ELSE NULL
          END,
          assignee_id = (undo_row.snapshot ->> 'assignee_id')::UUID,
          estimated_hours = (undo_row.snapshot ->> 'estimated_hours')::NUMERIC,
          column_id = (undo_row.snapshot ->> 'column_id')::UUID,
          -- Si no cambió de columna, se respeta el orden que tenga ahora.
          orden = CASE
            WHEN task.column_id IS DISTINCT FROM (undo_row.snapshot ->> 'column_id')::UUID
              THEN (undo_row.snapshot ->> 'orden')::INTEGER
            ELSE task.orden
          END,
          completed = (undo_row.snapshot ->> 'completed')::BOOLEAN,
          completed_at = (undo_row.snapshot ->> 'completed_at')::TIMESTAMPTZ,
          social_copy = undo_row.snapshot ->> 'social_copy',
          type_metadata = CASE
            WHEN undo_row.snapshot ? 'type_metadata'
              THEN NULLIF(undo_row.snapshot -> 'type_metadata', 'null'::JSONB)
            ELSE task.type_metadata
          END,
          task_type = CASE
            WHEN undo_row.snapshot ? 'task_type' THEN undo_row.snapshot ->> 'task_type'
            ELSE task.task_type
          END
        WHERE task.id = undo_row.entity_id;

        after_json := private.mcp_tasks_snapshot(undo_row.entity_id);

        INSERT INTO public.sistema_kanban_change_log(
          project_id,
          task_id,
          actor_id,
          actor_name,
          source,
          mcp_operation_id,
          before_state,
          after_state,
          changed_fields,
          reason
        )
        VALUES (
          task_row.project_id,
          undo_row.entity_id,
          p_actor_id,
          actor_name_value,
          'mcp',
          p_operation_id,
          before_json,
          after_json,
          ARRAY['void_restore'],
          'Operación MCP anulada'
        );
      ELSIF undo_row.entity_table = 'sistema_task_publication_targets' THEN
        UPDATE public.sistema_task_publication_targets AS target
        SET
          task_id = (undo_row.snapshot ->> 'task_id')::UUID,
          replication_mode = COALESCE(undo_row.snapshot ->> 'replication_mode', target.replication_mode),
          is_active_attempt = COALESCE((undo_row.snapshot ->> 'is_active_attempt')::BOOLEAN, target.is_active_attempt),
          planned_publish_at = (undo_row.snapshot ->> 'planned_publish_at')::TIMESTAMPTZ,
          social_post_id = CASE
            WHEN undo_row.snapshot ? 'social_post_id' THEN (undo_row.snapshot ->> 'social_post_id')::UUID
            ELSE target.social_post_id
          END,
          status = COALESCE(undo_row.snapshot ->> 'status', target.status),
          raw_provider_status = undo_row.snapshot ->> 'raw_provider_status',
          unverifiable_reason = undo_row.snapshot ->> 'unverifiable_reason',
          evidence_type = COALESCE(undo_row.snapshot ->> 'evidence_type', target.evidence_type),
          scheduled_for = (undo_row.snapshot ->> 'scheduled_for')::TIMESTAMPTZ,
          published_at = (undo_row.snapshot ->> 'published_at')::TIMESTAMPTZ,
          public_url = undo_row.snapshot ->> 'public_url',
          zernio_post_id = undo_row.snapshot ->> 'zernio_post_id',
          platform_post_id = undo_row.snapshot ->> 'platform_post_id',
          error_code = undo_row.snapshot ->> 'error_code',
          error_message = undo_row.snapshot ->> 'error_message',
          last_verified_at = (undo_row.snapshot ->> 'last_verified_at')::TIMESTAMPTZ,
          linked_by = (undo_row.snapshot ->> 'linked_by')::UUID,
          linked_at = (undo_row.snapshot ->> 'linked_at')::TIMESTAMPTZ,
          updated_at = now()
        WHERE target.id = undo_row.entity_id;
      ELSIF undo_row.entity_table = 'sistema_subtasks' THEN
        UPDATE public.sistema_subtasks AS subtask
        SET
          titulo = undo_row.snapshot ->> 'titulo',
          completed = (undo_row.snapshot ->> 'completed')::BOOLEAN,
          assignee_id = (undo_row.snapshot ->> 'assignee_id')::UUID
        WHERE subtask.id = undo_row.entity_id;
      END IF;
    ELSIF undo_row.entity_table = 'sistema_task_dependencies' THEN
      -- Si una de las dos tarjetas ya no existe, no hay nada que volver a unir.
      INSERT INTO public.sistema_task_dependencies(task_id, depends_on_id)
      SELECT waiting.id, blocking.id
      FROM public.sistema_tasks AS waiting
      CROSS JOIN public.sistema_tasks AS blocking
      WHERE waiting.id = (undo_row.snapshot ->> 'task_id')::UUID
        AND blocking.id = (undo_row.snapshot ->> 'depends_on_id')::UUID
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  -- Destinos que el vínculo creó sin dejarlos registrados.
  IF publication_id_value IS NOT NULL THEN
    UPDATE public.sistema_task_publication_targets AS target
    SET task_id = previous_task_id, updated_at = now()
    WHERE target.publication_id = publication_id_value
      AND target.task_id = linked_task_id
      AND linked_task_id IS DISTINCT FROM previous_task_id;
  END IF;

  RETURN private.mcp_ok(jsonb_build_object('undone', true));
END
$mcp_tasks_undo_operation$;

REVOKE ALL ON FUNCTION private.mcp_tasks_undo_operation(UUID, TIMESTAMPTZ, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
