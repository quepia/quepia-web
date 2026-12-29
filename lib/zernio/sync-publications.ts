import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ZernioApiError, zernioRequest } from "./client"

export const ACTIVE_STATUSES = ["preparing", "scheduled", "publishing", "partial"]
const STATUSES = new Set([...ACTIVE_STATUSES, "draft", "published", "failed", "cancelled"])
const COLUMNS = "id, zernio_post_id, status, updated_at, scheduled_for, task:sistema_tasks(titulo)"

type ProviderPost = {
  status?: string; content?: string; scheduledFor?: string; timezone?: string
  platforms?: Array<{ errorMessage?: string }>
}
export type VerifiablePublication = {
  id: string; zernio_post_id: string | null; status: string; updated_at: string; scheduled_for: string | null
  task?: { titulo: string } | Array<{ titulo: string }> | null
}

/**
 * Pregunta a Zernio por cada publicación y guarda lo que contesta. Si no se
 * puede verificar, el estado local no se toca: solo queda anotado el motivo.
 */
export async function verifyPublications(publications: VerifiablePublication[]) {
  const admin = createAdminClient()
  const verifiedIds: string[] = []
  const changes: Array<{ id: string; status: string; title: string }> = []
  let failed = 0
  const deadline = AbortSignal.timeout(40_000)
  const queue = publications.filter((publication) => publication.zernio_post_id)
  await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
    while (queue.length) {
      const publication = queue.shift()!
      try {
        const { post } = await zernioRequest<{ post?: ProviderPost }>(`/posts/${encodeURIComponent(publication.zernio_post_id!)}`, {
          signal: AbortSignal.any([deadline, AbortSignal.timeout(10_000)]),
        })
        if (!post?.status || !STATUSES.has(post.status)) throw new Error("Zernio devolvió un estado desconocido")
        const scheduled = post.scheduledFor ? new Date(post.scheduledFor) : null
        const nowIso = new Date().toISOString()
        const { data: updated, error } = await admin.from("sistema_zernio_publications").update({
          status: post.status,
          // Una fecha ilegible no puede borrar el horario que ya se conocía.
          scheduled_for: scheduled && Number.isNaN(scheduled.getTime()) ? publication.scheduled_for : scheduled?.toISOString() ?? null,
          ...(typeof post.content === "string" ? { content: post.content } : {}),
          ...(post.timezone ? { timezone: post.timezone } : {}),
          platform_results: post.platforms || [],
          error_message: post.platforms?.find((platform) => platform.errorMessage)?.errorMessage || null,
          last_verified_at: nowIso,
          last_sync_attempt_at: nowIso,
          last_sync_error: null,
          last_observation_source: "provider_sync",
          updated_at: nowIso,
        }).eq("id", publication.id).eq("updated_at", publication.updated_at).select("id")
        if (error) throw error
        // Otro proceso la actualizó mientras tanto: su dato es más nuevo que este.
        if (!updated?.length) continue
        verifiedIds.push(publication.id)
        if (post.status !== publication.status && ["published", "failed", "partial"].includes(post.status)) {
          const task = Array.isArray(publication.task) ? publication.task[0] : publication.task
          changes.push({ id: publication.id, status: post.status, title: task?.titulo || "Publicación" })
        }
      } catch (error) {
        failed++
        const reason = error instanceof ZernioApiError && error.status === 404
          ? "Zernio ya no tiene esta publicación"
          : error instanceof Error ? error.message : "Error al consultar Zernio"
        const { error: recordError } = await admin.rpc("social_record_publication_sync_failure", {
          p_publication_id: publication.id, p_error: reason,
        })
        if (recordError) console.error("[Zernio] No se pudo registrar la verificación fallida", publication.id)
      }
    }
  }))
  return { checked: publications.length, failed, verifiedIds, changes }
}

/** Verifica lo pendiente, salvo lo que ya se consultó hace menos de `minAgeMs`. */
export async function syncPendingPublications({ minAgeMs = 0 } = {}) {
  const { data, error } = await createAdminClient().from("sistema_zernio_publications")
    .select(COLUMNS)
    .in("status", ACTIVE_STATUSES).not("zernio_post_id", "is", null)
    .or(`last_sync_attempt_at.is.null,last_sync_attempt_at.lte.${new Date(Date.now() - minAgeMs).toISOString()}`)
    .order("last_sync_attempt_at", { ascending: true, nullsFirst: true }).limit(100)
  if (error) throw error
  return verifyPublications((data || []) as VerifiablePublication[])
}
