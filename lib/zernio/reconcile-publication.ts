import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ZernioApiError, zernioRequest } from "@/lib/zernio/client"
import { ZernioRouteError } from "@/lib/zernio/server"

// Salida segura para las publicaciones que quedaron «preparing» sin
// identificador de Zernio (el proceso se cortó o la respuesta se perdió).
//
// Regla: este módulo NUNCA envía un post. Solo pregunta a Zernio si ya lo tiene
// (cada envío lleva externalId = id local) y, según la respuesta, adopta ese
// post o da el envío por no realizado.

/** Más que el límite de ejecución del servidor (300 s): pasado esto, nadie sigue enviando. */
export const UNCONFIRMED_GRACE_MS = 10 * 60 * 1000

export const UNCONFIRMED_COLUMNS =
  "id, status, zernio_post_id, request_fingerprint, submitted_at, created_at"

export type UnconfirmedPublication = {
  id: string
  status: string
  zernio_post_id: string | null
  request_fingerprint: string | null
  submitted_at: string | null
  created_at: string
}

export type UnconfirmedOutcome =
  | { outcome: "found"; zernioPostId: string; status: string; platformResults: unknown[] }
  | { outcome: "pending" }
  | { outcome: "not_sent" }

const KNOWN_STATUSES = new Set(["draft", "scheduled", "publishing", "published", "partial", "failed", "cancelled"])

export function isUnconfirmed(row: { status: string; zernio_post_id: string | null }) {
  return row.status === "preparing" && !row.zernio_post_id
}

/** ¿El error garantiza que Zernio no creó el post? Ante la duda, no. */
export function isDefiniteRejection(error: unknown) {
  if (!(error instanceof ZernioApiError)) return false
  if (error.status < 400 || error.status >= 500 || error.status === 408) return false
  if (error.status === 409) {
    const nested = error.payload?.error
    const code = error.payload?.code
      ?? (nested && typeof nested === "object" ? (nested as Record<string, unknown>).code : null)
    // Zernio todavía está procesando el envío original con esta misma clave.
    return code !== "idempotency_conflict"
  }
  return true
}

/** Busca en Zernio el post de una publicación local. Lanza si no puede saberlo. */
async function findZernioPost(publicationId: string) {
  const response = await zernioRequest<{ posts?: Array<Record<string, unknown>> }>(
    `/posts?externalId=${encodeURIComponent(publicationId)}&limit=10`,
    { signal: AbortSignal.timeout(15_000) },
  )
  if (!Array.isArray(response?.posts)) {
    throw new ZernioRouteError(502, "Zernio no respondió si recibió la publicación")
  }
  // Se vuelve a comprobar: Zernio ignora los filtros que no reconoce.
  return response.posts.find((post) => {
    const metadata = post.metadata && typeof post.metadata === "object" ? post.metadata as Record<string, unknown> : null
    return post.externalId === publicationId || metadata?.localPublicationId === publicationId
  }) || null
}

export async function resolveUnconfirmedPublication(
  row: UnconfirmedPublication,
  now = Date.now(),
): Promise<UnconfirmedOutcome> {
  const admin = createAdminClient()
  const settledAt = Date.parse(row.submitted_at || row.created_at) + UNCONFIRMED_GRACE_MS
  // Sin marca de envío nunca se llamó a Zernio. Las filas sin huella son
  // anteriores a esa marca: de esas no se puede afirmar nada sin preguntar.
  const neverSubmitted = Boolean(row.request_fingerprint) && !row.submitted_at

  if (!neverSubmitted) {
    const post = await findZernioPost(row.id)
    const zernioPostId = typeof post?._id === "string" ? post._id : null
    if (post && zernioPostId) {
      const status = typeof post.status === "string" && KNOWN_STATUSES.has(post.status) ? post.status : "publishing"
      const platformResults = Array.isArray(post.platforms) ? post.platforms : []
      const scheduledFor = typeof post.scheduledFor === "string" && !Number.isNaN(Date.parse(post.scheduledFor))
        ? new Date(post.scheduledFor).toISOString()
        : null
      const { error } = await admin
        .from("sistema_zernio_publications")
        .update({
          zernio_post_id: zernioPostId,
          status,
          platform_results: platformResults,
          ...(scheduledFor && status === "scheduled" ? { scheduled_for: scheduledFor } : {}),
          error_message: null,
          updated_at: new Date(now).toISOString(),
        })
        .eq("id", row.id)
      if (error) throw new ZernioRouteError(500, error.message)
      return { outcome: "found", zernioPostId, status, platformResults }
    }
  }

  if (now < settledAt) return { outcome: "pending" }
  let close = admin
    .from("sistema_zernio_publications")
    .update({
      status: "failed",
      error_message: "El envío se interrumpió y Zernio no recibió la publicación",
      updated_at: new Date(now).toISOString(),
    })
    .eq("id", row.id)
    .eq("status", "preparing")
    .is("zernio_post_id", null)
  if (neverSubmitted) close = close.is("submitted_at", null)
  const { data: closed, error } = await close.select("id")
  if (error) throw new ZernioRouteError(500, error.message)
  return closed?.length ? { outcome: "not_sent" } : { outcome: "pending" }
}
