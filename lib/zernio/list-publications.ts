import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ZernioApiError, zernioRequest } from "./client"
import { isUnconfirmed, resolveUnconfirmedPublication, UNCONFIRMED_COLUMNS, type UnconfirmedPublication } from "./reconcile-publication"

// Listado de publicaciones para social_list_publications (MCP) y vistas web.
//
// Orden obligatorio: primero se refrescan desde Zernio TODAS las publicaciones
// pendientes dentro del alcance pedido (proyecto, tarjeta, publicación, ventana)
// y recién después se aplica el filtro de estados. Si se filtrara antes, un post
// que figuraba "scheduled" y Zernio ya publicó quedaría afuera de una consulta
// por "published".
//
// Este módulo solo LEE de Zernio (GET /posts/:id). Nunca crea, programa,
// reintenta ni cancela publicaciones.

export const LIST_PUBLICATION_COLUMNS =
  "id, project_id, task_id, zernio_post_id, content, scheduled_for, timezone, status, account_ids, asset_ids, platform_results, error_message, created_at, updated_at"

export const SYNCABLE_PUBLICATION_STATUSES = ["preparing", "scheduled", "publishing", "partial"] as const
const KNOWN_STATUSES = new Set<string>([
  ...SYNCABLE_PUBLICATION_STATUSES,
  "draft",
  "published",
  "failed",
  "cancelled",
])
const SYNC_LIMIT = 50
const SYNC_CONCURRENCY = 5
const SYNC_TIMEOUT_MS = 10_000

export type ListPublicationsInput = {
  project_id: string
  task_id?: string
  publication_id?: string
  statuses?: string[]
  from?: string
  to?: string
  limit?: number
}

export type PublicationListRow = {
  id: string
  project_id: string
  task_id: string | null
  zernio_post_id: string | null
  content: string | null
  scheduled_for: string | null
  timezone: string | null
  status: string
  account_ids: string[] | null
  asset_ids: string[] | null
  platform_results: unknown
  error_message: string | null
  created_at: string
  updated_at: string
}

export type PublicationTargetRow = {
  task_id: string
  publication_id: string | null
  platform: string
  provider_account_id: string | null
  replication_mode: string
  is_active_attempt: boolean | null
  status: string
  evidence_type: string | null
  unverifiable_reason: string | null
  public_url: string | null
  platform_post_id: string | null
  published_at: string | null
  error_message: string | null
  last_verified_at: string | null
}

export type SyncOutcome = "verified" | "sync_failed" | "provider_not_found" | "superseded" | "unconfirmed"

export type DestinationStatus = "unscheduled" | "scheduled" | "published" | "failed" | "unverifiable" | "cancelled"

const STATUS_LABELS: Record<DestinationStatus, string> = {
  unscheduled: "sin programar",
  scheduled: "programado",
  published: "publicado",
  failed: "fallido",
  unverifiable: "sin verificar",
  cancelled: "cancelado",
}

export type PublicationDestination = {
  platform: string | null
  account_id: string | null
  origin: "zernio" | "meta_native_crosspost" | "external_manual"
  verification_status: DestinationStatus
  verification_label: string
  provider_post_id: string | null
  public_url: string | null
  scheduled_for: string | null
  published_at: string | null
  error_message: string | null
  reason: string | null
  last_verified_at: string | null
}

type ProviderPlatform = {
  platform?: string
  accountId?: string | { _id?: string; id?: string }
  status?: string
  platformPostId?: string
  platformPostUrl?: string
  publishedAt?: string
  errorMessage?: string
}

type ProviderPost = {
  status?: string
  scheduledFor?: string
  timezone?: string
  platforms?: ProviderPlatform[]
}

type Admin = ReturnType<typeof createAdminClient>

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function providerAccountId(value: ProviderPlatform["accountId"]) {
  if (typeof value === "string") return text(value)
  if (value && typeof value === "object") return text(value._id) || text(value.id)
  return null
}

function platformResults(value: unknown): ProviderPlatform[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object") as ProviderPlatform[] : []
}

function destination(
  base: Omit<PublicationDestination, "verification_label">,
): PublicationDestination {
  return { ...base, verification_label: STATUS_LABELS[base.verification_status] }
}

