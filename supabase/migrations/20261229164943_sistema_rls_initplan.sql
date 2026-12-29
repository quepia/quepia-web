-- Las políticas del tablero, el detalle y las vistas evaluaban
-- sistema_can_*_project(project_id, auth.uid()) en cada fila (y otra vez por
-- cada archivo y versión). Ahora el conjunto de proyectos permitidos se calcula
-- una sola vez por consulta. Las reglas de acceso son exactamente las mismas:
-- administrador activo, dueño o miembro (con los mismos roles para escribir y
-- administrar). Las políticas restrictivas de autorización y de tokens OAuth
-- no se tocan.

CREATE OR REPLACE FUNCTION sistema_authorization.request_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT private.mcp_is_active_admin((SELECT auth.uid()));
$function$;

-- Equivale a public.sistema_can_access_project sin la rama de administrador.
CREATE OR REPLACE FUNCTION sistema_authorization.readable_project_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT ARRAY(
    SELECT p.id FROM public.sistema_projects p
    WHERE p.owner_id = (SELECT auth.uid())
       OR EXISTS (SELECT 1 FROM public.sistema_project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = (SELECT auth.uid()))
  );
$function$;

-- Equivale a public.sistema_can_write_project sin la rama de administrador.
CREATE OR REPLACE FUNCTION sistema_authorization.writable_project_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT ARRAY(
    SELECT p.id FROM public.sistema_projects p
    WHERE p.owner_id = (SELECT auth.uid())
       OR EXISTS (SELECT 1 FROM public.sistema_project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = (SELECT auth.uid())
                    AND pm.role IN ('owner', 'admin', 'member'))
  );
$function$;

-- Equivale a public.sistema_can_manage_project sin la rama de administrador.
CREATE OR REPLACE FUNCTION sistema_authorization.manageable_project_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT ARRAY(
    SELECT p.id FROM public.sistema_projects p WHERE p.owner_id = (SELECT auth.uid())
    UNION
    SELECT pm.project_id FROM public.sistema_project_members pm
    WHERE pm.user_id = (SELECT auth.uid()) AND pm.role IN ('owner', 'admin')
  );
$function$;

REVOKE ALL ON FUNCTION sistema_authorization.request_is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION sistema_authorization.readable_project_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION sistema_authorization.writable_project_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION sistema_authorization.manageable_project_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sistema_authorization.request_is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION sistema_authorization.readable_project_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION sistema_authorization.writable_project_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION sistema_authorization.manageable_project_ids() TO authenticated;

-- Reescribe solo las expresiones; nombre, comando, roles y tipo de cada
-- política quedan igual (ALTER POLICY no los cambia).
DO $rewrite$
DECLARE
  pol record;
  exprs text[];
  expr text;
  kind text;
  i integer;
  changed integer := 0;
BEGIN
  PERFORM set_config('search_path', 'public', true);
  PERFORM set_config('lock_timeout', '3s', true);

  FOR pol IN
    SELECT tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'sistema_tasks', 'sistema_projects', 'sistema_columns', 'sistema_assets',
        'sistema_asset_versions', 'sistema_project_members', 'sistema_subtasks',
        'sistema_comments', 'sistema_task_links', 'sistema_calendar_events',
        'sistema_calendar_comments', 'sistema_notifications', 'sistema_users',
        'sistema_favorites', 'sistema_client_access', 'sistema_task_dependencies',
        'sistema_annotations', 'sistema_notification_preferences', 'sistema_efemerides',
        'sistema_efemerides_proyectos', 'sistema_labels', 'sistema_approval_log'])
      AND (COALESCE(qual, '') || COALESCE(with_check, '')) ~ '(, |\(|^)auth\.uid\(\)'
      AND (COALESCE(qual, '') || COALESCE(with_check, '')) !~* 'select auth\.uid\(\)'
    ORDER BY tablename, policyname
  LOOP
    exprs := ARRAY[pol.qual, pol.with_check];
    FOR i IN 1..2 LOOP
      expr := exprs[i];
      CONTINUE WHEN expr IS NULL;
      FOREACH kind IN ARRAY ARRAY['access:readable', 'write:writable', 'manage:manageable'] LOOP
        expr := regexp_replace(
          expr,
          'sistema_can_' || split_part(kind, ':', 1) || '_project\(([a-z_.]+), auth\.uid\(\)\)',
          '((SELECT sistema_authorization.request_is_admin()) OR \1 = ANY ((SELECT sistema_authorization.'
            || split_part(kind, ':', 2) || '_project_ids())::uuid[]))',
          'g');
      END LOOP;
      expr := replace(expr, 'sistema_is_admin(auth.uid())', '(SELECT sistema_authorization.request_is_admin())');
      exprs[i] := replace(expr, 'auth.uid()', '(SELECT auth.uid())');
    END LOOP;

    EXECUTE format('ALTER POLICY %I ON public.%I%s%s', pol.policyname, pol.tablename,
      CASE WHEN exprs[1] IS NOT NULL THEN ' USING (' || exprs[1] || ')' ELSE '' END,
      CASE WHEN exprs[2] IS NOT NULL THEN ' WITH CHECK (' || exprs[2] || ')' ELSE '' END);
    changed := changed + 1;
  END LOOP;
  RAISE NOTICE 'Políticas optimizadas: %', changed;
END
$rewrite$;
