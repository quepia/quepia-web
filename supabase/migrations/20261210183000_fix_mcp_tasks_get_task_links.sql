-- Corrige mcp_tasks_get_task (regresión de 20261210181000).
--
-- La versión editorial leía public.sistema_task_links.tipo, columna que no
-- existe en producción: toda lectura de una tarjeta con o sin enlaces fallaba
-- en tiempo de ejecución y el MCP devolvía tasks_read_failed. También había
-- cambiado la forma de los enlaces (title -> titulo). Se restaura el contrato
-- original de enlaces {id, url, title} y se conservan los campos editoriales
-- (zona horaria, deadline_local, planned_publish_at) y el chequeo de acceso.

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

REVOKE ALL ON FUNCTION public.mcp_tasks_get_task(JSONB) FROM PUBLIC, anon, authenticated, service_role;
DO $mcp_tasks_get_task_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.mcp_tasks_get_task(JSONB) TO mcp_authenticated;
  END IF;
END
$mcp_tasks_get_task_grants$;
