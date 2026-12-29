-- Métricas: el detalle de una publicación respeta el proyecto pedido y la
-- comparación no ignora en silencio una fecha suelta. Conserva firmas y permisos.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION private.social_q_post_performance(p_scope JSONB, p_params JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $social_q_post_performance$
DECLARE
  post_row public.sistema_social_posts%ROWTYPE;
  requested UUID;
BEGIN
  IF COALESCE(p_params ->> 'post_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM private.social_raise('invalid_post_id', 'post_id debe ser un UUID');
  END IF;
  requested := (p_params ->> 'post_id')::UUID;
  SELECT * INTO post_row FROM public.sistema_social_posts WHERE id = requested;
  IF NOT FOUND OR NOT post_row.account_id = ANY(private.social_scope_uuids(p_scope, 'resolved_account_ids')) THEN
    PERFORM private.social_raise('not_found', 'Publicación inexistente o fuera del alcance');
  END IF;
  -- Misma regla que el ranking: con proyectos pedidos, la publicación tiene que
  -- estar atribuida a alguno, salvo que se consulte por cuentas compartidas.
  IF cardinality(private.social_scope_uuids(p_scope, 'project_ids')) > 0
    AND p_scope ->> 'project_mode' <> 'accounts'
    AND NOT EXISTS (
      SELECT 1 FROM public.sistema_social_post_projects AS attribution
      WHERE attribution.post_id = post_row.id
        AND attribution.project_id = ANY(private.social_scope_uuids(p_scope, 'project_ids'))
    )
  THEN
    PERFORM private.social_raise('scope_mismatch', 'La publicación no está atribuida al proyecto pedido');
  END IF;
  RETURN jsonb_build_object(
    'post', jsonb_build_object(
      'id', post_row.id, 'client_id', post_row.client_id, 'account_id', post_row.account_id, 'platform', post_row.platform,
      'platform_post_id', post_row.platform_post_id, 'format', post_row.format, 'origin', post_row.origin,
      'media_product_type', post_row.media_product_type, 'published_at', post_row.published_at,
      'permalink', post_row.permalink, 'thumbnail_url', post_row.thumbnail_url,
      'caption_excerpt', post_row.caption_excerpt, 'is_ad', post_row.is_ad,
      'task_id', post_row.task_id, 'publication_id', post_row.publication_id,
      'provider_sync_status', post_row.provider_sync_status, 'metrics_observed_at', post_row.metrics_observed_at
    ),
    'account', (SELECT jsonb_build_object('username', username, 'platform', platform) FROM public.sistema_zernio_accounts WHERE id = post_row.account_id),
    'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('project_id', attribution.project_id, 'name', project.nombre,
      'is_primary', attribution.is_primary, 'source', attribution.attribution_source))
      FROM public.sistema_social_post_projects AS attribution
      JOIN public.sistema_projects AS project ON project.id = attribution.project_id
      WHERE attribution.post_id = post_row.id), '[]'::JSONB),
    'metrics', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'metric', definition.metric_key, 'label', definition.label, 'unit', definition.unit,
      'status', private.social_metric_status(post_row.platform, definition.metric_key, post_row.media_product_type),
      'value', latest.value, 'provider_synced_at', latest.provider_synced_at, 'source', latest.source
    ) ORDER BY definition.metric_key)
      FROM public.sistema_social_metric_definitions AS definition
      LEFT JOIN public.sistema_social_post_metrics_latest AS latest ON latest.post_id = post_row.id AND latest.metric_key = definition.metric_key
      WHERE definition.is_current AND definition.scope = 'post' AND definition.value_kind <> 'derived'), '[]'::JSONB),
    'series', COALESCE((SELECT jsonb_object_agg(metric_key, points) FROM (
      SELECT snapshot.metric_key, jsonb_agg(jsonb_build_object('day', snapshot.observed_on, 'value', snapshot.value, 'source', snapshot.source) ORDER BY snapshot.observed_on) AS points
      FROM public.sistema_social_post_metric_snapshots AS snapshot
      WHERE snapshot.post_id = post_row.id AND snapshot.metric_key IN ('views', 'reach', 'likes', 'comments', 'shares', 'saves')
      GROUP BY snapshot.metric_key) AS grouped), '{}'::JSONB),
    'series_semantics', 'Acumulado al cierre de cada día (UTC). La diferencia entre días consecutivos es lo ganado ese día.'
  );
END
$social_q_post_performance$;

