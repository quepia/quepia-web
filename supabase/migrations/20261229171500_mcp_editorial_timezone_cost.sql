-- editorial_effective_timezone consultaba pg_timezone_names en cada llamada:
-- unos 54 ms en caliente y 800 ms en frío, porque Postgres relee todos los
-- archivos de zonas. Con 225 tarjetas el calendario superaba el corte de 8 s.
--
-- La zona ya se valida al guardarla (trigger validate_project_timezone) y las
-- demás llamadas pasan constantes, así que acá sólo hace falta el valor por
-- defecto.
CREATE OR REPLACE FUNCTION private.editorial_effective_timezone(p_tz TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SET search_path = ''
AS $function$
  SELECT COALESCE(NULLIF(BTRIM(p_tz), ''), 'America/Argentina/Cordoba');
$function$;

REVOKE ALL ON FUNCTION private.editorial_effective_timezone(TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
