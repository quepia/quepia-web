-- Archivar en lugar de borrar: el proyecto sale de las vistas y se puede restaurar.
-- archived_by no lleva FK a propósito: una segunda relación con sistema_users
-- volvería ambiguas las consultas que ya unen proyecto y usuario.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.sistema_projects
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS archived_by UUID;

COMMENT ON COLUMN public.sistema_projects.archived_at IS
  'Fecha de archivado. NULL = proyecto activo. Archivar no borra ni pausa nada.';
COMMENT ON COLUMN public.sistema_projects.archived_by IS
  'Usuario que archivó el proyecto (informativo, sin FK).';

-- Un proyecto con cobros no se puede borrar: antes el borrado se los llevaba.
ALTER TABLE public.accounting_client_payments
  DROP CONSTRAINT accounting_client_payments_project_id_fkey,
  ADD CONSTRAINT accounting_client_payments_project_id_fkey
    FOREIGN KEY (project_id) REFERENCES public.sistema_projects(id) ON DELETE RESTRICT;

NOTIFY pgrst, 'reload schema';