/**
 * Estado por destino (cuenta + red) de una publicación. Solo el resultado del
 * proveedor con ID o URL del post, o una vinculación explícita, confirma
 * "publicado". Una réplica nativa de Meta (Instagram → Facebook) fuera de
 * Zernio queda "sin verificar" salvo evidencia explícita.
 */
export function publicationDestinations(
  publication: PublicationListRow,
  targets: PublicationTargetRow[],
  sync: SyncOutcome | undefined,
): PublicationDestination[] {
  const results = platformResults(publication.platform_results)
  const accountIds = Array.isArray(publication.account_ids) ? publication.account_ids : []
  const syncUnavailable = sync === "sync_failed" || sync === "provider_not_found"
  const destinations: PublicationDestination[] = []

  const knownAccounts = new Set<string>()
  const ids = accountIds.length ? accountIds : results.map((result) => providerAccountId(result.accountId) || "")
  for (const accountId of ids) {
    if (accountId) knownAccounts.add(accountId)
    const result = results.find((item) => providerAccountId(item.accountId) === accountId)
      || (accountIds.length ? undefined : results.find((item) => !providerAccountId(item.accountId)))
    const target = targets.find((item) => item.publication_id === publication.id && item.provider_account_id === accountId)
    const resultStatus = text(result?.status)?.toLowerCase() || null
    const providerPostId = text(result?.platformPostId)
    const publicUrl = text(result?.platformPostUrl)
    const common = {
      platform: text(result?.platform) || target?.platform || null,
      account_id: accountId || null,
      origin: "zernio" as const,
      provider_post_id: providerPostId,
      public_url: publicUrl,
      scheduled_for: publication.scheduled_for,
      published_at: text(result?.publishedAt),
      error_message: null as string | null,
      last_verified_at: target?.last_verified_at ?? null,
    }

    if (resultStatus === "published") {
      destinations.push(destination(providerPostId || publicUrl
        ? { ...common, verification_status: "published", reason: null }
        : { ...common, verification_status: "unverifiable", reason: "published_without_provider_evidence" }))
      continue
    }
    if (resultStatus === "failed") {
      destinations.push(destination({
        ...common,
        verification_status: "failed",
        error_message: text(result?.errorMessage) || publication.error_message,
        reason: null,
      }))
      continue
    }
    if (publication.status === "cancelled") {
      destinations.push(destination({ ...common, verification_status: "cancelled", reason: null }))
      continue
    }
    // Un envío sin confirmar no es «sin programar»: puede haber salido.
    if (isUnconfirmed(publication) && (sync === "unconfirmed" || syncUnavailable)) {
      destinations.push(destination({ ...common, verification_status: "unverifiable", reason: "send_not_confirmed" }))
      continue
    }
    if (publication.status === "draft" || (publication.status === "preparing" && !publication.zernio_post_id)) {
      destinations.push(destination({ ...common, verification_status: "unscheduled", reason: null }))
      continue
    }
    if (syncUnavailable) {
      destinations.push(destination({
        ...common,
        verification_status: "unverifiable",
        reason: sync === "provider_not_found" ? "provider_post_not_found" : "provider_sync_failed",
      }))
      continue
    }
    if (publication.status === "scheduled" && publication.zernio_post_id) {
      destinations.push(destination({ ...common, verification_status: "scheduled", reason: null }))
      continue
    }
    destinations.push(destination({
      ...common,
      verification_status: "unverifiable",
      reason: publication.status === "failed" ? "failed_without_platform_result" : "no_provider_result_for_account",
    }))
  }

  // Destinos fuera de Zernio declarados en la tarjeta (réplica nativa de Meta o
  // carga manual). Zernio no informa su resultado: solo una vinculación
  // explícita los confirma.
  for (const target of targets) {
    if (target.task_id !== publication.task_id) continue
    if (target.replication_mode === "zernio") continue
    if (target.is_active_attempt === false) continue
    if (target.provider_account_id && knownAccounts.has(target.provider_account_id)) continue
    if (target.publication_id && target.publication_id !== publication.id) continue
    const explicitEvidence = target.evidence_type === "explicit_link" || target.evidence_type === "provider_analytics_link"
    const confirmed = explicitEvidence && (target.status === "published" || target.status === "failed")
    const origin = target.replication_mode === "meta_native_crosspost" ? "meta_native_crosspost" : "external_manual"
    destinations.push(destination({
      platform: target.platform,
      account_id: target.provider_account_id,
      origin,
      verification_status: confirmed ? target.status as DestinationStatus : "unverifiable",
      provider_post_id: confirmed ? target.platform_post_id : null,
      public_url: confirmed ? target.public_url : null,
      scheduled_for: null,
      published_at: confirmed ? target.published_at : null,
      error_message: confirmed ? target.error_message : null,
      reason: confirmed
        ? null
        : target.unverifiable_reason
          || (origin === "meta_native_crosspost"
            ? "facebook_replication_not_verifiable_in_provider"
            : "external_destination_without_evidence"),
      last_verified_at: confirmed ? target.last_verified_at : null,
    }))
  }

  return destinations
}

