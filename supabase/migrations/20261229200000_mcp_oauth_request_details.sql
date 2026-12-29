-- Pantalla de permisos y panel de conexiones del MCP.
--
-- 1. mcp_get_oauth_request: qué cliente pide acceso, qué capacidades recibirá
--    de verdad y si ya tenía un permiso vigente. Supabase no informa el cliente
--    cuando resuelve sola una solicitud ya consentida, y sin ese dato una
--    conexión aprobada a medias se reconectaba sin acceso para siempre.
-- 2. mcp_list_oauth_clients: suma las aprobaciones de Supabase Auth que no
--    llegaron a registrarse, y las fechas de alta y último uso.
--
-- No crea, modifica ni revoca ninguna conexión.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.mcp_get_oauth_request(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_get_oauth_request$
DECLARE
  authorization_result JSONB;
  caller_user_id UUID;
  oauth_client RECORD;
  active_grant_id UUID;
  connection_state TEXT;
  granted_capabilities JSONB;
  denied_capabilities JSONB;
BEGIN
  authorization_result := private.mcp_authorize_web(
    'mcp_get_oauth_request',
    false
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;
  caller_user_id := (authorization_result -> 'data' ->> 'user_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY['authorization_id']
    )
    OR jsonb_typeof(p_request -> 'authorization_id') IS DISTINCT FROM 'string'
  THEN
    RETURN private.mcp_error(
      'invalid_request',
      'Exactly one string field, authorization_id, is required.'
    );
  END IF;

  SELECT client.id, client.client_name
  INTO oauth_client
  FROM auth.oauth_authorizations AS authorization_request
  JOIN auth.oauth_clients AS client
    ON client.id = authorization_request.client_id
   AND client.deleted_at IS NULL
  WHERE authorization_request.authorization_id = p_request ->> 'authorization_id'
    AND authorization_request.user_id = caller_user_id;

  IF NOT FOUND THEN
    RETURN private.mcp_error(
      'oauth_request_not_found',
      'The OAuth request does not exist for the current user.'
    );
  END IF;

  -- Mismas condiciones que exige mcp_custom_access_token_hook.
  SELECT access_grant.id
  INTO active_grant_id
  FROM private.mcp_access_grants AS access_grant
  JOIN private.mcp_client_policies AS policy
    ON policy.client_id = access_grant.client_id
   AND policy.enabled
  WHERE access_grant.user_id = caller_user_id
    AND access_grant.client_id = oauth_client.id
    AND access_grant.revoked_at IS NULL
    AND access_grant.valid_from <= clock_timestamp()
    AND (
      access_grant.expires_at IS NULL
      OR access_grant.expires_at > clock_timestamp()
    );

  connection_state := CASE
    WHEN active_grant_id IS NOT NULL THEN 'active'
    WHEN EXISTS (
      SELECT 1
      FROM private.mcp_access_grants AS access_grant
      WHERE access_grant.user_id = caller_user_id
        AND access_grant.client_id = oauth_client.id
    ) THEN 'revoked'
    ELSE 'none'
  END;

  -- Lo que queda concedido al aprobar: las capacidades por defecto menos las
  -- denegadas por destino, más las que ya tuviera un permiso vigente.
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', capability.capability,
        'description', capability.description
      )
      ORDER BY capability.capability
    ),
    '[]'::JSONB
  )
  INTO granted_capabilities
  FROM private.mcp_capabilities AS capability
  WHERE NOT private.mcp_client_capability_denied(oauth_client.id, capability.capability)
    AND (
      capability.granted_by_default
      OR EXISTS (
        SELECT 1
        FROM private.mcp_access_grant_capabilities AS grant_capability
        WHERE grant_capability.grant_id = active_grant_id
          AND grant_capability.capability = capability.capability
      )
    );

  SELECT COALESCE(
    jsonb_agg(capability.capability ORDER BY capability.capability),
    '[]'::JSONB
  )
  INTO denied_capabilities
  FROM private.mcp_capabilities AS capability
  WHERE capability.granted_by_default
    AND private.mcp_client_capability_denied(oauth_client.id, capability.capability);

  RETURN private.mcp_ok(
    jsonb_build_object(
      'client_id', oauth_client.id,
      'client_name', oauth_client.client_name,
      'connection_state', connection_state,
      'capabilities', granted_capabilities,
      'denied_capabilities', denied_capabilities
    )
  );
END
$mcp_get_oauth_request$;

