-- Publicación social: envíos comparables y recuperables, y auditoría completa.
--
-- 1. sistema_zernio_publications guarda la huella del pedido (para rechazar una
--    idempotency_key repetida con otro contenido) y cuándo se empezó a enviar a
--    Zernio (para saber si un registro «preparing» llegó a salir).
-- 2. social_publish_authorize registra cliente y sesión, y elige el permiso de
--    lectura antes de autorizar: una consulta permitida ya no anota un rechazo.
--    No cambia quién puede qué: las escrituras siguen exigiendo
--    social.publish.write.

ALTER TABLE public.sistema_zernio_publications
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;

COMMENT ON COLUMN public.sistema_zernio_publications.request_fingerprint IS
  'SHA-256 del pedido (cuentas, contenido, horario, archivos y opciones). NULL en filas anteriores al 29/12/2026.';
COMMENT ON COLUMN public.sistema_zernio_publications.submitted_at IS
  'Momento previo a llamar a Zernio para crear el post. NULL con huella = nunca se envió.';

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
  client_id_value UUID;
  session_id_value UUID;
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

  -- Una conexión de solo lectura (por ejemplo ChatGPT) se autoriza directamente
  -- con social.analytics.read. Esto solo elige qué permiso pedir: quien decide
  -- sigue siendo private.mcp_authorize.
  IF is_read_action AND NOT EXISTS (
    SELECT 1
    FROM private.mcp_access_grants AS grant_row
    JOIN private.mcp_access_grant_capabilities AS grant_capability
      ON grant_capability.grant_id = grant_row.id
     AND grant_capability.capability = 'social.publish.write'
    JOIN private.mcp_client_capabilities AS client_capability
      ON client_capability.client_id = grant_row.client_id
     AND client_capability.capability = grant_capability.capability
    WHERE grant_row.user_id = auth.uid()
      AND grant_row.client_id = private.mcp_parse_uuid(auth.jwt() ->> 'client_id')
      AND grant_row.revoked_at IS NULL
      AND grant_row.valid_from <= clock_timestamp()
      AND (grant_row.expires_at IS NULL OR grant_row.expires_at > clock_timestamp())
  ) THEN
    capability_value := 'social.analytics.read';
  END IF;

  authorization_result := private.mcp_authorize(capability_value, action_value, rate_class);
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  user_id_value := (authorization_result #>> '{data,user_id}')::UUID;
  client_id_value := (authorization_result #>> '{data,client_id}')::UUID;
  session_id_value := (authorization_result #>> '{data,session_id}')::UUID;
  IF NOT private.social_is_global_admin(user_id_value) THEN
    PERFORM private.mcp_audit_event('authorization.denied', action_value, 'denied', user_id_value,
      client_id_value, session_id_value, NULL, capability_value, jsonb_build_object('reason', 'not_global_admin'));
    RETURN private.mcp_error('forbidden', 'Publishing requires an active, authorized global Quepia administrator.');
  END IF;

  PERFORM private.mcp_audit_event(
    CASE WHEN rate_class = 'read' THEN 'tool.read' ELSE 'tool.write' END,
    action_value, 'success', user_id_value, client_id_value, session_id_value, NULL, capability_value,
    jsonb_build_object(
      'project_id', p_request ->> 'project_id',
      'task_id', p_request ->> 'task_id',
      'publication_id', p_request ->> 'publication_id'
    )
  );

  RETURN private.mcp_ok(jsonb_build_object(
    'user_id', user_id_value,
    'client_id', client_id_value,
    'session_id', session_id_value,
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

NOTIFY pgrst, 'reload schema';
