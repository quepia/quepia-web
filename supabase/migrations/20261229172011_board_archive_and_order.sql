-- Tablero: archivar tareas completadas (en lugar de borrarlas), extracto de la
-- descripción para la tarjeta y orden manual en una sola operación.
-- Aditiva: la versión publicada antes de este cambio sigue funcionando igual.

ALTER TABLE public.sistema_tasks
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

COMMENT ON COLUMN public.sistema_tasks.archived_at IS
  'Fecha en que una tarea completada se quitó del tablero. NULL = no archivada. Solo una tarea completada puede estar archivada.';

-- Reabrir una tarea desde cualquier lado (MCP, Telegram, Completado) la devuelve
-- al tablero: nunca puede quedar abierta y archivada a la vez.
CREATE OR REPLACE FUNCTION public.sistema_clear_archive_when_open()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF NOT COALESCE(NEW.completed, false) THEN
    NEW.archived_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sistema_clear_archive_when_open() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_sistema_clear_archive_when_open
  BEFORE INSERT OR UPDATE OF completed, archived_at ON public.sistema_tasks
  FOR EACH ROW EXECUTE FUNCTION public.sistema_clear_archive_when_open();

-- Campo calculado de PostgREST: la tarjeta muestra dos líneas, no hace falta
-- bajar el guion completo de cada tarea.
CREATE OR REPLACE FUNCTION public.descripcion_breve(tarea public.sistema_tasks)
RETURNS TEXT
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT pg_catalog.left(tarea.descripcion, 400);
$function$;

REVOKE ALL ON FUNCTION public.descripcion_breve(public.sistema_tasks) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descripcion_breve(public.sistema_tasks) TO authenticated, service_role;

-- Coloca una tarea en una columna y guarda el orden de la columna, todo o nada.
-- Corre con los permisos de quien llama: RLS sigue decidiendo qué puede escribir.
CREATE OR REPLACE FUNCTION public.sistema_place_task(
  p_task_id UUID,
  p_column_id UUID,
  p_task_ids UUID[]
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_project_id UUID;
  v_position INTEGER := pg_catalog.array_position(p_task_ids, p_task_id);
  v_updated INTEGER;
BEGIN
  IF v_position IS NULL THEN
    RAISE EXCEPTION 'El orden no incluye la tarea que se mueve.' USING ERRCODE = '22023';
  END IF;

  SELECT project_id INTO v_project_id
  FROM public.sistema_columns
  WHERE id = p_column_id;

  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'La columna ya no existe.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.sistema_tasks
  SET column_id = p_column_id, orden = v_position - 1
  WHERE id = p_task_id AND project_id = v_project_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'La tarea ya no existe o no tenés permiso para moverla.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.sistema_tasks AS task
  SET orden = placed.pos - 1
  FROM ROWS FROM (pg_catalog.unnest(p_task_ids)) WITH ORDINALITY AS placed(id, pos)
  WHERE task.id = placed.id
    AND task.id <> p_task_id
    AND task.column_id = p_column_id
    AND task.orden IS DISTINCT FROM placed.pos - 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.sistema_place_task(UUID, UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sistema_place_task(UUID, UUID, UUID[]) TO authenticated, service_role;

-- Borrar una columna arrastra sus tareas en cascada, y el tablero ya no trae las
-- completadas. El control y el borrado van juntos y con la columna bloqueada:
-- nunca se elimina una columna que todavía tenga tareas.
CREATE OR REPLACE FUNCTION public.sistema_delete_empty_column(
  p_column_id UUID,
  p_move_completed_to UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_open INTEGER;
  v_completed INTEGER;
  v_deleted INTEGER;
BEGIN
  PERFORM 1 FROM public.sistema_columns WHERE id = p_column_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La columna ya no existe o no tenés permiso para eliminarla.' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE completed IS NOT TRUE),
    COUNT(*) FILTER (WHERE completed IS TRUE)
  INTO v_open, v_completed
  FROM public.sistema_tasks
  WHERE column_id = p_column_id;

  IF v_open > 0 OR (v_completed > 0 AND p_move_completed_to IS NULL) THEN
    RETURN pg_catalog.jsonb_build_object('deleted', false, 'open', v_open, 'completed', v_completed);
  END IF;

  IF v_completed > 0 THEN
    IF p_move_completed_to = p_column_id THEN
      RAISE EXCEPTION 'Elegí otra columna de destino.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.sistema_tasks SET column_id = p_move_completed_to WHERE column_id = p_column_id;
    IF EXISTS (SELECT 1 FROM public.sistema_tasks WHERE column_id = p_column_id) THEN
      RAISE EXCEPTION 'No se pudieron mover las tareas completadas.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  DELETE FROM public.sistema_columns WHERE id = p_column_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'No tenés permiso para eliminar esta columna.' USING ERRCODE = 'P0001';
  END IF;

  RETURN pg_catalog.jsonb_build_object('deleted', true, 'open', 0, 'completed', v_completed);
END;
$function$;

REVOKE ALL ON FUNCTION public.sistema_delete_empty_column(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sistema_delete_empty_column(UUID, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
