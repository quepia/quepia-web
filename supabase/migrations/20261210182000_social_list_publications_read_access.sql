-- social_list_publications / social_list_publish_targets con permiso de solo lectura.
--
-- Hasta ahora toda acción de /api/social/mcp/* exigía social.publish.write.
-- Las dos consultas ahora aceptan también social.analytics.read (lectura, no
-- otorgada por defecto). Se mantiene el requisito de administrador global y el
-- alcance por proyecto que resuelve la web; las escrituras siguen exigiendo
-- social.publish.write sin excepción.

CREATE OR REPLACE FUNCTION public.social_publish_authorize(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $social_publish_authorize$
DECLARE
  action_value TEXT := COALESCE(p_request ->> 'action', '');
  is_read_action BOOLEAN;
  rate_class TEXT;
  capability_value TEXT := 'social.publish.write';
  authorization_result JSONB;
  user_id_value UUID;
BEGIN
  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR action_value NOT IN (
      'social_list_publish_targets',
      'social_list_publications',
      'social_create_media_upload',
      'social_attach_media',
      'social_remove_media',
      'social_publish_task',
      'social_cancel_publication',
      'social_retry_publication'
    )
  THEN
    RETURN private.mcp_error('invalid_request', 'Unknown social publishing action.');
  END IF;

  -- La clase de rate la decide la acción, no el cliente: una escritura nunca
  -- puede declararse lectura para usar el permiso de solo lectura.
  is_read_action := action_value IN ('social_list_publish_targets', 'social_list_publications');
  rate_class := CASE WHEN is_read_action THEN 'read' ELSE 'write' END;

  authorization_result := private.mcp_authorize(capability_value, action_value, rate_class);
  IF is_read_action
    AND NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false)
    AND authorization_result #>> '{error,code}' = 'missing_capability'
  THEN
    capability_value := 'social.analytics.read';
    authorization_result := private.mcp_authorize(capability_value, action_value, rate_class);
  END IF;
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  user_id_value := (authorization_result #>> '{data,user_id}')::UUID;
  IF NOT private.social_is_global_admin(user_id_value) THEN
    PERFORM private.mcp_audit_event('authorization.denied', action_value, 'denied', user_id_value,
      NULL, NULL, NULL, capability_value, jsonb_build_object('reason', 'not_global_admin'));
    RETURN private.mcp_error('forbidden', 'Publishing requires an active, authorized global Quepia administrator.');
  END IF;

  PERFORM private.mcp_audit_event(
    CASE WHEN rate_class = 'read' THEN 'tool.read' ELSE 'tool.write' END,
    action_value, 'success', user_id_value, NULL, NULL, NULL, capability_value,
    jsonb_build_object(
      'project_id', p_request ->> 'project_id',
      'task_id', p_request ->> 'task_id',
      'publication_id', p_request ->> 'publication_id'
    )
  );

  RETURN private.mcp_ok(jsonb_build_object(
    'user_id', user_id_value,
    'client_id', authorization_result #>> '{data,client_id}',
    'session_id', authorization_result #>> '{data,session_id}',
    'capability', capability_value
  ));
END
$social_publish_authorize$;

REVOKE EXECUTE ON FUNCTION public.social_publish_authorize(JSONB) FROM PUBLIC, anon, authenticated;
DO $social_publish_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mcp_authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.social_publish_authorize(JSONB) TO mcp_authenticated;
  END IF;
END
$social_publish_grants$;
