-- Doble factor obligatorio, también en la base, para conectar, revocar y anular
-- desde la web. Solo alcanza a la sesión web directa: no cambia min_aal ni corta
-- ninguna conexión MCP activa.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION private.mcp_authorize_web(p_action text, p_require_aal2 boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_authorize_web$
DECLARE
  jwt_claims JSONB := COALESCE(auth.jwt(), '{}'::JSONB);
  caller_user_id UUID := auth.uid();
  caller_session_id UUID;
  caller_aal TEXT := COALESCE(jwt_claims ->> 'aal', '');
  -- Conectar, cortar una conexión o anular movimientos exige doble factor
  -- siempre, sin depender de lo que pida cada RPC.
  aal2_required BOOLEAN := COALESCE(p_require_aal2, false) OR p_action IN (
    'mcp_provision_oauth_client',
    'mcp_revoke_oauth_client_grant',
    'mcp_web_void_operation'
  );
BEGIN
  IF caller_user_id IS NULL THEN
    RETURN private.mcp_error('unauthenticated', 'A valid web user JWT is required.');
  END IF;

  IF NULLIF(jwt_claims ->> 'client_id', '') IS NOT NULL THEN
    PERFORM private.mcp_audit_event(
      'web_authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      private.mcp_parse_uuid(jwt_claims ->> 'client_id'),
      private.mcp_parse_uuid(jwt_claims ->> 'session_id'),
      NULL,
      NULL,
      jsonb_build_object('reason', 'oauth_client_token')
    );
    RETURN private.mcp_error(
      'human_approval_required',
      'This action is only available from a direct first-party web session.'
    );
  END IF;

  caller_session_id := private.mcp_parse_uuid(jwt_claims ->> 'session_id');
  IF caller_session_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM auth.sessions AS session
    WHERE session.id = caller_session_id
      AND session.user_id = caller_user_id
      AND session.oauth_client_id IS NULL
      AND (session.not_after IS NULL OR session.not_after > clock_timestamp())
  ) THEN
    RETURN private.mcp_error('invalid_session', 'The web session is no longer active.');
  END IF;

  IF NOT public.sistema_is_admin(caller_user_id) THEN
    RETURN private.mcp_error(
      'forbidden',
      'The current user is not an accounting administrator.'
    );
  END IF;

  IF aal2_required AND private.mcp_aal_rank(caller_aal) < 2 THEN
    RETURN private.mcp_error(
      'aal2_required',
      'AAL2 reauthentication is required.',
      jsonb_build_object('required_aal', 'aal2')
    );
  END IF;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'user_id', caller_user_id,
      'session_id', caller_session_id,
      'aal', caller_aal,
      'direct_web_session', true
    )
  );
END
$mcp_authorize_web$;
