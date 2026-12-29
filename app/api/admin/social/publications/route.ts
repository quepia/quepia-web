import { adminRoute, readJson } from "@/lib/social/server"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ACTIVE_STATUSES, syncPendingPublications } from "@/lib/zernio/sync-publications"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 60

// Lo que se verificó hace menos de esto no se vuelve a consultar por detrás.
const BACKGROUND_MIN_AGE_MS = 2 * 60_000

/** Lista lo guardado en la base, sin esperar a Zernio. Cada fila dice cuándo se verificó. */
export const GET = adminRoute(async ({ request }) => {
  const params = new URL(request.url).searchParams
  const page = Math.floor(Math.max(0, Math.min(10000, Number(params.get("page")) || 0)))
  const status = params.get("status") || ""
  const account = params.get("account") || ""
  const search = (params.get("search") || "").replace(/[^\p{L}\p{N} @_-]/gu, "").slice(0, 120).trim()
  const admin = createAdminClient()
  const [accounts, tasks, projects, oldest, failing] = await Promise.all([
    admin.from("sistema_zernio_accounts").select("zernio_account_id, username, display_name, platform"),
    search ? admin.from("sistema_tasks").select("id").ilike("titulo", `%${search}%`).limit(500) : { data: [], error: null },
    search ? admin.from("sistema_projects").select("id").ilike("nombre", `%${search}%`).limit(500) : { data: [], error: null },
    admin.from("sistema_zernio_publications").select("last_verified_at").in("status", ACTIVE_STATUSES)
      .order("last_verified_at", { ascending: true, nullsFirst: true }).limit(1),
    admin.from("sistema_zernio_publications").select("id", { count: "exact", head: true })
      .in("status", ACTIVE_STATUSES).not("last_sync_error", "is", null),
  ])
  for (const result of [accounts, tasks, projects, oldest, failing]) if (result.error) throw result.error

  let query = admin.from("sistema_zernio_publications")
    .select("id, zernio_post_id, project_id, task_id, content, scheduled_for, timezone, status, account_ids, platform_results, error_message, created_at, updated_at, last_verified_at, last_sync_error, task:sistema_tasks(titulo, task_type), project:sistema_projects(nombre)", { count: "exact" })
  if (status) query = query.eq("status", status)
  if (account) query = query.contains("account_ids", [account])
  if (search) {
    const clauses = [`content.ilike.%${search}%`]
    if (tasks.data?.length) clauses.push(`task_id.in.(${tasks.data.map((task) => task.id).join(",")})`)
    if (projects.data?.length) clauses.push(`project_id.in.(${projects.data.map((project) => project.id).join(",")})`)
    for (const item of accounts.data || []) {
      if (`${item.username || ""} ${item.display_name || ""}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) {
        // Provider identifiers are escaped for PostgREST array literals.
        clauses.push(`account_ids.cs.${JSON.stringify([item.zernio_account_id]).replace("[", "{").replace("]", "}")}`)
      }
    }
    query = query.or(clauses.join(","))
  }
  const publications = await (status === "scheduled"
    ? query.order("scheduled_for", { ascending: true, nullsFirst: false })
    : query.order("created_at", { ascending: false }))
    .order("id", { ascending: true }).range(page * 100, page * 100 + 99)
  if (publications.error) throw publications.error
  return {
    publications: publications.data, accounts: accounts.data, total: publications.count, page,
    verification: { oldest: oldest.data?.[0]?.last_verified_at ?? null, pending: Boolean(oldest.data?.length), failing: failing.count ?? 0 },
  }
})

/** Verifica con Zernio lo que está pendiente. `force` ignora lo consultado recién. */
export const POST = adminRoute(async ({ request }) => {
  const { force } = await readJson(request)
  const { checked, failed, changes } = await syncPendingPublications({ minAgeMs: force === true ? 0 : BACKGROUND_MIN_AGE_MS })
  return { checked, failed, changes }
})
