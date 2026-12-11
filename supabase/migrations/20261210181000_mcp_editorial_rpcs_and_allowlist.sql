-- Editorial MCP expansion (Part 2): backwards-compatible task RPC extensions
-- (`planned_publish_at`, project timezone parsing, project ACLs, column locks,
-- changelog/GUC attribution), editorial calendar/undated/publication/event RPCs,
-- explicit provider link RPC, zero-write signed preview & optimistic batch apply,
-- and updated PostgREST RPC allowlist.

SET lock_timeout = '5s';
SET statement_timeout = '120s';

DO $preflight_part2$
BEGIN
  IF to_regclass('public.sistema_task_publication_targets') IS NULL
    OR to_regclass('public.sistema_editorial_events') IS NULL
    OR to_regclass('public.sistema_kanban_change_log') IS NULL
    OR to_regprocedure('private.mcp_hmac_sha256(text,text)') IS NULL
    OR to_regprocedure('private.editorial_effective_timezone(text)') IS NULL
    OR to_regprocedure('private.editorial_format_local(timestamptz,text)') IS NULL
    OR to_regprocedure('private.editorial_parse_instant(jsonb,text)') IS NULL
    OR to_regprocedure('private.editorial_account_belongs_to_project(uuid,uuid)') IS NULL
    OR to_regprocedure('private.mcp_task_state_hash(public.sistema_tasks)') IS NULL
    OR to_regprocedure('private.editorial_upsert_target_observation(uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,text,timestamptz,timestamptz,text,text,text,text,text,timestamptz,timestamptz,timestamptz,text,boolean)') IS NULL
  THEN
    RAISE EXCEPTION
      'Editorial MCP part 1 migration must be applied before part 2';
  END IF;
END
$preflight_part2$;

-- ---------------------------------------------------------------------------
-- 1. Extend existing task normalization, insert, summary, CRUD & search RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.mcp_tasks_normalize_task(
  p_task JSONB,
  p_project_id UUID,
  p_default_column_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_normalize_task$
DECLARE
  text_result JSONB;
  optional_result JSONB;
  reference_result JSONB;
  story_value JSONB;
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
        'story'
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
    deadline_value := private.mcp_tasks_deadline_value(p_task -> 'deadline');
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
  );
END
$mcp_tasks_normalize_task$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_insert_task(
  p_project_id UUID,
  p_normalized JSONB
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_insert_task$
DECLARE
  column_id_value UUID := (p_normalized ->> 'column_id')::UUID;
  next_position INTEGER;
  task_id_value UUID;
BEGIN
  PERFORM 1
  FROM public.sistema_columns AS board_column
  WHERE board_column.id = column_id_value
  FOR UPDATE;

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
    next_position
  )
  RETURNING id INTO task_id_value;

  RETURN task_id_value;
END
$mcp_tasks_insert_task$;