// Vista mínima del query builder de Supabase: evita la instanciación de tipos
// profunda de PostgREST al encadenar filtros opcionales.
type FilterQuery = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> & {
  eq(column: string, value: unknown): FilterQuery
  gte(column: string, value: unknown): FilterQuery
  lte(column: string, value: unknown): FilterQuery
  in(column: string, values: readonly unknown[]): FilterQuery
  not(column: string, operator: string, value: unknown): FilterQuery
  order(column: string, options?: { ascending?: boolean }): FilterQuery
  limit(count: number): FilterQuery
}

function scopedPublications(admin: Admin, columns: string, input: ListPublicationsInput): FilterQuery {
  let scoped = (admin.from("sistema_zernio_publications").select(columns) as unknown as FilterQuery)
    .eq("project_id", input.project_id)
  if (input.task_id) scoped = scoped.eq("task_id", input.task_id)
  if (input.publication_id) scoped = scoped.eq("id", input.publication_id)
  if (input.from) scoped = scoped.gte("scheduled_for", input.from)
  if (input.to) scoped = scoped.lte("scheduled_for", input.to)
  return scoped
}

function isMissingColumn(error: { code?: string; message?: string } | null) {
  return Boolean(error && (error.code === "PGRST204" || error.code === "42703" || /column/i.test(error.message || "")))
}

async function refreshOne(
  admin: Admin,
  row: { id: string; zernio_post_id: string; status: string; updated_at: string },
  deadline: AbortSignal,
): Promise<SyncOutcome> {
  let post: ProviderPost
  try {
    const response = await zernioRequest<{ post?: ProviderPost }>(
      `/posts/${encodeURIComponent(row.zernio_post_id)}`,
      { signal: AbortSignal.any([deadline, AbortSignal.timeout(SYNC_TIMEOUT_MS)]) },
    )
    post = response.post || {}
  } catch (error) {
    if (error instanceof ZernioApiError && error.status === 404) return "provider_not_found"
    console.warn("[Zernio] No se pudo refrescar la publicación", row.id, error instanceof Error ? error.message : error)
    return "sync_failed"
  }

  const status = text(post.status)?.toLowerCase()
  if (!status || !KNOWN_STATUSES.has(status)) return "sync_failed"
  const platforms = Array.isArray(post.platforms) ? post.platforms : []
  const nowIso = new Date().toISOString()
  const base: Record<string, unknown> = {
    status,
    platform_results: platforms,
    error_message: platforms.find((platform) => text(platform?.errorMessage))?.errorMessage || null,
    updated_at: nowIso,
  }
  if (post.scheduledFor && !Number.isNaN(Date.parse(post.scheduledFor))) {
    base.scheduled_for = new Date(post.scheduledFor).toISOString()
  }
  if (post.timezone) base.timezone = post.timezone
  const evidence = {
    last_verified_at: nowIso,
    last_sync_attempt_at: nowIso,
    last_sync_error: null,
    last_observation_source: "provider_sync",
  }

  // Guarda optimista: si un webhook u otra sincronización actualizó la fila
  // mientras consultábamos a Zernio, no se pisa ese estado más reciente.
  const write = (values: Record<string, unknown>) => admin
    .from("sistema_zernio_publications")
    .update(values)
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id")
  let { data, error } = await write({ ...base, ...evidence })
  // Compatibilidad con bases donde todavía no se aplicó la migración editorial.
  if (isMissingColumn(error)) ({ data, error } = await write(base))
  if (error) {
    console.warn("[Zernio] No se pudo guardar el refresco", row.id, error.message)
    return "sync_failed"
  }
  return data?.length ? "verified" : "superseded"
}

