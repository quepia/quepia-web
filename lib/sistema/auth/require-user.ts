import "server-only"
import { createClient } from "@/lib/sistema/supabase/server"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { isAuthorizedSistemaUser } from "@/lib/sistema/auth/authorization"
import { isDirectFirstPartySessionClaims, isVerifiedAdminSession } from "@/lib/mcp/session-boundary"
import { isSystemContext } from "@/lib/sistema/auth/system-context"

export class SistemaAccessError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 503, message: string) {
    super(message)
    this.name = "SistemaAccessError"
  }
}

export type SistemaSession = {
  server: Awaited<ReturnType<typeof createClient>>
  userId: string
  isAdmin: boolean
}

/** Exige una sesión web de un usuario habilitado. Nunca acepta un id recibido del cliente. */
export async function requireSistemaUser(): Promise<SistemaSession> {
  const server = await createClient()
  const [{ data: userData, error: userError }, { data: claimsData }] = await Promise.all([
    server.auth.getUser(),
    server.auth.getClaims(),
  ])
  if (userError || !userData.user) throw new SistemaAccessError(401, "Tu sesión venció. Volvé a iniciar sesión.")
  if (!isDirectFirstPartySessionClaims(claimsData?.claims)) {
    throw new SistemaAccessError(403, "Se requiere una sesión web de Quepia.")
  }

  const { data: profile, error } = await createAdminClient()
    .from("sistema_users")
    .select("id, email, role, is_authorized, is_active, deleted_at")
    .eq("id", userData.user.id)
    .maybeSingle()
  if (error) throw new SistemaAccessError(503, "No se pudo verificar tu acceso. Intentá de nuevo.")
  if (!isAuthorizedSistemaUser(userData.user, profile)) {
    throw new SistemaAccessError(403, "Tu usuario no está habilitado en Quepia.")
  }

  const isAdmin = profile?.role === "admin"
  if (isAdmin && !isVerifiedAdminSession(claimsData?.claims)) {
    throw new SistemaAccessError(403, "Verificá el doble factor para continuar.")
  }
  return { server, userId: userData.user.id, isAdmin }
}

/** El permiso lo resuelven las mismas funciones que usan las políticas de la base. */
export async function requireProjectAccess(
  session: SistemaSession,
  projectId: string,
  level: "read" | "write" | "manage",
) {
  const permission = {
    read: "sistema_can_access_project",
    write: "sistema_can_write_project",
    manage: "sistema_can_manage_project",
  }[level]
  const { data, error } = await session.server.rpc(permission, {
    p_project_id: projectId,
    p_user_id: session.userId,
  })
  if (error?.code === "22P02") throw new SistemaAccessError(400, "El proyecto no es válido.")
  if (error) throw new SistemaAccessError(503, "No se pudo verificar tu permiso. Intentá de nuevo.")
  if (data !== true) throw new SistemaAccessError(403, "No tenés permiso sobre este proyecto.")
}

/**
 * Para acciones que también dispara el servidor. Devuelve null solo cuando la
 * llamada viene de runAsSystem; en cualquier otro caso exige sesión.
 */
export async function requireUserOrSystem(): Promise<SistemaSession | null> {
  return isSystemContext() ? null : requireSistemaUser()
}

export function requireSystem() {
  if (!isSystemContext()) throw new SistemaAccessError(403, "Acción reservada al servidor.")
}

/** Los ids que llegan del navegador tienen que pertenecer a la tarea y al proyecto autorizados. */
export async function requireTaskAssets(projectId: string, taskId: string, assetIds: string[]) {
  const admin = createAdminClient()
  const ids = Array.from(new Set(assetIds.filter(Boolean)))
  const [{ data: task }, { data: assets }] = await Promise.all([
    admin.from("sistema_tasks").select("id").eq("id", taskId).eq("project_id", projectId).maybeSingle(),
    ids.length > 0
      ? admin.from("sistema_assets").select("id").in("id", ids).eq("task_id", taskId).eq("project_id", projectId)
      : Promise.resolve({ data: [] as { id: string }[] }),
  ])
  if (!task || (assets || []).length !== ids.length) {
    throw new SistemaAccessError(403, "Los archivos no pertenecen a esta tarea.")
  }
}
