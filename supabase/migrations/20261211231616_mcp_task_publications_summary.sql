-- Resumen de las publicaciones vinculadas a una tarjeta, para tasks_get_task.
--
-- El estado por destino sale de private.editorial_build_card_item (la misma
-- lógica de editorial_get_task_publications, incluido el enmascarado sin
-- permiso social). Solo lee datos guardados: no consulta al proveedor.
--
-- Diferencia deliberada con la vista editorial: sin un registro vinculado el
-- estado es `unverifiable` («sin verificar»), nunca `unscheduled`. La pieza
-- puede estar programada por fuera y Quepia no lo sabe. «Sin programar» queda
-- para registros vinculados que existen y son borradores.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION private.mcp_task_publications_summary(
  p_task_id UUID,
  p_include_social BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $mcp_task_publications_summary$
DECLARE
  labels CONSTANT JSONB := jsonb_build_object(
    'unscheduled', 'sin programar',
    'scheduled', 'programado',
    'published', 'publicado',
    'partial', 'publicado en parte',
    'failed', 'fallido',
    'unverifiable', 'sin verificar',
    'cancelled', 'cancelado'
  );
  card_item JSONB;
  project_tz TEXT;
  targets_json JSONB;
  items_json JSONB;
  linked_total INTEGER;
  has_unverifiable BOOLEAN;
  all_cancelled BOOLEAN;
  unverifiable_reason TEXT;
  overall_status TEXT;
  reason_value TEXT;
  last_verified TIMESTAMPTZ;
BEGIN
  card_item := private.editorial_build_card_item(p_task_id, p_include_social);
  project_tz := card_item ->> 'project_timezone';
  targets_json := COALESCE(card_item -> 'targets', '[]'::JSONB);
  overall_status := card_item ->> 'overall_publication_status';

  -- `linked` se lee de la tabla, porque la vista enmascara los IDs cuando el
  -- token no tiene permiso social. Un destino declarado sin registro del
  -- proveedor, o la réplica de Facebook deducida, no es un vínculo.
  WITH destinations AS (
    SELECT
      elem.value AS item,
      elem.ordinality AS position,
      (
        target.publication_id IS NOT NULL
        OR target.social_post_id IS NOT NULL
        OR target.zernio_post_id IS NOT NULL
        OR target.platform_post_id IS NOT NULL
      ) AS linked,
      -- La sincronización guarda una publicación cancelada como `unscheduled`.
      (
        target.status = 'unscheduled'
        AND COALESCE(pub.status = 'cancelled', false)
      ) AS cancelled
    FROM jsonb_array_elements(targets_json) WITH ORDINALITY AS elem(value, ordinality)
    LEFT JOIN public.sistema_task_publication_targets AS target
      ON target.id = (elem.value ->> 'target_id')::UUID
    LEFT JOIN public.sistema_zernio_publications AS pub
      ON pub.id = target.publication_id
  ),
  resolved AS (
    SELECT
      d.item,
      d.position,
      d.linked,
      CASE
        WHEN d.cancelled THEN 'cancelled'
        WHEN NOT d.linked AND d.item ->> 'status' = 'unscheduled' THEN 'unverifiable'
        ELSE d.item ->> 'status'
      END AS status,
      CASE
        WHEN d.cancelled THEN NULL
        WHEN NOT d.linked AND d.item ->> 'status' = 'unscheduled' THEN 'no_linked_record'
        ELSE d.item ->> 'unverifiable_reason'
      END AS reason
    FROM destinations AS d
  )
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'platform', r.item -> 'platform',
          'account_label', r.item -> 'account_label',
          'account_username', r.item -> 'account_username',
          'linked', r.linked,
          'status', r.status,
          'status_label', labels ->> r.status,
          'reason', r.reason,
          'scheduled_for', r.item -> 'scheduled_for',
          'scheduled_for_local', r.item -> 'scheduled_for_local',
          'published_at', r.item -> 'published_at',
          'published_at_local', r.item -> 'published_at_local',
          'public_url', r.item -> 'public_url',
          'error_message', r.item -> 'error_message',
          'last_verified_at', r.item -> 'last_verified_at',
          'last_verified_local', private.editorial_format_local(
            (r.item ->> 'last_verified_at')::TIMESTAMPTZ, project_tz
          )
        )
        ORDER BY r.position
      ),
      '[]'::JSONB
    ),
    COUNT(*) FILTER (WHERE r.linked)::INTEGER,
    COALESCE(BOOL_OR(r.status = 'unverifiable'), false),
    COALESCE(BOOL_AND(r.status = 'cancelled') FILTER (WHERE r.linked), false),
    (array_agg(r.reason ORDER BY r.position) FILTER (WHERE r.status = 'unverifiable'))[1],
    MAX((r.item ->> 'last_verified_at')::TIMESTAMPTZ)
  INTO items_json, linked_total, has_unverifiable, all_cancelled, unverifiable_reason, last_verified
  FROM resolved AS r;

  IF linked_total = 0 THEN
    overall_status := 'unverifiable';
    reason_value := 'no_linked_record';
  ELSIF all_cancelled THEN
    overall_status := 'cancelled';
  ELSIF has_unverifiable AND overall_status IN ('unscheduled', 'scheduled') THEN
    -- Misma precedencia que la vista editorial: sin verificar va antes que
    -- programado y sin programar.
    overall_status := 'unverifiable';
  END IF;

  -- Explica el estado general cuando lo define un destino sin verificar.
  IF reason_value IS NULL AND overall_status IN ('unverifiable', 'partial') THEN
    reason_value := unverifiable_reason;
  END IF;

  RETURN jsonb_build_object(
    'status', overall_status,
    'status_label', labels ->> overall_status,
    'reason', reason_value,
    'linked_count', linked_total,
    'last_verified_at', last_verified,
    'last_verified_local', private.editorial_format_local(last_verified, project_tz),
    'items', items_json
  );
END
$mcp_task_publications_summary$;

REVOKE ALL ON FUNCTION private.mcp_task_publications_summary(UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role;