CREATE OR REPLACE FUNCTION private.mcp_tasks_summary(p_task_id UUID)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_summary$
  SELECT jsonb_build_object(
    'task_id', task.id,
    'title', task.titulo,
    'story', task.type_metadata -> 'story',
    'project_id', task.project_id,
    'column_id', task.column_id,
    'priority', task.priority,
    'deadline', task.deadline,
    'planned_publish_at', task.planned_publish_at,
    'assignee_id', task.assignee_id,
    'completed', COALESCE(task.completed, false)
  )
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
$mcp_tasks_summary$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_task(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_create_task$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  target_result JSONB;
  normalize_result JSONB;
  idempotency_uuid UUID;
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
        'story'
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

CREATE OR REPLACE FUNCTION public.mcp_tasks_create_tasks_batch(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_create_tasks_batch$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  target_result JSONB;
  normalize_result JSONB;
  idempotency_uuid UUID;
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

CREATE OR REPLACE FUNCTION public.mcp_tasks_update_task(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_update_task$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  reference_result JSONB;
  optional_result JSONB;
  text_result JSONB;
  idempotency_uuid UUID;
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
  set_column BOOLEAN := false;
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
  WHERE task.id = task_id_value
  FOR UPDATE;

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
      deadline_value := private.mcp_tasks_deadline_value(p_request -> 'deadline');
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
    set_column := column_id_value IS DISTINCT FROM task_row.column_id;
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
    OR set_hours OR set_column OR set_completed
  ) THEN
    RETURN private.mcp_error(
      'nothing_to_update',
      'The request does not change any field of the task.'
    );
  END IF;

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
          'column_id', CASE WHEN set_column THEN column_id_value END,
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

  IF set_column THEN
    PERFORM 1
    FROM public.sistema_columns AS board_column
    WHERE board_column.id = column_id_value
    FOR UPDATE;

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

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_tasks',
    task_id_value,
    private.mcp_tasks_summary(task_id_value)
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

CREATE OR REPLACE FUNCTION public.mcp_tasks_get_task(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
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
            'titulo', link.titulo,
            'url', link.url,
            'tipo', link.tipo,
            'created_at', link.created_at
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

CREATE OR REPLACE FUNCTION public.mcp_tasks_search_tasks(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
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
  deadline_from TIMESTAMPTZ;
  deadline_to TIMESTAMPTZ;
  query_filter TEXT;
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

  IF (p_request ? 'deadline_from')
    AND jsonb_typeof(p_request -> 'deadline_from') <> 'null'
  THEN
    deadline_from := private.mcp_tasks_deadline_value(p_request -> 'deadline_from');
    IF deadline_from IS NULL THEN
      RETURN private.mcp_error(
        'invalid_deadline_from',
        'deadline_from must be a date or an ISO instant.'
      );
    END IF;
  END IF;

  IF (p_request ? 'deadline_to')
    AND jsonb_typeof(p_request -> 'deadline_to') <> 'null'
  THEN
    deadline_to := private.mcp_tasks_deadline_value(p_request -> 'deadline_to');
    IF deadline_to IS NULL THEN
      RETURN private.mcp_error(
        'invalid_deadline_to',
        'deadline_to must be a date or an ISO instant.'
      );
    END IF;
  END IF;

  IF deadline_from IS NOT NULL
    AND deadline_to IS NOT NULL
    AND deadline_from > deadline_to
  THEN
    RETURN private.mcp_error(
      'invalid_deadline_range',
      'deadline_from must not be after deadline_to.'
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

  WITH visible AS (
    SELECT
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
    WHERE public.sistema_can_access_project(task.project_id, actor_id_value)
      AND (project_id_value IS NULL OR task.project_id = project_id_value)
      AND (column_id_value IS NULL OR task.column_id = column_id_value)
      AND (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
      AND (
        completed_filter IS NULL
        OR COALESCE(task.completed, false) = completed_filter
      )
      AND (priority_filter IS NULL OR task.priority = priority_filter)
      AND (deadline_from IS NULL OR task.deadline >= deadline_from)
      AND (deadline_to IS NULL OR task.deadline <= deadline_to)
      AND (
        query_filter IS NULL
        OR task.titulo ILIKE '%' || query_filter || '%'
        OR task.descripcion ILIKE '%' || query_filter || '%'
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
          'column_id', numbered.column_id,
          'title', numbered.titulo,
          'description', numbered.descripcion,
          'priority', numbered.priority,
          'deadline', numbered.deadline,
          'planned_publish_at', numbered.planned_publish_at,
          'labels', to_jsonb(numbered.labels),
          'assignee_id', numbered.assignee_id,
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

-- ---------------------------------------------------------------------------
-- 2. Private editorial builders, live view, suggestions & token helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.editorial_base64url_encode(p_text TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_base64url_encode$
  SELECT RTRIM(
    TRANSLATE(
      REPLACE(
        REPLACE(
          encode(convert_to(COALESCE(p_text, ''), 'UTF8'), 'base64'),
          E'\n',
          ''
        ),
        E'\r',
        ''
      ),
      '+/',
      '-_'
    ),
    '='
  );
$editorial_base64url_encode$;

CREATE OR REPLACE FUNCTION private.editorial_base64url_decode(p_value TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $editorial_base64url_decode$
DECLARE
  padding_length INTEGER;
  standard_base64 TEXT;
BEGIN
  IF p_value IS NULL
    OR char_length(p_value) NOT BETWEEN 1 AND 32768
    OR p_value !~ '^[A-Za-z0-9_-]+$'
    OR char_length(p_value) % 4 = 1
  THEN
    RETURN NULL;
  END IF;

  padding_length := (4 - (char_length(p_value) % 4)) % 4;
  standard_base64 := TRANSLATE(p_value, '-_', '+/') || repeat('=', padding_length);
  RETURN convert_from(decode(standard_base64, 'base64'), 'UTF8');
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END
$editorial_base64url_decode$;

CREATE OR REPLACE FUNCTION private.editorial_batch_sign_token(
  p_user_id UUID,
  p_client_id UUID,
  p_payload JSONB
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_batch_sign_token$
DECLARE
  secret_value TEXT;
  payload_b64 TEXT;
  sig_hex TEXT;
BEGIN
  SELECT config.value #>> '{}'
  INTO secret_value
  FROM private.mcp_config AS config
  WHERE config.key = 'batch_preview_hmac_secret';

  IF NULLIF(BTRIM(secret_value), '') IS NULL THEN
    RAISE EXCEPTION 'Missing batch_preview_hmac_secret'
      USING ERRCODE = '55000';
  END IF;

  payload_b64 := private.editorial_base64url_encode(p_payload::TEXT);
  sig_hex := private.mcp_hmac_sha256(
    secret_value,
    p_user_id::TEXT || '|' || p_client_id::TEXT || '|' || payload_b64
  );

  RETURN 'v1.' || payload_b64 || '.' || sig_hex;
END
$editorial_batch_sign_token$;

CREATE OR REPLACE FUNCTION private.editorial_batch_verify_token(
  p_token TEXT,
  p_user_id UUID,
  p_client_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_batch_verify_token$
DECLARE
  secret_value TEXT;
  payload_b64 TEXT;
  provided_sig TEXT;
  expected_sig TEXT;
  decoded_text TEXT;
  payload JSONB;
  exp_epoch BIGINT;
BEGIN
  IF p_token IS NULL OR p_token !~ '^v1\.[A-Za-z0-9_-]+\.[0-9a-f]{64}$' THEN
    RETURN private.mcp_error(
      'invalid_preview_token',
      'El preview_token no tiene un formato válido.'
    );
  END IF;

  SELECT config.value #>> '{}'
  INTO secret_value
  FROM private.mcp_config AS config
  WHERE config.key = 'batch_preview_hmac_secret';

  IF NULLIF(BTRIM(secret_value), '') IS NULL THEN
    RETURN private.mcp_error(
      'server_configuration_error',
      'Falta configurar el secreto de vista previa.'
    );
  END IF;

  payload_b64 := split_part(p_token, '.', 2);
  provided_sig := split_part(p_token, '.', 3);
  expected_sig := private.mcp_hmac_sha256(
    secret_value,
    p_user_id::TEXT || '|' || p_client_id::TEXT || '|' || payload_b64
  );

  IF provided_sig <> expected_sig THEN
    RETURN private.mcp_error(
      'invalid_preview_token',
      'El preview_token es inválido o fue modificado.'
    );
  END IF;

  decoded_text := private.editorial_base64url_decode(payload_b64);
  IF decoded_text IS NULL THEN
    RETURN private.mcp_error(
      'invalid_preview_token',
      'El preview_token no se pudo decodificar.'
    );
  END IF;

  BEGIN
    payload := decoded_text::JSONB;
  EXCEPTION
    WHEN OTHERS THEN
      RETURN private.mcp_error(
        'invalid_preview_token',
        'El payload del preview_token está corrupto.'
      );
  END;

  IF jsonb_typeof(payload) <> 'object'
    OR COALESCE(payload ->> 'v', '') <> '1'
    OR private.mcp_parse_uuid(payload ->> 'u') IS DISTINCT FROM p_user_id
    OR private.mcp_parse_uuid(payload ->> 'c') IS DISTINCT FROM p_client_id
  THEN
    RETURN private.mcp_error(
      'invalid_preview_token',
      'El preview_token pertenece a otro actor o sesión.'
    );
  END IF;

  exp_epoch := COALESCE((payload ->> 'exp')::BIGINT, 0);
  IF exp_epoch < EXTRACT(EPOCH FROM clock_timestamp())::BIGINT THEN
    RETURN private.mcp_error(
      'preview_token_expired',
      'La vista previa expiró; volvé a ejecutar tasks_preview_batch_update.'
    );
  END IF;

  RETURN private.mcp_ok(payload);
END
$editorial_batch_verify_token$;

CREATE OR REPLACE FUNCTION private.editorial_caller_has_social_access(
  p_context JSONB
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_caller_has_social_access$
  SELECT
    private.social_is_global_admin(private.mcp_parse_uuid(p_context ->> 'user_id'))
    AND EXISTS (
      SELECT 1
      FROM private.mcp_access_grant_capabilities AS gc
      JOIN private.mcp_client_capabilities AS cc
        ON cc.capability = gc.capability
      WHERE gc.grant_id = private.mcp_parse_uuid(p_context ->> 'grant_id')
        AND cc.client_id = private.mcp_parse_uuid(p_context ->> 'client_id')
        AND gc.capability IN ('social.analytics.read', 'social.publish.write')
    );
$editorial_caller_has_social_access$;

CREATE OR REPLACE FUNCTION private.editorial_is_card_editorial(
  p_task public.sistema_tasks
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_is_card_editorial$
  SELECT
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
        AND col.nombre ~* '(publicar|grilla|contenido|redes|social|pauta|edici|dise|aprob|program|notific|reel|carrusel|historia|story|copy|feed|post)'
    );
$editorial_is_card_editorial$;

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
  effective_status TEXT := p_target.status;
  effective_reason TEXT := p_target.unverifiable_reason;
  is_stale BOOLEAN := false;
  account_inactive BOOLEAN := false;
  account_label TEXT;
BEGIN
  IF p_account.id IS NOT NULL THEN
    account_inactive := COALESCE(p_account.provider_removed_at IS NOT NULL, false)
      OR NOT COALESCE(p_account.is_active, true)
      OR COALESCE(p_account.needs_reconnection, false);
    account_label := COALESCE(
      NULLIF(p_account.display_name, ''),
      NULLIF('@' || NULLIF(p_account.username, ''), '@'),
      p_account.zernio_account_id
    );
  ELSE
    account_label := p_target.provider_account_id;
  END IF;

  IF effective_status = 'scheduled' THEN
    IF p_target.scheduled_for IS NOT NULL
      AND p_target.scheduled_for < now() - interval '15 minutes'
      AND (
        p_target.last_verified_at IS NULL
        OR p_target.last_verified_at < p_target.scheduled_for + interval '5 minutes'
      )
    THEN
      effective_status := 'unverifiable';
      effective_reason := 'stale_sync_past_scheduled_time';
      is_stale := true;
    ELSIF account_inactive THEN
      effective_status := 'unverifiable';
      effective_reason := 'account_without_active_coverage';
    END IF;
  ELSIF effective_status IN ('unscheduled', 'unverifiable') AND account_inactive THEN
    effective_status := 'unverifiable';
    effective_reason := COALESCE(effective_reason, 'account_without_active_coverage');
  END IF;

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

CREATE OR REPLACE FUNCTION private.editorial_link_suggestions(
  p_task_id UUID,
  p_include_social BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_link_suggestions$
DECLARE
  task_row public.sistema_tasks%ROWTYPE;
  project_row public.sistema_projects%ROWTYPE;
  ref_time TIMESTAMPTZ;
  norm_copy TEXT;
  copy_prefix TEXT;
  suggestions JSONB;
BEGIN
  IF NOT COALESCE(p_include_social, false) THEN
    RETURN '[]'::JSONB;
  END IF;

  SELECT task.* INTO task_row
  FROM public.sistema_tasks AS task
  WHERE task.id = p_task_id;
  IF NOT FOUND THEN
    RETURN '[]'::JSONB;
  END IF;

  SELECT project.* INTO project_row
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;

  SELECT COALESCE(
    (
      SELECT MIN(COALESCE(target.scheduled_for, target.planned_publish_at))
      FROM public.sistema_task_publication_targets AS target
      WHERE target.task_id = task_row.id AND target.is_active_attempt
    ),
    task_row.planned_publish_at,
    (
      SELECT MIN(ev.fecha_inicio)
      FROM public.sistema_calendar_events AS ev
      WHERE ev.task_id = task_row.id AND ev.tipo = 'publicacion'
    )
  )
  INTO ref_time;

  norm_copy := lower(regexp_replace(COALESCE(task_row.social_copy, ''), '[^[:alnum:][:space:]]+', '', 'g'));
  norm_copy := BTRIM(regexp_replace(norm_copy, '\s+', ' ', 'g'));
  IF char_length(norm_copy) >= 20 THEN
    copy_prefix := left(norm_copy, 24);
  ELSE
    copy_prefix := NULL;
  END IF;

  IF ref_time IS NULL AND copy_prefix IS NULL THEN
    RETURN '[]'::JSONB;
  END IF;

  WITH candidates AS (
    SELECT
      post.id AS social_post_id,
      post.account_id,
      account.platform,
      account.username,
      account.display_name,
      post.platform_post_id,
      post.zernio_post_id,
      post.published_at,
      post.permalink,
      left(post.caption_excerpt, 140) AS caption_excerpt,
      (
        ref_time IS NOT NULL
        AND post.published_at IS NOT NULL
        AND post.published_at BETWEEN (ref_time - interval '24 hours') AND (ref_time + interval '24 hours')
      ) AS time_match,
      (
        copy_prefix IS NOT NULL
        AND char_length(BTRIM(regexp_replace(COALESCE(post.caption_excerpt, ''), '[^[:alnum:][:space:]]+', '', 'g'))) >= 20
        AND (
          position(copy_prefix IN BTRIM(regexp_replace(lower(regexp_replace(post.caption_excerpt, '[^[:alnum:][:space:]]+', '', 'g')), '\s+', ' ', 'g'))) > 0
          OR position(left(BTRIM(regexp_replace(lower(regexp_replace(post.caption_excerpt, '[^[:alnum:][:space:]]+', '', 'g')), '\s+', ' ', 'g')), 24) IN norm_copy) > 0
        )
      ) AS copy_match
    FROM public.sistema_social_posts AS post
    JOIN public.sistema_zernio_accounts AS account
      ON account.id = post.account_id
    WHERE post.task_id IS NULL
      AND private.editorial_account_belongs_to_project(task_row.project_id, post.account_id)
      AND (
        project_row.client_id IS NULL
        OR post.client_id = project_row.client_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS existing
        WHERE existing.task_id = task_row.id
          AND existing.social_post_id = post.id
      )
  ),
  matched AS (
    SELECT
      *,
      CASE
        WHEN time_match AND copy_match THEN 'time_and_copy_match'
        WHEN copy_match THEN 'copy_match'
        ELSE 'time_window_match'
      END AS match_reason,
      CASE
        WHEN time_match AND copy_match THEN 'high'
        ELSE 'medium'
      END AS confidence
    FROM candidates
    WHERE time_match OR copy_match
    ORDER BY (CASE WHEN time_match AND copy_match THEN 0 ELSE 1 END), published_at DESC NULLS LAST
    LIMIT 5
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'suggested', true,
        'is_confirmed', false,
        'evidence_type', 'suggestion_only',
        'social_post_id', m.social_post_id,
        'account_id', m.account_id,
        'platform', lower(m.platform),
        'account_label', COALESCE(NULLIF(m.display_name, ''), NULLIF('@' || NULLIF(m.username, ''), '@'), lower(m.platform)),
        'platform_post_id', m.platform_post_id,
        'zernio_post_id', m.zernio_post_id,
        'published_at', m.published_at,
        'public_url', m.permalink,
        'caption_excerpt', m.caption_excerpt,
        'match_reason', m.match_reason,
        'confidence', m.confidence
      )
    ),
    '[]'::JSONB
  )
  INTO suggestions
  FROM matched AS m;

  RETURN COALESCE(suggestions, '[]'::JSONB);
END
$editorial_link_suggestions$;

CREATE OR REPLACE FUNCTION private.editorial_build_card_item(
  p_task_id UUID,
  p_include_social BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $editorial_build_card_item$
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
  approval_status_value TEXT := 'desconocido';
  files_status_value TEXT := 'desconocido';
  effective_copy TEXT;
  copy_source TEXT := 'none';
  format_value TEXT := 'desconocido';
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
  project_tz := private.editorial_effective_timezone(project_row.timezone);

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
    'desconocido'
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

  suggestions_json := private.editorial_link_suggestions(task_row.id, p_include_social);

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
      'name', COALESCE(col_row.nombre, 'desconocido')
    ),
    'completed', COALESCE(task_row.completed, false),
    'completed_at', task_row.completed_at,
    'format', format_value,
    'assignee', jsonb_build_object(
      'id', task_row.assignee_id,
      'name', COALESCE(NULLIF(BTRIM(assignee_row.nombre), ''), 'desconocido'),
      'state', CASE
        WHEN task_row.assignee_id IS NULL THEN 'desconocido'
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
      'value', CASE WHEN effective_copy IS NOT NULL THEN effective_copy ELSE 'desconocido' END,
      'state', CASE WHEN effective_copy IS NOT NULL THEN 'known' ELSE 'desconocido' END,
      'source', copy_source
    ),
    'approval', jsonb_build_object(
      'status', approval_status_value,
      'state', CASE WHEN asset_total > 0 THEN 'known' ELSE 'desconocido' END,
      'source', CASE WHEN asset_total > 0 THEN 'sistema_assets' ELSE 'desconocido' END,
      'last_client_notified_at', latest_notified_at
    ),
    'final_files', jsonb_build_object(
      'status', files_status_value,
      'state', CASE WHEN files_status_value = 'desconocido' THEN 'desconocido' ELSE 'known' END,
      'asset_count', asset_total,
      'approved_count', asset_approved,
      'latest_version_count', latest_version_count
    ),
    'overall_publication_status', overall_status,
    'targets', combined_targets,
    'link_suggestions', suggestions_json,
    'needs_intervention', cardinality(intervention_reasons) > 0,
    'intervention_reasons', to_jsonb(intervention_reasons)
  );
END
$editorial_build_card_item$;

-- ---------------------------------------------------------------------------
-- 3. Public MCP RPCs: Calendar, Undated, Publications, Events, Link, Batch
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

  fetched_count := 0;
  FOR row_rec IN
    WITH base AS (
      SELECT
        task.id AS task_id,
        private.editorial_effective_timezone(project.timezone) AS project_tz,
        task.planned_publish_at,
        task.deadline,
        (
          SELECT MIN(ev.fecha_inicio)
          FROM public.sistema_calendar_events AS ev
          WHERE ev.task_id = task.id AND ev.tipo = 'publicacion'
        ) AS cal_pub_at,
        (
          SELECT MIN(target.scheduled_for)
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.status = 'scheduled'
        ) AS sched_at,
        (
          SELECT MAX(target.published_at)
          FROM public.sistema_task_publication_targets AS target
          WHERE target.task_id = task.id
            AND target.is_active_attempt
            AND target.status = 'published'
        ) AS pub_at
      FROM public.sistema_tasks AS task
      JOIN public.sistema_projects AS project
        ON project.id = task.project_id
      WHERE public.sistema_can_access_project(task.project_id, actor_id_value)
        AND (project_id_value IS NULL OR task.project_id = project_id_value)
        AND (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
        AND (include_completed OR NOT COALESCE(task.completed, false))
        AND private.editorial_is_card_editorial(task)
    ),
    bounded AS (
      SELECT
        b.*,
        CASE date_scope
          WHEN 'planned_publish' THEN b.planned_publish_at
          WHEN 'confirmed_scheduled' THEN b.sched_at
          WHEN 'actual_published' THEN b.pub_at
          WHEN 'internal_due' THEN b.deadline
          WHEN 'any' THEN COALESCE(b.pub_at, b.sched_at, b.planned_publish_at, b.cal_pub_at, b.deadline)
          ELSE COALESCE(b.pub_at, b.sched_at, b.planned_publish_at, b.cal_pub_at)
        END AS effective_sort_at,
        CASE
          WHEN date_from_is_date THEN (date_from_raw::DATE::TIMESTAMP) AT TIME ZONE b.project_tz
          ELSE date_from_ts
        END AS win_from,
        CASE
          WHEN date_to_is_date THEN ((date_to_raw::DATE + 1)::TIMESTAMP) AT TIME ZONE b.project_tz
          ELSE date_to_ts
        END AS win_to
      FROM base AS b
    ),
    filtered AS (
      SELECT *
      FROM bounded
      WHERE effective_sort_at IS NOT NULL
        AND (
          win_from IS NULL
          OR (
            CASE date_scope
              WHEN 'planned_publish' THEN planned_publish_at >= win_from
              WHEN 'confirmed_scheduled' THEN sched_at >= win_from
              WHEN 'actual_published' THEN pub_at >= win_from
              WHEN 'internal_due' THEN deadline >= win_from
              WHEN 'any' THEN (
                (planned_publish_at IS NOT NULL AND planned_publish_at >= win_from)
                OR (sched_at IS NOT NULL AND sched_at >= win_from)
                OR (pub_at IS NOT NULL AND pub_at >= win_from)
                OR (cal_pub_at IS NOT NULL AND cal_pub_at >= win_from)
                OR (deadline IS NOT NULL AND deadline >= win_from)
              )
              ELSE (
                (planned_publish_at IS NOT NULL AND planned_publish_at >= win_from)
                OR (sched_at IS NOT NULL AND sched_at >= win_from)
                OR (pub_at IS NOT NULL AND pub_at >= win_from)
                OR (cal_pub_at IS NOT NULL AND cal_pub_at >= win_from)
              )
            END
          )
        )
        AND (
          win_to IS NULL
          OR (
            CASE WHEN date_to_is_date THEN
              CASE date_scope
                WHEN 'planned_publish' THEN planned_publish_at < win_to
                WHEN 'confirmed_scheduled' THEN sched_at < win_to
                WHEN 'actual_published' THEN pub_at < win_to
                WHEN 'internal_due' THEN deadline < win_to
                WHEN 'any' THEN (
                  (planned_publish_at IS NOT NULL AND planned_publish_at < win_to)
                  OR (sched_at IS NOT NULL AND sched_at < win_to)
                  OR (pub_at IS NOT NULL AND pub_at < win_to)
                  OR (cal_pub_at IS NOT NULL AND cal_pub_at < win_to)
                  OR (deadline IS NOT NULL AND deadline < win_to)
                )
                ELSE (
                  (planned_publish_at IS NOT NULL AND planned_publish_at < win_to)
                  OR (sched_at IS NOT NULL AND sched_at < win_to)
                  OR (pub_at IS NOT NULL AND pub_at < win_to)
                  OR (cal_pub_at IS NOT NULL AND cal_pub_at < win_to)
                )
              END
            ELSE
              CASE date_scope
                WHEN 'planned_publish' THEN planned_publish_at <= win_to
                WHEN 'confirmed_scheduled' THEN sched_at <= win_to
                WHEN 'actual_published' THEN pub_at <= win_to
                WHEN 'internal_due' THEN deadline <= win_to
                WHEN 'any' THEN (
                  (planned_publish_at IS NOT NULL AND planned_publish_at <= win_to)
                  OR (sched_at IS NOT NULL AND sched_at <= win_to)
                  OR (pub_at IS NOT NULL AND pub_at <= win_to)
                  OR (cal_pub_at IS NOT NULL AND cal_pub_at <= win_to)
                  OR (deadline IS NOT NULL AND deadline <= win_to)
                )
                ELSE (
                  (planned_publish_at IS NOT NULL AND planned_publish_at <= win_to)
                  OR (sched_at IS NOT NULL AND sched_at <= win_to)
                  OR (pub_at IS NOT NULL AND pub_at <= win_to)
                  OR (cal_pub_at IS NOT NULL AND cal_pub_at <= win_to)
                )
              END
            END
          )
        )
        AND (
          cursor_id IS NULL
          OR effective_sort_at > cursor_sort
          OR (effective_sort_at = cursor_sort AND task_id > cursor_id)
        )
      ORDER BY effective_sort_at ASC, task_id ASC
    )
    SELECT filtered.task_id, filtered.effective_sort_at
    FROM filtered
  LOOP
    card_item := private.editorial_build_card_item(row_rec.task_id, include_social);
    CONTINUE WHEN card_item IS NULL;

    IF platform_filter IS NOT NULL THEN
      CONTINUE WHEN NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(card_item -> 'targets') AS tgt
        WHERE lower(COALESCE(tgt ->> 'platform', '')) = platform_filter
      );
    END IF;

    IF status_filter IS NOT NULL THEN
      IF status_filter = 'needs_intervention' THEN
        CONTINUE WHEN NOT COALESCE((card_item ->> 'needs_intervention')::BOOLEAN, false);
      ELSE
        CONTINUE WHEN (card_item ->> 'overall_publication_status') <> status_filter
          AND NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(card_item -> 'targets') AS tgt
            WHERE lower(COALESCE(tgt ->> 'status', '')) = status_filter
          );
      END IF;
    END IF;

    fetched_count := fetched_count + 1;
    IF fetched_count <= page_size THEN
      result_items := result_items || jsonb_build_array(card_item);
      next_cursor_value := jsonb_build_object(
        'sort_at', row_rec.effective_sort_at,
        'id', row_rec.task_id
      );
    ELSE
      next_cursor_text := private.mcp_encode_cursor(next_cursor_value);
      EXIT;
    END IF;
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
  WHEN invalid_text_representation OR invalid_datetime_format THEN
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
  page_size INTEGER := 50;
  fetched_count INTEGER := 0;
  result_items JSONB := '[]'::JSONB;
  has_more BOOLEAN := false;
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
        'page_size'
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

  FOR row_rec IN
    SELECT task.id AS task_id
    FROM public.sistema_tasks AS task
    WHERE public.sistema_can_access_project(task.project_id, actor_id_value)
      AND (project_id_value IS NULL OR task.project_id = project_id_value)
      AND (assignee_id_value IS NULL OR task.assignee_id = assignee_id_value)
      AND (include_completed OR NOT COALESCE(task.completed, false))
      AND (include_with_internal_deadline OR task.deadline IS NULL)
      AND private.editorial_is_card_editorial(task)
      AND task.planned_publish_at IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.sistema_task_publication_targets AS target
        WHERE target.task_id = task.id
          AND target.is_active_attempt
          AND (
            target.planned_publish_at IS NOT NULL
            OR target.scheduled_for IS NOT NULL
            OR target.published_at IS NOT NULL
          )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.sistema_calendar_events AS ev
        WHERE ev.task_id = task.id
          AND ev.tipo = 'publicacion'
      )
    ORDER BY task.created_at DESC, task.id DESC
  LOOP
    card_item := private.editorial_build_card_item(row_rec.task_id, include_social);
    CONTINUE WHEN card_item IS NULL;

    IF platform_filter IS NOT NULL THEN
      CONTINUE WHEN NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(card_item -> 'targets') AS tgt
        WHERE lower(COALESCE(tgt ->> 'platform', '')) = platform_filter
      );
    END IF;

    fetched_count := fetched_count + 1;
    IF fetched_count <= page_size THEN
      result_items := result_items || jsonb_build_array(card_item);
    ELSE
      has_more := true;
      EXIT;
    END IF;
  END LOOP;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', result_items,
      'count', jsonb_array_length(result_items),
      'page_size', page_size,
      'has_more', has_more,
      'social_details_included', include_social
    )
  );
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

  card_item := private.editorial_build_card_item(task_id_value, include_social);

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
        'limit'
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
    date_from_ts := private.editorial_parse_instant(p_request -> 'date_from', 'America/Argentina/Cordoba');
    IF date_from_ts IS NULL THEN
      RETURN private.mcp_error('invalid_date_from', 'date_from inválido.');
    END IF;
  END IF;
  IF p_request ? 'date_to' AND jsonb_typeof(p_request -> 'date_to') <> 'null' THEN
    date_to_ts := private.editorial_parse_instant(p_request -> 'date_to', 'America/Argentina/Cordoba');
    IF date_to_ts IS NULL THEN
      RETURN private.mcp_error('invalid_date_to', 'date_to inválido.');
    END IF;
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

  WITH persisted AS (
    SELECT
      ev.id::TEXT AS event_id,
      ev.event_type,
      ev.severity,
      ev.project_id,
      project.nombre AS project_name,
      private.editorial_effective_timezone(project.timezone) AS project_timezone,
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
    JOIN public.sistema_tasks AS task ON task.id = ev.task_id
    WHERE public.sistema_can_access_project(ev.project_id, actor_id_value)
      AND (project_id_value IS NULL OR ev.project_id = project_id_value)
      AND (task_id_value IS NULL OR ev.task_id = task_id_value)
      AND (event_types IS NULL OR cardinality(event_types) = 0 OR ev.event_type = ANY(event_types))
      AND (date_from_ts IS NULL OR ev.occurred_at >= date_from_ts)
      AND (date_to_ts IS NULL OR ev.occurred_at <= date_to_ts)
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
      now() AS occurred_at,
      true AS is_live_computed
    FROM private.editorial_upcoming_requirement_issues(
      actor_id_value,
      project_id_value,
      task_id_value,
      NULL,
      NULL,
      lookahead_hours
    ) AS issue
    WHERE include_live_upcoming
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
  limited AS (
    SELECT *
    FROM combined
    ORDER BY occurred_at DESC, event_id DESC
    LIMIT limit_value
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
  )
  INTO items_json
  FROM limited AS l;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'items', items_json,
      'count', jsonb_array_length(items_json),
      'lookahead_hours', lookahead_hours,
      'social_details_included', include_social
    )
  );
END
$mcp_editorial_list_events$;

CREATE OR REPLACE FUNCTION public.mcp_editorial_link_publication(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_editorial_link_publication$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  idempotency_uuid UUID;
  reference_result JSONB;
  task_id_value UUID;
  task_row public.sistema_tasks%ROWTYPE;
  project_row public.sistema_projects%ROWTYPE;
  project_tz TEXT;
  mode_value TEXT := 'link_provider_record';
  publication_id_value UUID;
  social_post_id_value UUID;
  account_id_value UUID;
  replication_mode_value TEXT := 'zernio';
  planned_publish_value TIMESTAMPTZ;
  pub_row public.sistema_zernio_publications%ROWTYPE;
  post_row public.sistema_social_posts%ROWTYPE;
  account_row public.sistema_zernio_accounts%ROWTYPE;
  existing_target public.sistema_task_publication_targets%ROWTYPE;
  target_id_value UUID;
  affected_target_ids UUID[] := '{}';
  pre_existing_target_found BOOLEAN := false;
  undo_ordinal INTEGER := 0;
  normalized_payload JSONB;
  open_result JSONB;
  operation_id_value UUID;
  sync_res JSONB;
BEGIN
  authorization_result := private.mcp_authorize(
    'tasks.write',
    'mcp_editorial_link_publication',
    'write'
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  context_data := authorization_result -> 'data';
  actor_id_value := (context_data ->> 'user_id')::UUID;

  IF NOT private.editorial_caller_has_social_access(context_data) THEN
    RETURN private.mcp_error(
      'forbidden',
      'Vincular publicaciones o destinos requiere permisos de administrador social.'
    );
  END IF;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[
        'idempotency_key',
        'task_id',
        'task_query',
        'project_id',
        'project_query',
        'mode',
        'publication_id',
        'social_post_id',
        'account_id',
        'replication_mode',
        'planned_publish_at'
      ]
    )
    OR NOT (
      p_request ? 'idempotency_key'
      AND (p_request ? 'task_id' OR p_request ? 'task_query')
    )
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'idempotency_key, tarjeta y registro del proveedor o cuenta son obligatorios.'
    );
  END IF;

  idempotency_uuid := private.mcp_parse_uuid(p_request ->> 'idempotency_key');
  IF idempotency_uuid IS NULL THEN
    RETURN private.mcp_error('invalid_idempotency_key', 'idempotency_key debe ser un UUID.');
  END IF;

  IF p_request ? 'mode' AND jsonb_typeof(p_request -> 'mode') <> 'null' THEN
    mode_value := lower(BTRIM(p_request ->> 'mode'));
  ELSIF p_request ? 'account_id' AND NOT (p_request ? 'publication_id' OR p_request ? 'social_post_id') THEN
    mode_value := 'declare_expected_target';
  END IF;
  IF mode_value NOT IN ('link_provider_record', 'declare_expected_target') THEN
    RETURN private.mcp_error('invalid_mode', 'mode debe ser link_provider_record o declare_expected_target.');
  END IF;

  IF p_request ? 'replication_mode' AND jsonb_typeof(p_request -> 'replication_mode') <> 'null' THEN
    replication_mode_value := lower(BTRIM(p_request ->> 'replication_mode'));
    IF replication_mode_value NOT IN ('zernio', 'external_manual', 'meta_native_crosspost') THEN
      RETURN private.mcp_error('invalid_replication_mode', 'replication_mode inválido.');
    END IF;
  END IF;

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
  WHERE task.id = task_id_value
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN private.mcp_error('task_not_found', 'La tarjeta ya no existe.');
  END IF;

  IF NOT public.sistema_can_write_project(task_row.project_id, actor_id_value) THEN
    RETURN private.mcp_error('forbidden', 'No tenés permisos de escritura en este proyecto.');
  END IF;

  SELECT project.* INTO project_row
  FROM public.sistema_projects AS project
  WHERE project.id = task_row.project_id;
  project_tz := private.editorial_effective_timezone(project_row.timezone);

  IF p_request ? 'planned_publish_at' AND jsonb_typeof(p_request -> 'planned_publish_at') <> 'null' THEN
    planned_publish_value := private.editorial_parse_instant(
      p_request -> 'planned_publish_at',
      project_tz
    );
    IF planned_publish_value IS NULL THEN
      RETURN private.mcp_error('invalid_planned_publish_at', 'planned_publish_at inválido.');
    END IF;
  END IF;

  publication_id_value := private.mcp_parse_uuid(p_request ->> 'publication_id');
  social_post_id_value := private.mcp_parse_uuid(p_request ->> 'social_post_id');
  account_id_value := private.mcp_parse_uuid(p_request ->> 'account_id');

  IF mode_value = 'link_provider_record' THEN
    IF (publication_id_value IS NULL) = (social_post_id_value IS NULL) THEN
      RETURN private.mcp_error(
        'invalid_request',
        'En link_provider_record debés indicar exactamente publication_id o social_post_id.'
      );
    END IF;

    IF publication_id_value IS NOT NULL THEN
      SELECT pub.* INTO pub_row
      FROM public.sistema_zernio_publications AS pub
      WHERE pub.id = publication_id_value
      FOR UPDATE;
      IF NOT FOUND THEN
        RETURN private.mcp_error('publication_not_found', 'La publicación de Zernio no existe.');
      END IF;
      IF pub_row.project_id <> task_row.project_id THEN
        RETURN private.mcp_error(
          'cross_project_link_forbidden',
          'La publicación pertenece a otro proyecto y no puede vincularse a esta tarjeta.'
        );
      END IF;
    ELSE
      SELECT post.* INTO post_row
      FROM public.sistema_social_posts AS post
      WHERE post.id = social_post_id_value
      FOR UPDATE;
      IF NOT FOUND THEN
        RETURN private.mcp_error('social_post_not_found', 'El post social no existe.');
      END IF;
      SELECT account.* INTO account_row
      FROM public.sistema_zernio_accounts AS account
      WHERE account.id = post_row.account_id;
      IF NOT private.editorial_account_belongs_to_project(task_row.project_id, post_row.account_id)
        OR (project_row.client_id IS NOT NULL AND post_row.client_id <> project_row.client_id)
      THEN
        RETURN private.mcp_error(
          'cross_project_link_forbidden',
          'La cuenta o el cliente del post no corresponden al proyecto de esta tarjeta.'
        );
      END IF;
    END IF;
  ELSE
    IF account_id_value IS NULL THEN
      RETURN private.mcp_error('invalid_request', 'En declare_expected_target se requiere account_id.');
    END IF;
    SELECT account.* INTO account_row
    FROM public.sistema_zernio_accounts AS account
    WHERE account.id = account_id_value;
    IF NOT FOUND
      OR NOT private.editorial_account_belongs_to_project(task_row.project_id, account_id_value)
    THEN
      RETURN private.mcp_error(
        'cross_project_link_forbidden',
        'La cuenta indicada no pertenece activamente al proyecto de la tarjeta.'
      );
    END IF;
  END IF;

  normalized_payload := jsonb_strip_nulls(
    jsonb_build_object(
      'task_id', task_id_value,
      'project_id', task_row.project_id,
      'mode', mode_value,
      'publication_id', publication_id_value,
      'social_post_id', social_post_id_value,
      'account_id', account_id_value,
      'replication_mode', replication_mode_value,
      'planned_publish_at', planned_publish_value
    )
  );

  open_result := private.mcp_direct_operation_open(
    context_data,
    'tasks.link_publication',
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

  IF mode_value = 'link_provider_record' AND publication_id_value IS NOT NULL THEN
    -- Capture pre-existing target snapshots before linking.
    FOR existing_target IN
      SELECT t.*
      FROM public.sistema_task_publication_targets AS t
      WHERE t.publication_id = publication_id_value
    LOOP
      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        undo_ordinal,
        'restore_row',
        'sistema_task_publication_targets',
        existing_target.id,
        private.editorial_target_snapshot(existing_target.id)
      );
      undo_ordinal := undo_ordinal + 1;
    END LOOP;

    UPDATE public.sistema_zernio_publications
    SET task_id = task_id_value, updated_at = now()
    WHERE id = publication_id_value;

    UPDATE public.sistema_task_publication_targets
    SET
      task_id = task_id_value,
      linked_by = actor_id_value,
      linked_at = now(),
      updated_at = now()
    WHERE publication_id = publication_id_value;

    sync_res := private.editorial_sync_targets_from_publication(
      publication_id_value,
      'explicit_link',
      true,
      NULL,
      pub_row.provider_event_at
    );

    SELECT target.id
    INTO target_id_value
    FROM public.sistema_task_publication_targets AS target
    WHERE target.publication_id = publication_id_value
    ORDER BY target.updated_at DESC
    LIMIT 1;
  ELSIF mode_value = 'link_provider_record' AND social_post_id_value IS NOT NULL THEN
    SELECT target.* INTO existing_target
    FROM public.sistema_task_publication_targets AS target
    WHERE target.task_id = task_id_value
      AND target.publication_id IS NULL
      AND target.is_active_attempt
      AND target.platform = lower(account_row.platform)
      AND COALESCE(target.provider_account_id, '') = COALESCE(account_row.zernio_account_id, '')
    FOR UPDATE;

    pre_existing_target_found := FOUND;
    IF pre_existing_target_found THEN
      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        0,
        'restore_row',
        'sistema_task_publication_targets',
        existing_target.id,
        private.editorial_target_snapshot(existing_target.id)
      );
      undo_ordinal := 1;
    END IF;

    sync_res := private.editorial_upsert_target_observation(
      task_row.project_id,
      task_id_value,
      NULL,
      post_row.id,
      post_row.account_id,
      account_row.zernio_account_id,
      lower(COALESCE(NULLIF(post_row.platform, ''), account_row.platform)),
      CASE
        WHEN post_row.published_at IS NOT NULL AND NULLIF(BTRIM(post_row.platform_post_id), '') IS NOT NULL
          THEN 'published'
        ELSE 'unverifiable'
      END,
      COALESCE(post_row.provider_sync_status, 'explicit_link_social_post'),
      CASE WHEN post_row.published_at IS NULL THEN 'missing_published_timestamp' ELSE NULL END,
      'explicit_link',
      NULL,
      post_row.published_at,
      post_row.permalink,
      post_row.zernio_post_id,
      post_row.platform_post_id,
      NULL,
      NULL,
      COALESCE(post_row.metrics_observed_at, post_row.published_at),
      now(),
      CASE WHEN post_row.is_deleted THEN COALESCE(post_row.deleted_detected_at, now()) ELSE NULL END,
      'provider_analytics',
      true
    );
    target_id_value := private.mcp_parse_uuid(sync_res ->> 'target_id');

    IF target_id_value IS NOT NULL THEN
      UPDATE public.sistema_task_publication_targets
      SET linked_by = actor_id_value, linked_at = now(), updated_at = now()
      WHERE id = target_id_value;

      IF NOT pre_existing_target_found
        OR NOT EXISTS (
          SELECT 1 FROM private.mcp_operation_undo AS u
          WHERE u.operation_id = operation_id_value AND u.entity_id = target_id_value
        )
      THEN
        PERFORM private.mcp_tasks_record_undo(
          operation_id_value,
          undo_ordinal,
          'delete_row',
          'sistema_task_publication_targets',
          target_id_value
        );
      END IF;
    END IF;
  ELSE
    -- declare_expected_target (starts strictly as unscheduled or unverifiable if account has no coverage).
    SELECT target.* INTO existing_target
    FROM public.sistema_task_publication_targets AS target
    WHERE target.task_id = task_id_value
      AND target.publication_id IS NULL
      AND target.is_active_attempt
      AND target.platform = lower(account_row.platform)
      AND COALESCE(target.provider_account_id, '') = COALESCE(account_row.zernio_account_id, '')
    FOR UPDATE;

    IF FOUND THEN
      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        0,
        'restore_row',
        'sistema_task_publication_targets',
        existing_target.id,
        private.editorial_target_snapshot(existing_target.id)
      );
      UPDATE public.sistema_task_publication_targets
      SET
        replication_mode = replication_mode_value,
        planned_publish_at = COALESCE(planned_publish_value, planned_publish_at),
        status = CASE
          WHEN status IN ('published', 'scheduled', 'failed') THEN status
          WHEN account_row.provider_removed_at IS NOT NULL OR NOT COALESCE(account_row.is_active, true) OR COALESCE(account_row.needs_reconnection, false)
            THEN 'unverifiable'
          ELSE 'unscheduled'
        END,
        unverifiable_reason = CASE
          WHEN status IN ('published', 'scheduled', 'failed') THEN unverifiable_reason
          WHEN account_row.provider_removed_at IS NOT NULL OR NOT COALESCE(account_row.is_active, true) OR COALESCE(account_row.needs_reconnection, false)
            THEN 'account_without_active_coverage'
          ELSE NULL
        END,
        linked_by = actor_id_value,
        linked_at = now(),
        updated_at = now()
      WHERE id = existing_target.id;
      target_id_value := existing_target.id;
    ELSE
      INSERT INTO public.sistema_task_publication_targets(
        project_id,
        client_id,
        task_id,
        account_id,
        provider_account_id,
        platform,
        replication_mode,
        status,
        unverifiable_reason,
        evidence_type,
        planned_publish_at,
        linked_by,
        linked_at
      )
      VALUES (
        task_row.project_id,
        account_row.client_id,
        task_id_value,
        account_row.id,
        account_row.zernio_account_id,
        lower(account_row.platform),
        replication_mode_value,
        CASE
          WHEN account_row.provider_removed_at IS NOT NULL OR NOT COALESCE(account_row.is_active, true) OR COALESCE(account_row.needs_reconnection, false)
            THEN 'unverifiable'
          ELSE 'unscheduled'
        END,
        CASE
          WHEN account_row.provider_removed_at IS NOT NULL OR NOT COALESCE(account_row.is_active, true) OR COALESCE(account_row.needs_reconnection, false)
            THEN 'account_without_active_coverage'
          ELSE NULL
        END,
        'none',
        planned_publish_value,
        actor_id_value,
        now()
      )
      RETURNING id INTO target_id_value;

      PERFORM private.mcp_tasks_record_undo(
        operation_id_value,
        0,
        'delete_row',
        'sistema_task_publication_targets',
        target_id_value
      );
    END IF;
  END IF;

  PERFORM private.mcp_direct_operation_commit(
    operation_id_value,
    'sistema_task_publication_targets',
    COALESCE(target_id_value, task_id_value),
    jsonb_build_object(
      'task_id', task_id_value,
      'target_id', target_id_value,
      'mode', mode_value
    )
  );

  PERFORM private.mcp_audit_event(
    'tasks.publication.linked',
    'mcp_editorial_link_publication',
    'success',
    actor_id_value,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    operation_id_value,
    'tasks.write',
    jsonb_build_object(
      'task_id', task_id_value,
      'target_id', target_id_value,
      'mode', mode_value
    )
  );

  RETURN private.mcp_ok(
    private.mcp_direct_operation_view(operation_id_value)
    || jsonb_build_object(
      'idempotent_replay', false,
      'task_publications', private.editorial_build_card_item(task_id_value, true)
    )
  );
END
$mcp_editorial_link_publication$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_preview_batch_update(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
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
        new_deadline := private.mcp_tasks_deadline_value(op_changes -> 'deadline');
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

    preview_items := preview_items || jsonb_build_array(
      jsonb_build_object(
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

  RETURN private.mcp_ok(
    jsonb_build_object(
      'write_applied', false,
      'count', op_count,
      'preview_hash', ops_hash,
      'preview_token', preview_token,
      'expires_at', to_timestamp(exp_epoch),
      'items', preview_items
    )
  );
END
$mcp_tasks_preview_batch_update$;

CREATE OR REPLACE FUNCTION public.mcp_tasks_apply_batch_update(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_tasks_apply_batch_update$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  actor_id_value UUID;
  actor_name_value TEXT;
  client_id_value UUID;
  idempotency_uuid UUID;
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
        new_deadline := private.mcp_tasks_deadline_value(op_changes -> 'deadline');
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
    FOR UPDATE;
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

      updated_summaries := updated_summaries || jsonb_build_array(
        private.mcp_tasks_summary(task_id_value)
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

-- ---------------------------------------------------------------------------
-- 4. PostgREST RPC allowlist: versión vigente (accounting_subscriptions) + 7 RPC editoriales
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mcp_postgrest_pre_request()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  raw_client_id TEXT := NULLIF(auth.jwt() ->> 'client_id', '');
  client_id_value UUID;
  jwt_role TEXT := COALESCE(auth.jwt() ->> 'role', '');
  request_path TEXT;
  request_method TEXT;
BEGIN
  IF raw_client_id IS NULL THEN
    IF jwt_role = 'mcp_authenticated' THEN
      RAISE EXCEPTION
        'The isolated MCP role requires a valid OAuth client_id'
        USING ERRCODE = '42501';
    END IF;

    RETURN;
  END IF;

  client_id_value := private.mcp_parse_uuid(raw_client_id);
  IF client_id_value IS NULL
    OR jwt_role <> 'mcp_authenticated'
  THEN
    RAISE EXCEPTION
      'OAuth requests require the isolated MCP database role'
      USING ERRCODE = '42501';
  END IF;

  request_path := NULLIF(
    pg_catalog.current_setting('request.path', true),
    ''
  );
  request_method := NULLIF(
    UPPER(pg_catalog.current_setting('request.method', true)),
    ''
  );

  IF request_path IS NULL OR request_method IS NULL THEN
    RAISE EXCEPTION
      'PostgREST request metadata is required for OAuth requests'
      USING ERRCODE = '42501';
  END IF;

  request_path := pg_catalog.ltrim(request_path, '/');

  IF request_method <> 'POST'
    OR request_path <> ALL (
      ARRAY[
        'rpc/mcp_get_context',
        'rpc/mcp_accounting_list_accounts',
        'rpc/mcp_accounting_list_expenses',
        'rpc/mcp_accounting_list_recent_operations',
        'rpc/mcp_accounting_record_expense',
        'rpc/mcp_accounting_record_income',
        'rpc/mcp_accounting_record_transfer',
        'rpc/mcp_accounting_void_operation',
        'rpc/mcp_accounting_list_subscriptions',
        'rpc/mcp_accounting_save_subscription',
        'rpc/mcp_accounting_confirm_subscription_charge',
        'rpc/accounting_invoice_begin',
        'rpc/accounting_invoice_complete',
        'rpc/accounting_invoice_store',
        'rpc/accounting_invoice_set_snapshot',
        'rpc/accounting_credit_note_begin',
        'rpc/accounting_credit_note_complete',
        'rpc/invoicing_settings_get',
        'rpc/mcp_tasks_list_projects',
        'rpc/mcp_tasks_list_columns',
        'rpc/mcp_tasks_list_members',
        'rpc/mcp_tasks_search_tasks',
        'rpc/mcp_tasks_get_task',
        'rpc/mcp_tasks_create_task',
        'rpc/mcp_tasks_create_tasks_batch',
        'rpc/mcp_tasks_update_task',
        'rpc/mcp_tasks_add_subtasks',
        'rpc/mcp_tasks_update_subtask',
        'rpc/mcp_tasks_set_dependencies',
        'rpc/mcp_tasks_add_links',
        'rpc/mcp_tasks_create_column',
        'rpc/mcp_tasks_create_project',
        'rpc/mcp_tasks_post_update',
        'rpc/mcp_tasks_list_recent_operations',
        'rpc/mcp_tasks_void_operation',
        'rpc/mcp_intelligence_get_project_context',
        'rpc/mcp_social_list_scopes',
        'rpc/mcp_social_get_metric_definitions',
        'rpc/mcp_social_get_data_coverage',
        'rpc/mcp_social_get_overview',
        'rpc/mcp_social_get_timeseries',
        'rpc/mcp_social_compare_periods',
        'rpc/mcp_social_rank_posts',
        'rpc/mcp_social_get_post_performance',
        'rpc/mcp_social_compare_formats',
        'rpc/mcp_social_get_attention_metrics',
        'rpc/social_publish_authorize',
        'rpc/mcp_editorial_get_calendar',
        'rpc/mcp_editorial_list_undated',
        'rpc/mcp_editorial_get_task_publications',
        'rpc/mcp_editorial_list_events',
        'rpc/mcp_editorial_link_publication',
        'rpc/mcp_tasks_preview_batch_update',
        'rpc/mcp_tasks_apply_batch_update'
      ]::TEXT[]
    )
  THEN
    RAISE EXCEPTION
      'OAuth Data API access is limited to the MCP machine RPC allowlist'
      USING ERRCODE = '42501';
  END IF;
END
$function$;

-- ---------------------------------------------------------------------------
-- 5. Strict privilege hardening
-- ---------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION private.editorial_base64url_encode(TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_base64url_decode(TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_batch_sign_token(UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_batch_verify_token(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_caller_has_social_access(JSONB) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_is_card_editorial(public.sistema_tasks) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_live_target_view(public.sistema_task_publication_targets, public.sistema_zernio_accounts, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_link_suggestions(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.editorial_build_card_item(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;

DO $editorial_rpc_grants$
DECLARE
  fn_sig TEXT;
BEGIN
  FOREACH fn_sig IN ARRAY ARRAY[
    'public.mcp_editorial_get_calendar(jsonb)',
    'public.mcp_editorial_list_undated(jsonb)',
    'public.mcp_editorial_get_task_publications(jsonb)',
    'public.mcp_editorial_list_events(jsonb)',
    'public.mcp_editorial_link_publication(jsonb)',
    'public.mcp_tasks_preview_batch_update(jsonb)',
    'public.mcp_tasks_apply_batch_update(jsonb)'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', fn_sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mcp_authenticated', fn_sig);
    END IF;
  END LOOP;
END
$editorial_rpc_grants$;

NOTIFY pgrst, 'reload schema';
