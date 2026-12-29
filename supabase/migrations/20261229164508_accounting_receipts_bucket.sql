-- Comprobantes de gastos: bucket privado, solo para administradores.
-- `accounting_expenses.receipt_url` guarda la ruta dentro del bucket y la app
-- la abre con un enlace firmado de pocos minutos.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'accounting',
  'accounting',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- La condición sobre client_id deja afuera los tokens OAuth del MCP, igual que
-- en las tablas de contabilidad.
CREATE POLICY accounting_receipts_admin_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'accounting'
    AND ((SELECT auth.jwt()) ->> 'client_id') IS NULL
    AND (SELECT public.sistema_is_admin((SELECT auth.uid())))
  );

CREATE POLICY accounting_receipts_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'accounting'
    AND ((SELECT auth.jwt()) ->> 'client_id') IS NULL
    AND (SELECT public.sistema_is_admin((SELECT auth.uid())))
  );

CREATE POLICY accounting_receipts_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'accounting'
    AND ((SELECT auth.jwt()) ->> 'client_id') IS NULL
    AND (SELECT public.sistema_is_admin((SELECT auth.uid())))
  );
