-- Una llamada MCP lenta dejaba bloqueadas, hasta terminar, la fila del contador
-- de uso y la de la conexión; las demás esperaban ahí y caían con 502.
--
-- * El uso se cuenta con un lugar por llamada (mcp_rate_slots) reservado sin
--   esperar. El tope por minuto sigue siendo exacto.
-- * last_seen_at se actualiza como mucho una vez por minuto y sin esperar.
-- * mcp_get_context deja de exigir accounting.read, y read_only refleja sólo el
--   interruptor global: cada herramienta ya exige su propia capacidad, así que
--   nadie obtiene un permiso que su grant no tenga.
-- * retry_after_seconds dice cuánto falta para el próximo minuto.
-- * El uso viejo se purga de a tandas chicas desde mcp_get_context.
--
-- Vuelta atrás: volver a crear mcp_authorize y mcp_get_context con las versiones
-- de 20260726131541. mcp_rate_budgets se conserva para eso; sus filas sólo
-- importan durante el minuto en que se crean.

CREATE TABLE IF NOT EXISTS private.mcp_rate_slots (
  user_id UUID NOT NULL,
  client_id UUID NOT NULL,
  capability TEXT NOT NULL,
  rate_class TEXT NOT NULL CHECK (rate_class IN ('read', 'write')),
  window_started_at TIMESTAMPTZ NOT NULL,
  slot INTEGER NOT NULL CHECK (slot > 0),
  PRIMARY KEY (
    user_id, client_id, capability, rate_class, window_started_at, slot
  )
);

CREATE INDEX IF NOT EXISTS mcp_rate_slots_expiry_idx
  ON private.mcp_rate_slots(window_started_at);

