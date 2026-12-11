-- Capacidades MCP denegadas por destino OAuth.
--
-- Cada aprobación OAuth vuelve a otorgar las capacidades por defecto
-- (granted_by_default) al cliente y al grant, y social.publish.write es una de
-- ellas. Para que un cliente (por ejemplo ChatGPT) consulte publicaciones y el
-- calendario editorial sin poder publicar, se deniega la capacidad según el
-- redirect_uri del cliente: vale aunque el cliente se vuelva a registrar con
-- otro client_id. La denegación la aplica un trigger sobre las dos tablas de
-- capacidades, así cubre el aprovisionamiento, el panel de accesos y cualquier
-- otra alta.

CREATE TABLE IF NOT EXISTS private.mcp_capability_redirect_denials (
  redirect_prefix TEXT NOT NULL CHECK (redirect_prefix ~ '^https://[a-z0-9.-]+/'),
  capability TEXT NOT NULL REFERENCES private.mcp_capabilities(capability) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (redirect_prefix, capability)
);

REVOKE ALL ON private.mcp_capability_redirect_denials FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.mcp_client_capability_denied(
  p_client_id UUID,
  p_capability TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_client_capability_denied$
  SELECT EXISTS (
    SELECT 1
    FROM auth.oauth_clients AS oauth_client
    CROSS JOIN LATERAL unnest(
      string_to_array(COALESCE(oauth_client.redirect_uris, ''), ',')
    ) AS redirect(uri)
    JOIN private.mcp_capability_redirect_denials AS denial
      ON denial.capability = p_capability
     AND lower(btrim(redirect.uri)) LIKE denial.redirect_prefix || '%'
    WHERE oauth_client.id = p_client_id
  );
$mcp_client_capability_denied$;

CREATE OR REPLACE FUNCTION private.mcp_skip_denied_client_capability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $mcp_skip_denied_client_capability$
BEGIN
  IF private.mcp_client_capability_denied(NEW.client_id, NEW.capability) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END
$mcp_skip_denied_client_capability$;

CREATE OR REPLACE FUNCTION private.mcp_skip_denied_grant_capability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $mcp_skip_denied_grant_capability$
DECLARE
  client_id_value UUID;
BEGIN
  SELECT access_grant.client_id
  INTO client_id_value
  FROM private.mcp_access_grants AS access_grant
  WHERE access_grant.id = NEW.grant_id;

  IF client_id_value IS NOT NULL
    AND private.mcp_client_capability_denied(client_id_value, NEW.capability)
  THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END
$mcp_skip_denied_grant_capability$;

REVOKE EXECUTE ON FUNCTION private.mcp_client_capability_denied(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mcp_skip_denied_client_capability() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mcp_skip_denied_grant_capability() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mcp_client_capabilities_denials ON private.mcp_client_capabilities;
CREATE TRIGGER trg_mcp_client_capabilities_denials
  BEFORE INSERT OR UPDATE ON private.mcp_client_capabilities
  FOR EACH ROW EXECUTE FUNCTION private.mcp_skip_denied_client_capability();

DROP TRIGGER IF EXISTS trg_mcp_grant_capabilities_denials ON private.mcp_access_grant_capabilities;
CREATE TRIGGER trg_mcp_grant_capabilities_denials
  BEFORE INSERT OR UPDATE ON private.mcp_access_grant_capabilities
  FOR EACH ROW EXECUTE FUNCTION private.mcp_skip_denied_grant_capability();

-- ChatGPT: lectura de tareas, calendario editorial y publicaciones; sin publicar.
INSERT INTO private.mcp_capability_redirect_denials(redirect_prefix, capability, reason)
VALUES (
  'https://chatgpt.com/',
  'social.publish.write',
  'ChatGPT consulta el calendario editorial y las publicaciones, pero no publica, programa, cancela ni sube piezas.'
)
ON CONFLICT (redirect_prefix, capability) DO NOTHING;

-- Retira lo ya otorgado a los clientes alcanzados por una denegación.
DELETE FROM private.mcp_access_grant_capabilities AS grant_capability
USING private.mcp_access_grants AS access_grant
WHERE access_grant.id = grant_capability.grant_id
  AND private.mcp_client_capability_denied(access_grant.client_id, grant_capability.capability);

DELETE FROM private.mcp_client_capabilities AS client_capability
WHERE private.mcp_client_capability_denied(client_capability.client_id, client_capability.capability);