REVOKE ALL ON FUNCTION public.mcp_get_oauth_request(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_get_oauth_request(jsonb) TO authenticated;
COMMENT ON FUNCTION public.mcp_get_oauth_request(jsonb) IS
  'Direct-web active-admin view of a pending OAuth request: effective capabilities and connection state.';

CREATE OR REPLACE FUNCTION public.mcp_list_oauth_clients(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $mcp_list_oauth_clients$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  caller_user_id UUID;
  caller_session_id UUID;
  resource_uri_value TEXT;
  client_list JSONB;
BEGIN
  authorization_result := private.mcp_authorize_web(
    'mcp_list_oauth_clients',
    false
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    PERFORM private.mcp_audit_event(
      'oauth.client.list_denied',
      'mcp_list_oauth_clients',
      'denied',
      auth.uid(),
      private.mcp_parse_uuid(auth.jwt() ->> 'client_id'),
      private.mcp_parse_uuid(auth.jwt() ->> 'session_id'),
      NULL,
      NULL,
      jsonb_build_object(
        'reason',
        COALESCE(
          authorization_result -> 'error' ->> 'code',
          'authorization_denied'
        )
      )
    );
    RETURN authorization_result;
  END IF;

  context_data := authorization_result -> 'data';
  caller_user_id := (context_data ->> 'user_id')::UUID;
  caller_session_id := (context_data ->> 'session_id')::UUID;

  IF jsonb_typeof(COALESCE(p_request, '{}'::JSONB)) <> 'object'
    OR NOT private.mcp_json_has_only_keys(
      COALESCE(p_request, '{}'::JSONB),
      ARRAY[]::TEXT[]
    )
  THEN
    PERFORM private.mcp_audit_event(
      'oauth.client.list_denied',
      'mcp_list_oauth_clients',
      'denied',
      caller_user_id,
      NULL,
      caller_session_id,
      NULL,
      NULL,
      jsonb_build_object('reason', 'invalid_request')
    );
    RETURN private.mcp_error(
      'invalid_request',
      'mcp_list_oauth_clients does not accept request fields.'
    );
  END IF;

  resource_uri_value := private.mcp_resource_uri();

  IF resource_uri_value IS NULL THEN
    PERFORM private.mcp_audit_event(
      'oauth.client.list_failed',
      'mcp_list_oauth_clients',
      'failed',
      caller_user_id,
      NULL,
      caller_session_id,
      NULL,
      NULL,
      jsonb_build_object('reason', 'invalid_resource_uri')
    );
    RETURN private.mcp_error(
      'invalid_resource_uri',
      'The per-environment MCP resource URI is not configured.'
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', oauth_client.id,
          'name', oauth_client.client_name,
          'uri', oauth_client.client_uri,
          'type', oauth_client.client_type,
          'registration_type', oauth_client.registration_type,
          'enabled', COALESCE(policy.enabled, false),
          'min_aal', COALESCE(policy.min_aal, 'aal1'),
          'registered_at', oauth_client.created_at,
          'last_used_at', usage.last_used_at,
          'consented', EXISTS (
            SELECT 1
            FROM auth.oauth_consents AS consent
            WHERE consent.user_id = caller_user_id
              AND consent.client_id = oauth_client.id
              AND consent.revoked_at IS NULL
          ),
          'grant',
            CASE
              WHEN access_grant.id IS NULL THEN NULL
              ELSE jsonb_build_object(
                'id', access_grant.id,
                'expires_at', access_grant.expires_at,
                'active',
                  access_grant.expires_at IS NULL
                  OR access_grant.expires_at > clock_timestamp(),
                'lifetime',
                  CASE
                    WHEN access_grant.expires_at IS NULL
                    THEN 'oauth_grant'
                    ELSE 'database_expiry'
                  END
              )
            END
        )
      )
      ORDER BY COALESCE(oauth_client.client_name, oauth_client.id::TEXT)
    ),
    '[]'::JSONB
  )
  INTO client_list
  FROM (
    SELECT policy_client.client_id
    FROM private.mcp_client_policies AS policy_client
    UNION
    -- Aprobadas en Supabase Auth sin registro propio: hay que poder verlas.
    SELECT consent_client.client_id
    FROM auth.oauth_consents AS consent_client
    WHERE consent_client.user_id = caller_user_id
      AND consent_client.revoked_at IS NULL
  ) AS known_client
  JOIN auth.oauth_clients AS oauth_client
    ON oauth_client.id = known_client.client_id
   AND oauth_client.deleted_at IS NULL
  LEFT JOIN private.mcp_client_policies AS policy
    ON policy.client_id = known_client.client_id
  LEFT JOIN private.mcp_access_grants AS access_grant
    ON access_grant.user_id = caller_user_id
   AND access_grant.client_id = known_client.client_id
   AND access_grant.revoked_at IS NULL
  LEFT JOIN LATERAL (
    -- mcp_connections se borra con la sesión; la auditoría conserva el uso.
    SELECT GREATEST(
      (
        SELECT MAX(connection.last_seen_at)
        FROM private.mcp_connections AS connection
        WHERE connection.user_id = caller_user_id
          AND connection.client_id = known_client.client_id
      ),
      (
        SELECT audit.created_at
        FROM private.mcp_audit_log AS audit
        WHERE audit.client_id = known_client.client_id
          AND audit.actor_user_id = caller_user_id
          AND audit.outcome = 'success'
          AND audit.event_type NOT LIKE 'oauth.client.%'
        ORDER BY audit.created_at DESC
        LIMIT 1
      )
    ) AS last_used_at
  ) AS usage
    ON access_grant.id IS NOT NULL;

  PERFORM private.mcp_audit_event(
    'oauth.client.listed',
    'mcp_list_oauth_clients',
    'success',
    caller_user_id,
    NULL,
    caller_session_id,
    NULL,
    NULL,
    jsonb_build_object('client_count', jsonb_array_length(client_list))
  );

  RETURN private.mcp_ok(
    jsonb_build_object(
      'resource_uri', resource_uri_value,
      'clients', client_list
    )
  );
END
$mcp_list_oauth_clients$;
