import "server-only"
import { createAdminClient } from "@/lib/sistema/supabase/admin"

type AccessRow = { id: string; project_id: string; nombre: string | null; can_view_tasks: boolean | null; expires_at: string | null }

function isLive(expiresAt: string | null | undefined) {
  return !expiresAt || new Date(expiresAt).getTime() > Date.now()
}

/** Resuelve el enlace o la sesión de un cliente. Los vencidos no dan acceso. */
export async function resolveClientToken(token: string) {
  const admin = createAdminClient()
  const columns = "id, project_id, nombre, can_view_tasks, expires_at"
  const toAccess = (row: AccessRow) => ({
    client_access_id: row.id,
    project_id: row.project_id,
    nombre: row.nombre,
    can_view_tasks: row.can_view_tasks === true,
  })

  const { data: direct } = await admin
    .from("sistema_client_access").select(columns).eq("access_token", token).maybeSingle<AccessRow>()
  if (direct) return isLive(direct.expires_at) ? toAccess(direct) : null
  if (token.length !== 36) return null

  const { data: session } = await admin
    .from("sistema_client_sessions").select("client_access_id, expires_at").eq("id", token).maybeSingle()
  if (!session?.client_access_id || !isLive(session.expires_at)) return null

  const { data: access } = await admin
    .from("sistema_client_access").select(columns).eq("id", session.client_access_id).maybeSingle<AccessRow>()
  return access && isLive(access.expires_at) ? toAccess(access) : null
}

/** Ver, descargar, comentar o decidir sobre archivos exige además permiso para ver tareas. */
export async function resolveClientAssetToken(token: string) {
  const access = await resolveClientToken(token)
  return access?.can_view_tasks ? access : null
}
