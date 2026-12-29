import "server-only"

import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ZernioApiError, zernioRequest } from "@/lib/zernio/client"
import {
  isDefiniteRejection,
  isUnconfirmed,
  resolveUnconfirmedPublication,
  type UnconfirmedPublication,
} from "@/lib/zernio/reconcile-publication"
import { ZernioRouteError } from "@/lib/zernio/server"

// Acciones sobre una publicación ya creada, compartidas por el panel web y
// el MCP. La autorización (admin) la resuelve quien llama.

export const PUBLICATION_COLUMNS =
  "id, project_id, task_id, zernio_post_id, content, scheduled_for, timezone, status, account_ids, asset_ids, platform_results, error_message, created_at, updated_at, request_fingerprint, submitted_at"

export type PublicationRecord = {
  id: string
  project_id: string
  task_id: string
  zernio_post_id: string | null
  content: string | null
  scheduled_for: string | null
  timezone: string | null
  status: string
  account_ids: string[]
  asset_ids: string[]
  platform_results: unknown
  error_message: string | null
  created_at: string
  updated_at?: string | null
  request_fingerprint: string | null
  submitted_at: string | null
}

export function postState(post: Record<string, unknown>, fallback: string) {
  const status = typeof post.status === "string" ? post.status : fallback
  const platforms = Array.isArray(post.platforms) ? post.platforms : []
  const errorMessage = platforms
    .map((platform) => platform && typeof platform === "object" ? (platform as Record<string, unknown>).errorMessage : null)
    .find((value): value is string => typeof value === "string" && Boolean(value)) || null
  return { status, platforms, errorMessage }
}

export async function loadPublicationRecord(publicationId: string, options: { requireZernioPost?: boolean } = {}) {
  const admin = createAdminClient()
  const { data: publication, error } = await admin
    .from("sistema_zernio_publications")
    .select(PUBLICATION_COLUMNS)
    .eq("id", publicationId)
    .maybeSingle()
  if (error) throw new ZernioRouteError(500, error.message)
  if (!publication) throw new ZernioRouteError(404, "Publicación no encontrada")
  const record = publication as PublicationRecord
  if (options.requireZernioPost !== false && !record.zernio_post_id) {
    throw new ZernioRouteError(409, "La publicación todavía no tiene un identificador de Zernio")
  }
  return record
}

const STILL_UNCONFIRMED = "Zernio todavía no confirmó si recibió esta publicación. Esperá unos minutos y volvé a intentarlo; no la crees de nuevo."

/** Averigua en Zernio qué pasó con un envío a medias, sin volver a enviarlo. */
async function confirmWithZernio(publication: PublicationRecord): Promise<PublicationRecord> {
  if (!isUnconfirmed(publication)) return publication
  const resolved = await resolveUnconfirmedPublication(publication as UnconfirmedPublication)
  if (resolved.outcome === "pending") {
    throw new ZernioRouteError(409, STILL_UNCONFIRMED, { publication_id: publication.id, outcome: "unconfirmed" })
  }
  return resolved.outcome === "found"
    ? { ...publication, zernio_post_id: resolved.zernioPostId, status: resolved.status, platform_results: resolved.platformResults }
    : { ...publication, status: "failed" }
}

async function markCancelled(publication: PublicationRecord, options: { onlyIfNotSubmitted?: boolean } = {}) {
  let update = createAdminClient()
    .from("sistema_zernio_publications")
    .update({ status: "cancelled", error_message: null, updated_at: new Date().toISOString() })
    .eq("id", publication.id)
  if (options.onlyIfNotSubmitted) update = update.eq("status", "preparing").is("submitted_at", null)
  const { data, error } = await update.select("id")
  if (error) throw new ZernioRouteError(500, error.message)
  return Boolean(data?.length)
}

