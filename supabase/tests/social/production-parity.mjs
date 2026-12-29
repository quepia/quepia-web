// Lleva el arnés PGlite a lo que hay de verdad en producción: triggers del
// tablero, claves foráneas y ciclo de vida de las operaciones directas. Todo se
// extrae de las migraciones reales para que no se separe del código.
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const migrationsDir = join(resolve(import.meta.dirname, "../../.."), "supabase/migrations")
const read = (name) => readFileSync(join(migrationsDir, name), "utf8")

/** Devuelve la definición completa de una función dentro de una migración. */
export function extractFunction(file, qualifiedName) {
  const source = read(file)
  const start = source.search(new RegExp(`CREATE OR REPLACE FUNCTION ${qualifiedName.replace(".", "\\.")}\\s*\\(`, "i"))
  if (start < 0) throw new Error(`${file} no define ${qualifiedName}`)
  const tag = source.slice(start).match(/AS\s+(\$[A-Za-z0-9_]*\$)/i)
  const bodyStart = start + tag.index + tag[0].length
  const bodyEnd = source.indexOf(tag[1], bodyStart)
  const end = source.indexOf(";", bodyEnd + tag[1].length)
  return source.slice(start, end + 1)
}

const DIRECT_WRITES = "20260727163000_mcp_direct_accounting_writes.sql"

// Se ejecuta antes de las migraciones editoriales.
export async function applyBoardBaseline(db) {
  await db.exec(`
    DROP TRIGGER IF EXISTS trg_test_sistema_tasks_updated_at ON public.sistema_tasks;
    ${extractFunction("001_sistema_tables.sql", "update_updated_at_column")}
    CREATE TRIGGER update_sistema_tasks_updated_at BEFORE UPDATE ON public.sistema_tasks
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
    ALTER TABLE public.sistema_projects ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();
    CREATE TRIGGER update_sistema_projects_updated_at BEFORE UPDATE ON public.sistema_projects
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
    ALTER TABLE public.sistema_comments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();
    CREATE TRIGGER update_sistema_comments_updated_at BEFORE UPDATE ON public.sistema_comments
      FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

    CREATE OR REPLACE FUNCTION public.add_owner_as_member() RETURNS TRIGGER
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
    BEGIN
      IF NEW.owner_id IS NOT NULL THEN
        INSERT INTO public.sistema_project_members (project_id, user_id, role)
        SELECT NEW.id, NEW.owner_id, 'owner'
        WHERE NOT EXISTS (
          SELECT 1 FROM public.sistema_project_members
          WHERE project_id = NEW.id AND user_id = NEW.owner_id
        );
      END IF;
      RETURN NEW;
    END; $$;
    CREATE TRIGGER add_owner_as_member_trigger AFTER INSERT ON public.sistema_projects
      FOR EACH ROW EXECUTE FUNCTION public.add_owner_as_member();

    ALTER TABLE public.sistema_projects ADD COLUMN IF NOT EXISTS parent_id UUID;
    ALTER TABLE public.sistema_projects ADD CONSTRAINT sistema_projects_parent_id_fkey
      FOREIGN KEY (parent_id) REFERENCES public.sistema_projects(id) ON DELETE CASCADE;
    ALTER TABLE public.sistema_tasks ADD CONSTRAINT sistema_tasks_parent_task_id_fkey
      FOREIGN KEY (parent_task_id) REFERENCES public.sistema_tasks(id) ON DELETE SET NULL;

    CREATE TABLE IF NOT EXISTS public.sistema_client_notification_schedules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE,
      task_id UUID REFERENCES public.sistema_tasks(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS public.sistema_favorites (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES public.sistema_projects(id) ON DELETE CASCADE
    );
  `)
  await db.exec(read("073_unify_task_deadlines_and_digest.sql").split("create index")[0])
  await db.exec(read("071_enforce_task_column_project_match.sql"))
}

// Se ejecuta antes de las migraciones: reemplaza los stubs por el código real.
export async function applyDirectOperationFunctions(db) {
  for (const name of [
    "private.mcp_optional_text",
    "private.mcp_direct_operation_view",
    "private.mcp_direct_operation_open",
    "private.mcp_direct_operation_commit",
    "private.mcp_direct_operation_fail",
  ]) {
    await db.exec(extractFunction(DIRECT_WRITES, name))
  }
}