CREATE OR REPLACE FUNCTION private.social_q_compare_periods(p_scope JSONB, p_params JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $social_q_compare_periods$
DECLARE
  base_scope JSONB;
  base_from DATE;
  base_to DATE;
  current_block JSONB;
  base_block JSONB;
  current_followers JSONB;
  base_followers JSONB;
  comparison JSONB := '{}'::JSONB;
  metric_key TEXT;
  p1 NUMERIC; p0 NUMERIC; i1 NUMERIC; i0 NUMERIC; r1 NUMERIC; r0 NUMERIC;
BEGIN
  IF (p_params ->> 'compare_from' IS NULL) <> (p_params ->> 'compare_to' IS NULL) THEN
    PERFORM private.social_raise('invalid_period',
      'Para comparar con otro período hay que indicar compare_from y compare_to; sin ninguna se usa el período anterior equivalente');
  END IF;
  IF p_params ->> 'compare_from' IS NOT NULL THEN
    base_from := (p_params ->> 'compare_from')::DATE;
    base_to := (p_params ->> 'compare_to')::DATE;
  ELSE
    base_to := (p_scope ->> 'from')::DATE - 1;
    base_from := base_to - ((p_scope ->> 'period_days')::INTEGER - 1);
  END IF;
  IF base_from > base_to OR base_to - base_from > 400 THEN
    PERFORM private.social_raise('invalid_period', 'Período de comparación inválido');
  END IF;
  base_scope := p_scope || jsonb_build_object(
    'from', base_from, 'to', base_to,
    'start_ts', (base_from::TIMESTAMP AT TIME ZONE (p_scope ->> 'timezone')),
    'end_ts', ((base_to + 1)::TIMESTAMP AT TIME ZONE (p_scope ->> 'timezone')),
    'period_days', base_to - base_from + 1,
    'period_incomplete', false
  );

  current_block := private.social_content_block(p_scope);
  base_block := private.social_content_block(base_scope);
  current_followers := private.social_followers_block(p_scope);
  base_followers := private.social_followers_block(base_scope);

  comparison := comparison || jsonb_build_object('posts_published', private.social_period_value(
    (current_block -> 'totals' ->> 'posts_published')::NUMERIC, (base_block -> 'totals' ->> 'posts_published')::NUMERIC));
  FOREACH metric_key IN ARRAY ARRAY['views', 'reach', 'likes', 'comments', 'shares', 'saves'] LOOP
    comparison := comparison || jsonb_build_object(metric_key, private.social_period_value(
      (current_block -> 'totals' -> 'metrics' -> metric_key ->> 'value')::NUMERIC,
      (base_block -> 'totals' -> 'metrics' -> metric_key ->> 'value')::NUMERIC
    ) || jsonb_build_object(
      'current_status', current_block -> 'totals' -> 'metrics' -> metric_key ->> 'status',
      'previous_status', base_block -> 'totals' -> 'metrics' -> metric_key ->> 'status'
    ));
  END LOOP;
  comparison := comparison || jsonb_build_object('engagement_rate_reach', private.social_period_value(
    (current_block -> 'totals' -> 'engagement_rate_reach' ->> 'value')::NUMERIC,
    (base_block -> 'totals' -> 'engagement_rate_reach' ->> 'value')::NUMERIC));
  comparison := comparison || jsonb_build_object('followers_change', private.social_period_value(
    (current_followers -> 'totals' ->> 'accumulated_change')::NUMERIC,
    (base_followers -> 'totals' ->> 'accumulated_change')::NUMERIC));

  -- Descomposición de interacciones (solo publicaciones elegibles).
  p1 := (current_block -> 'totals' -> 'engagement_rate_reach' ->> 'eligible_posts')::NUMERIC;
  p0 := (base_block -> 'totals' -> 'engagement_rate_reach' ->> 'eligible_posts')::NUMERIC;
  i1 := (current_block -> 'totals' -> 'engagement_rate_reach' ->> 'numerator_interactions')::NUMERIC;
  i0 := (base_block -> 'totals' -> 'engagement_rate_reach' ->> 'numerator_interactions')::NUMERIC;
  r1 := CASE WHEN p1 > 0 THEN i1 / p1 END;
  r0 := CASE WHEN p0 > 0 THEN i0 / p0 END;

  RETURN jsonb_build_object(
    'current_period', jsonb_build_object('from', p_scope ->> 'from', 'to', p_scope ->> 'to', 'incomplete', (p_scope ->> 'period_incomplete')::BOOLEAN),
    'previous_period', jsonb_build_object('from', base_from, 'to', base_to),
    'comparison', comparison,
    'interaction_decomposition', CASE WHEN r1 IS NOT NULL AND r0 IS NOT NULL THEN jsonb_build_object(
      'eligible_posts_current', p1,
      'eligible_posts_previous', p0,
      'interactions_per_post_current', round(r1, 2),
      'interactions_per_post_previous', round(r0, 2),
      'total_change', i1 - i0,
      'volume_effect', round((p1 - p0) * r0, 2),
      'rate_effect', round(p1 * (r1 - r0), 2),
      'formula', 'ΔI = (P₁−P₀)·r₀ + P₁·(r₁−r₀); r = interacciones por publicación elegible'
    ) ELSE jsonb_build_object('unavailable_reason', 'Sin publicaciones elegibles en alguno de los períodos') END,
    'current', jsonb_build_object('content', current_block, 'followers', current_followers),
    'previous', jsonb_build_object('content', base_block, 'followers', base_followers),
    'warnings', to_jsonb(ARRAY_REMOVE(ARRAY[
      CASE WHEN (p_scope ->> 'period_incomplete')::BOOLEAN THEN 'El período actual incluye el día en curso: está incompleto y los valores recientes siguen acumulando.' END,
      CASE WHEN COALESCE(p1, 0) < 5 OR COALESCE(p0, 0) < 5 THEN 'Muestra pequeña (menos de 5 publicaciones elegibles en algún período): tratar diferencias como indicios, no conclusiones.' END,
      'Las publicaciones recientes acumulan menos días de exposición que las antiguas; para comparar rendimiento usar ranking a igual edad.'
    ], NULL))
  );
END
$social_q_compare_periods$;