async function refreshPending(admin: Admin, input: ListPublicationsInput) {
  const outcomes = new Map<string, SyncOutcome>()
  const { data, error } = await scopedPublications(admin, "id, zernio_post_id, status, updated_at", input)
    .in("status", [...SYNCABLE_PUBLICATION_STATUSES])
    .not("zernio_post_id", "is", null)
    .order("updated_at", { ascending: true })
    .limit(SYNC_LIMIT)
  if (error) throw new Error(error.message)

  const queue = [...((data || []) as Array<{ id: string; zernio_post_id: string; status: string; updated_at: string }>)]
  const deadline = AbortSignal.timeout(40_000)
  await Promise.all(Array.from({ length: Math.min(SYNC_CONCURRENCY, queue.length) }, async () => {
    while (queue.length) {
      const row = queue.shift()!
      outcomes.set(row.id, await refreshOne(admin, row, deadline))
    }
  }))
  return outcomes
}

/**
 * Envíos que quedaron «preparing» sin identificador: se le pregunta a Zernio si
 * los tiene. Tampoco acá se envía nada; si Zernio no responde, quedan igual.
 */
async function settleUnconfirmed(admin: Admin, input: ListPublicationsInput, outcomes: Map<string, SyncOutcome>) {
  const { data, error } = await scopedPublications(admin, UNCONFIRMED_COLUMNS, input)
    .eq("status", "preparing")
    .limit(SYNC_LIMIT)
  if (error) throw new Error(error.message)
  await Promise.all(((data || []) as UnconfirmedPublication[]).filter(isUnconfirmed).slice(0, SYNC_CONCURRENCY).map(async (row) => {
    try {
      const { outcome } = await resolveUnconfirmedPublication(row)
      outcomes.set(row.id, outcome === "pending" ? "unconfirmed" : "verified")
    } catch (error) {
      console.warn("[Zernio] Envío sin confirmar", row.id, error instanceof Error ? error.message : "error")
      outcomes.set(row.id, "sync_failed")
    }
  }))
}

async function loadTargets(admin: Admin, rows: PublicationListRow[]) {
  const taskIds = [...new Set(rows.map((row) => row.task_id).filter((id): id is string => Boolean(id)))]
  if (!taskIds.length) return { targets: [] as PublicationTargetRow[], available: true }
  const { data, error } = await admin
    .from("sistema_task_publication_targets")
    .select("task_id, publication_id, platform, provider_account_id, replication_mode, is_active_attempt, status, evidence_type, unverifiable_reason, public_url, platform_post_id, published_at, error_message, last_verified_at")
    .in("task_id", taskIds)
  // Sin la tabla (migración no aplicada) la cobertura de destinos externos es
  // desconocida: se informa así, nunca como publicada ni fallida.
  if (error) return { targets: [] as PublicationTargetRow[], available: false }
  return { targets: (data || []) as PublicationTargetRow[], available: true }
}

export async function listProjectPublications(input: ListPublicationsInput) {
  const admin = createAdminClient()

  // 1. Refrescar desde Zernio todo lo pendiente del alcance, sin filtrar estados.
  const outcomes = await refreshPending(admin, input)
  await settleUnconfirmed(admin, input, outcomes)

  // 2. Recién ahora aplicar el filtro de estados sobre los datos refrescados.
  let query = scopedPublications(admin, LIST_PUBLICATION_COLUMNS, input)
  if (input.statuses?.length) query = query.in("status", input.statuses)
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(input.limit ?? 25)
  if (error) throw new Error(error.message)
  const rows = (data || []) as unknown as PublicationListRow[]

  // 3. Estado por destino, incluidos destinos fuera de Zernio declarados en la tarjeta.
  const { targets, available } = await loadTargets(admin, rows)
  const syncFailed = [...outcomes.values()].filter((value) => value === "sync_failed" || value === "provider_not_found").length

  return {
    publications: rows.map((row) => ({
      ...row,
      sync_outcome: outcomes.get(row.id) ?? "not_needed",
      destinations: publicationDestinations(row, targets, outcomes.get(row.id)),
    })),
    sync: {
      checked: outcomes.size,
      failed: syncFailed,
      external_destinations_coverage: available ? "available" : "desconocido",
    },
  }
}