ALTER TABLE private.mcp_rate_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.mcp_rate_slots
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.mcp_purge_rate_usage()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $mcp_purge$
BEGIN
  DELETE FROM private.mcp_rate_slots AS used
  WHERE used.ctid = ANY (
    ARRAY(
      SELECT stale.ctid
      FROM private.mcp_rate_slots AS stale
      WHERE stale.window_started_at < clock_timestamp() - INTERVAL '10 minutes'
      LIMIT 200
      FOR UPDATE SKIP LOCKED
    )
  );

  DELETE FROM private.mcp_rate_budgets AS budget
  WHERE budget.ctid = ANY (
    ARRAY(
      SELECT stale.ctid
      FROM private.mcp_rate_budgets AS stale
      WHERE stale.window_started_at < clock_timestamp() - INTERVAL '1 day'
      LIMIT 200
      FOR UPDATE SKIP LOCKED
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    -- La limpieza nunca puede impedir una conexión; la próxima la retoma.
    NULL;
END
$mcp_purge$;

REVOKE ALL ON FUNCTION private.mcp_purge_rate_usage()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.mcp_authorize(
  p_capability TEXT,
  p_action TEXT,
  p_rate_class TEXT DEFAULT 'read',
  p_consume_rate BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_authorize$
DECLARE
  jwt_claims JSONB := COALESCE(auth.jwt(), '{}'::JSONB);
  caller_user_id UUID := auth.uid();
  caller_client_id UUID;
  caller_session_id UUID;
  caller_aal TEXT := COALESCE(jwt_claims ->> 'aal', '');
  client_policy private.mcp_client_policies%ROWTYPE;
  active_grant private.mcp_access_grants%ROWTYPE;
  rate_limit INTEGER;
  rate_count INTEGER;
  rate_window TIMESTAMPTZ := date_trunc('minute', clock_timestamp());
  rate_slot INTEGER;
  connection_key TEXT;
  connection_row private.mcp_connections%ROWTYPE;
  -- Validar la conexión no exige un permiso puntual: alcanza con que el grant
  -- tenga alguno vigente. Ninguna otra acción puede omitir la capacidad.
  any_capability BOOLEAN := p_capability IS NULL
    AND p_action = 'mcp_get_context';
BEGIN
  IF COALESCE(
    (
      SELECT (config.value #>> '{}')::BOOLEAN
      FROM private.mcp_config AS config
      WHERE config.key = 'enabled'
    ),
    false
  ) IS NOT TRUE THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      NULL,
      NULL,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'kill_switch')
    );
    RETURN private.mcp_error('mcp_disabled', 'MCP access is disabled.');
  END IF;

  IF caller_user_id IS NULL THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      NULL,
      NULL,
      NULL,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'missing_user')
    );
    RETURN private.mcp_error('unauthenticated', 'A valid user JWT is required.');
  END IF;

  IF p_rate_class = 'write'
    AND COALESCE(
      (
        SELECT (config.value #>> '{}')::BOOLEAN
        FROM private.mcp_config AS config
        WHERE config.key = 'read_only'
      ),
      false
    )
  THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      NULL,
      private.mcp_parse_uuid(jwt_claims ->> 'session_id'),
      NULL,
      p_capability,
      jsonb_build_object('reason', 'read_only_kill_switch')
    );
    RETURN private.mcp_error(
      'mcp_read_only',
      'MCP write operations are temporarily disabled.'
    );
  END IF;

  caller_client_id := private.mcp_parse_uuid(jwt_claims ->> 'client_id');
  caller_session_id := private.mcp_parse_uuid(jwt_claims ->> 'session_id');

  IF caller_client_id IS NULL THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      NULL,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'missing_or_invalid_client_id')
    );
    RETURN private.mcp_error(
      'invalid_client',
      'An OAuth token with a valid client_id claim is required.'
    );
  END IF;

  IF caller_session_id IS NULL THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      NULL,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'missing_or_invalid_session_id')
    );
    RETURN private.mcp_error(
      'invalid_session',
      'A valid session_id claim is required.'
    );
  END IF;

  SELECT policy.*
  INTO client_policy
  FROM private.mcp_client_policies AS policy
  JOIN auth.oauth_clients AS oauth_client
    ON oauth_client.id = policy.client_id
   AND oauth_client.deleted_at IS NULL
  WHERE policy.client_id = caller_client_id
    AND policy.enabled;

  IF NOT FOUND THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'client_not_allowed')
    );
    RETURN private.mcp_error('client_not_allowed', 'This OAuth client is not allowed.');
  END IF;

  IF NOT private.mcp_jwt_has_audience(
    jwt_claims,
    client_policy.required_audience
  ) THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'audience_mismatch')
    );
    RETURN private.mcp_error('invalid_audience', 'The token audience is invalid.');
  END IF;

  IF private.mcp_aal_rank(caller_aal)
    < private.mcp_aal_rank(client_policy.min_aal)
  THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object(
        'reason', 'aal_too_low',
        'required_aal', client_policy.min_aal
      )
    );
    RETURN private.mcp_error(
      'insufficient_aal',
      'The token authentication assurance level is too low.',
      jsonb_build_object('required_aal', client_policy.min_aal)
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM auth.sessions AS session
    WHERE session.id = caller_session_id
      AND session.user_id = caller_user_id
      AND session.oauth_client_id = caller_client_id
      AND (session.not_after IS NULL OR session.not_after > clock_timestamp())
  ) THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'inactive_session')
    );
    RETURN private.mcp_error(
      'invalid_session',
      'The OAuth session is no longer active.'
    );
  END IF;

  IF NOT public.sistema_is_admin(caller_user_id) THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'not_accounting_admin')
    );
    RETURN private.mcp_error(
      'forbidden',
      'The current user is not an accounting administrator.'
    );
  END IF;

  SELECT grant_row.*
  INTO active_grant
  FROM private.mcp_access_grants AS grant_row
  WHERE grant_row.user_id = caller_user_id
    AND grant_row.client_id = caller_client_id
    AND grant_row.revoked_at IS NULL
    AND grant_row.valid_from <= clock_timestamp()
    AND (
      grant_row.expires_at IS NULL
      OR grant_row.expires_at > clock_timestamp()
    )
    AND EXISTS (
      SELECT 1
      FROM private.mcp_access_grant_capabilities AS grant_capability
      JOIN private.mcp_client_capabilities AS client_capability
        ON client_capability.client_id = grant_row.client_id
       AND client_capability.capability = grant_capability.capability
      WHERE grant_capability.grant_id = grant_row.id
        AND (any_capability OR grant_capability.capability = p_capability)
    )
  ORDER BY grant_row.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    PERFORM private.mcp_audit_event(
      'authorization.denied',
      p_action,
      'denied',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('reason', 'missing_capability_grant')
    );
    RETURN private.mcp_error(
      'missing_capability',
      'The user/client grant does not include the required capability.',
      jsonb_build_object('required_capability', p_capability)
    );
  END IF;

  IF p_rate_class NOT IN ('read', 'write') THEN
    RETURN private.mcp_error('server_configuration_error', 'Invalid rate class.');
  END IF;

  rate_limit := CASE p_rate_class
    WHEN 'write' THEN client_policy.rate_limit_write_per_minute
    ELSE client_policy.rate_limit_read_per_minute
  END;

  IF p_consume_rate THEN
    -- Cada uso ocupa un lugar numerado del minuto. El lugar se reserva con un
    -- bloqueo consultivo que nunca espera: dos llamadas simultáneas toman
    -- lugares distintos en vez de turnarse sobre una misma fila, y el tope sigue
    -- siendo exacto porque sólo existen rate_limit lugares.
    FOR rate_slot IN
      SELECT candidate.slot
      FROM pg_catalog.generate_series(1, rate_limit) AS candidate(slot)
      WHERE NOT EXISTS (
        SELECT 1
        FROM private.mcp_rate_slots AS used
        WHERE used.user_id = caller_user_id
          AND used.client_id = caller_client_id
          AND used.capability = p_capability
          AND used.rate_class = p_rate_class
          AND used.window_started_at = rate_window
          AND used.slot = candidate.slot
      )
      ORDER BY candidate.slot
    LOOP
      CONTINUE WHEN NOT pg_catalog.pg_try_advisory_xact_lock(
        pg_catalog.hashtextextended(
          pg_catalog.concat_ws(
            ':', 'mcp_rate', caller_user_id, caller_client_id, p_capability,
            p_rate_class, EXTRACT(EPOCH FROM rate_window)::BIGINT, rate_slot
          ),
          0
        )
      );

      INSERT INTO private.mcp_rate_slots(
        user_id,
        client_id,
        capability,
        rate_class,
        window_started_at,
        slot
      )
      VALUES (
        caller_user_id,
        caller_client_id,
        p_capability,
        p_rate_class,
        rate_window,
        rate_slot
      )
      ON CONFLICT DO NOTHING;

      IF FOUND THEN
        rate_count := rate_slot;
        EXIT;
      END IF;
    END LOOP;

    IF rate_count IS NULL THEN
      PERFORM private.mcp_audit_event(
        'rate_limit.denied',
        p_action,
        'denied',
        caller_user_id,
        caller_client_id,
        caller_session_id,
        NULL,
        p_capability,
        jsonb_build_object(
          'rate_class', p_rate_class,
          'limit', rate_limit,
          'window_started_at', rate_window
        )
      );
      RETURN private.mcp_error(
        'rate_limit_exceeded',
        'The atomic request budget for this capability is exhausted.',
        jsonb_build_object(
          'retry_after_seconds',
          GREATEST(
            1,
            CEIL(
              EXTRACT(
                EPOCH FROM rate_window + INTERVAL '1 minute' - clock_timestamp()
              )
            )::INTEGER
          )
        )
      );
    END IF;
  ELSE
    rate_count := 0;
  END IF;

  -- «Última vez visto» se actualiza como mucho una vez por minuto y nunca
  -- espera: si otra llamada ya lo está haciendo, alcanza con esa.
  SELECT connection.*
  INTO connection_row
  FROM private.mcp_connections AS connection
  WHERE connection.user_id = caller_user_id
    AND connection.client_id = caller_client_id
    AND connection.session_id = caller_session_id
    AND connection.revoked_at IS NULL;

  IF NOT FOUND THEN
    connection_key := pg_catalog.concat_ws(
      ':', 'mcp_connection', caller_user_id, caller_client_id, caller_session_id
    );
    IF pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended(connection_key, 0)
    ) THEN
      INSERT INTO private.mcp_connections(
        user_id,
        client_id,
        grant_id,
        session_id,
        audience,
        aal
      )
      VALUES (
        caller_user_id,
        caller_client_id,
        active_grant.id,
        caller_session_id,
        client_policy.required_audience,
        caller_aal
      )
      ON CONFLICT (user_id, client_id, session_id)
        WHERE revoked_at IS NULL
      DO NOTHING;
    END IF;
  ELSIF connection_row.last_seen_at < clock_timestamp() - INTERVAL '1 minute'
    OR connection_row.grant_id IS DISTINCT FROM active_grant.id
    OR connection_row.audience IS DISTINCT FROM client_policy.required_audience
    OR connection_row.aal IS DISTINCT FROM caller_aal
  THEN
    UPDATE private.mcp_connections AS connection
    SET
      grant_id = active_grant.id,
      audience = client_policy.required_audience,
      aal = caller_aal,
      last_seen_at = clock_timestamp()
    WHERE connection.id = (
      SELECT target.id
      FROM private.mcp_connections AS target
      WHERE target.id = connection_row.id
        AND target.revoked_at IS NULL
      FOR NO KEY UPDATE SKIP LOCKED
    );
  END IF;

  RETURN private.mcp_ok(
    jsonb_build_object(
      'user_id', caller_user_id,
      'client_id', caller_client_id,
      'session_id', caller_session_id,
      'grant_id', active_grant.id,
      'grant_expires_at', active_grant.expires_at,
      'audience', client_policy.required_audience,
      'aal', caller_aal,
      'capability', p_capability,
      'rate_limit', rate_limit,
      'rate_remaining', CASE
        WHEN p_consume_rate THEN GREATEST(rate_limit - rate_count, 0)
        ELSE rate_limit
      END,
      'read_only', COALESCE(
        (
          SELECT (config.value #>> '{}')::BOOLEAN
          FROM private.mcp_config AS config
          WHERE config.key = 'read_only'
        ),
        false
      )
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    PERFORM private.mcp_audit_event(
      'authorization.failed',
      p_action,
      'failed',
      caller_user_id,
      caller_client_id,
      caller_session_id,
      NULL,
      p_capability,
      jsonb_build_object('sqlstate', SQLSTATE)
    );
    RETURN private.mcp_error(
      'authorization_failed',
      'Authorization could not be completed.'
    );
END
$mcp_authorize$;

CREATE OR REPLACE FUNCTION public.mcp_get_context(
  p_request JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mcp_get_context$
DECLARE
  authorization_result JSONB;
  context_data JSONB;
  capability_list JSONB;
BEGIN
  IF NOT private.mcp_json_has_only_keys(
    COALESCE(p_request, '{}'::JSONB),
    ARRAY[]::TEXT[]
  ) THEN
    RETURN private.mcp_error(
      'invalid_request',
      'mcp_get_context does not accept request fields.'
    );
  END IF;

  authorization_result := private.mcp_authorize(
    NULL,
    'mcp_get_context',
    'read',
    false
  );
  IF NOT COALESCE((authorization_result ->> 'ok')::BOOLEAN, false) THEN
    RETURN authorization_result;
  END IF;

  context_data := authorization_result -> 'data';
  PERFORM private.mcp_purge_rate_usage();

  SELECT COALESCE(
    jsonb_agg(grant_capability.capability ORDER BY grant_capability.capability),
    '[]'::JSONB
  )
  INTO capability_list
  FROM private.mcp_access_grant_capabilities AS grant_capability
  JOIN private.mcp_client_capabilities AS client_capability
    ON client_capability.client_id =
      (context_data ->> 'client_id')::UUID
   AND client_capability.capability = grant_capability.capability
  WHERE grant_capability.grant_id =
    (context_data ->> 'grant_id')::UUID;

  PERFORM private.mcp_audit_event(
    'context.read',
    'mcp_get_context',
    'success',
    (context_data ->> 'user_id')::UUID,
    (context_data ->> 'client_id')::UUID,
    (context_data ->> 'session_id')::UUID,
    NULL,
    NULL,
    jsonb_build_object('capability_count', jsonb_array_length(capability_list))
  );

  RETURN private.mcp_ok(
    jsonb_build_object(
      'user_id', context_data ->> 'user_id',
      'client_id', context_data ->> 'client_id',
      'session_id', context_data ->> 'session_id',
      'audience', context_data ->> 'audience',
      'aal', context_data ->> 'aal',
      'capabilities', capability_list,
      'read_only',
        COALESCE((context_data ->> 'read_only')::BOOLEAN, false),
      'grant_expires_at', context_data -> 'grant_expires_at',
      'rate_limit', context_data -> 'rate_limit',
      'rate_remaining', context_data -> 'rate_remaining'
    )
  );
END
$mcp_get_context$;

REVOKE ALL ON FUNCTION private.mcp_authorize(TEXT, TEXT, TEXT, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.mcp_get_context(JSONB)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mcp_get_context(JSONB) TO mcp_authenticated;
