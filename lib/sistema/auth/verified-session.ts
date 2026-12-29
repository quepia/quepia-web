import { isDirectFirstPartySessionClaims } from "@/lib/mcp/session-boundary"
import type { SupabaseClient, User } from "@supabase/supabase-js"

type ProfileResult<T> = { data: T | null; error: { code?: string; message: string } | null }

export type VerifiedSession<T> = {
  /** Usuario confirmado por el servidor de Auth. Null si la sesión venció o fue revocada. */
  user: User | null
  /** Claims del JWT con la firma verificada. */
  claims: unknown
  /** Sesión web directa: excluye los tokens emitidos a clientes OAuth. */
  isDirect: boolean
  profile: ProfileResult<T> | null
}

/**
 * Verifica la sesión en un solo viaje a Supabase: la firma del JWT se comprueba
 * localmente y con ese id se piden a la vez el usuario y su perfil. El perfil
 * es provisorio hasta que Auth confirma al mismo usuario; si no coincide, se
 * descarta. Quien llama sigue decidiendo sobre OAuth, usuario activo y MFA.
 */
export async function readVerifiedSession<T>(
  auth: Pick<SupabaseClient["auth"], "getClaims" | "getUser">,
  loadProfile?: ((userId: string) => PromiseLike<ProfileResult<T>>) | null,
): Promise<VerifiedSession<T>> {
  const { data: claimsData } = await auth.getClaims()
  const claims = claimsData?.claims ?? null
  const claimsUserId = isDirectFirstPartySessionClaims(claims) && typeof claims?.sub === "string" ? claims.sub : null

  const [{ data, error }, profile] = await Promise.all([
    auth.getUser(),
    claimsUserId && loadProfile ? loadProfile(claimsUserId) : null,
  ])
  const user = error ? null : data.user
  const isDirect = Boolean(user && claimsUserId === user.id)
  return { user, claims, isDirect, profile: isDirect ? profile : null }
}