export async function cancelPublication(record: PublicationRecord) {
  let publication = record
  if (isUnconfirmed(publication)) {
    // Todavía no se llamó a Zernio: cancelarla acá impide que salga, porque el
    // envío exige que siga en «preparing».
    if (publication.request_fingerprint && !publication.submitted_at
      && await markCancelled(publication, { onlyIfNotSubmitted: true })) {
      return { ...publication, status: "cancelled", error_message: null }
    }
    publication = await confirmWithZernio(await loadPublicationRecord(publication.id, { requireZernioPost: false }))
    if (!publication.zernio_post_id && publication.status === "failed") {
      await markCancelled(publication)
      return { ...publication, status: "cancelled", error_message: null }
    }
  }
  if (!["draft", "scheduled"].includes(publication.status)) {
    throw new ZernioRouteError(409, "Solo se pueden cancelar borradores o publicaciones programadas")
  }
  if (!publication.zernio_post_id) {
    throw new ZernioRouteError(409, "La publicación todavía no tiene un identificador de Zernio")
  }
  try {
    await zernioRequest(`/posts/${encodeURIComponent(publication.zernio_post_id)}`, { method: "DELETE" })
  } catch (error) {
    // Ya no está en Zernio: no va a salir, que es lo que se pidió.
    if (!(error instanceof ZernioApiError && error.status === 404)) throw error
  }
  await markCancelled(publication)
  return { ...publication, status: "cancelled", error_message: null }
}

export async function retryPublication(record: PublicationRecord) {
  const publication = await confirmWithZernio(record)
  // Se había enviado bien: no hay nada que reintentar.
  if (isUnconfirmed(record) && publication.zernio_post_id && !["failed", "partial"].includes(publication.status)) {
    return { id: publication.id, ...postState({ status: publication.status, platforms: publication.platform_results }, publication.status) }
  }
  if (!["failed", "partial"].includes(publication.status)) {
    throw new ZernioRouteError(409, "Solo se pueden reintentar publicaciones fallidas o parciales")
  }
  if (!publication.zernio_post_id) {
    throw new ZernioRouteError(409, "La publicación nunca llegó a Zernio: creala de nuevo con otra clave")
  }
  const admin = createAdminClient()
  // Reserva: dos clics (o dos personas) no pueden reintentar a la vez y publicar doble.
  const { data: reserved, error: reserveError } = await admin
    .from("sistema_zernio_publications")
    .update({ status: "publishing", updated_at: new Date().toISOString() })
    .eq("id", publication.id)
    .in("status", ["failed", "partial"])
    .select("id")
  if (reserveError) throw new ZernioRouteError(500, reserveError.message)
  if (!reserved?.length) throw new ZernioRouteError(409, "Esta publicación ya se está reintentando. Esperá el resultado.")
  let response: { post?: Record<string, unknown> }
  try {
    response = await zernioRequest<{ post?: Record<string, unknown> }>(
      `/posts/${encodeURIComponent(publication.zernio_post_id)}/retry`,
      { method: "POST" },
    )
  } catch (error) {
    // Rechazo seguro: vuelve a como estaba. Ante la duda queda «Publicando» y la
    // verificación automática le pregunta a Zernio qué pasó.
    if (isDefiniteRejection(error)) {
      await admin.from("sistema_zernio_publications")
        .update({ status: publication.status, updated_at: new Date().toISOString() })
        .eq("id", publication.id).eq("status", "publishing")
    }
    throw error
  }
  const state = postState(response.post || {}, "publishing")
  const { error } = await admin
    .from("sistema_zernio_publications")
    .update({
      status: state.status,
      platform_results: state.platforms,
      error_message: state.errorMessage,
      updated_at: new Date().toISOString(),
    })
    .eq("id", publication.id)
  if (error) throw new ZernioRouteError(500, error.message)
  if (state.status === "published" && publication.asset_ids.length > 0) {
    await admin
      .from("sistema_assets")
      .update({ approval_status: "published" })
      .in("id", publication.asset_ids)
  }
  return { id: publication.id, ...state }
}
