import { dispatchPublicationTelegramNotices } from "@/lib/zernio/publication-telegram"
import { after, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import {
  assetPreview,
  loadAssets,
  loadPublishTask,
  parsePublishInput,
  publishTaskToZernio,
} from "@/lib/zernio/publish-task"
import { ACTIVE_STATUSES, verifyPublications, type VerifiablePublication } from "@/lib/zernio/sync-publications"
import {
  apiErrorResponse,
  assertAdmin,
  assertProjectAccess,
  getProjectIntegration,
  getQuepiaSession,
  syncProjectAccounts,
  ZernioRouteError,
} from "@/lib/zernio/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function loadTaskContext(taskId: string) {
  const session = await getQuepiaSession()
  const task = await loadPublishTask(session.server, taskId)
  if (!task) throw new ZernioRouteError(404, "Tarea no encontrada o no autorizada")
  await assertProjectAccess(session, task.project_id)
  return { session, task }
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams
    const taskId = params.get("taskId")?.trim() || ""
    if (!taskId) return NextResponse.json({ error: "Falta taskId" }, { status: 400 })

    const { session, task } = await loadTaskContext(taskId)
    const integration = await getProjectIntegration(task.project_id)
    const loadPublications = async () => {
      const { data, error } = await createAdminClient()
        .from("sistema_zernio_publications")
        .select("id, zernio_post_id, content, scheduled_for, timezone, status, account_ids, asset_ids, platform_results, error_message, created_at, updated_at, last_verified_at")
        .eq("task_id", taskId)
        .order("created_at", { ascending: false })
        .limit(8)
      if (error) throw new ZernioRouteError(500, "No se pudieron cargar los envíos de esta tarea")
      return data || []
    }
    const active = (rows: Awaited<ReturnType<typeof loadPublications>>) =>
      rows.filter((row) => ACTIVE_STATUSES.includes(row.status)) as VerifiablePublication[]

    let syncError: string | null = null
    const [savedPublications, assets, accounts] = await Promise.all([
      loadPublications(),
      loadAssets(taskId),
      integration
        ? syncProjectAccounts(integration).catch((error): unknown[] => {
          syncError = apiErrorResponse(error).message
          return []
        })
        : [] as unknown[],
    ])
    let publications = savedPublications
    if (params.get("verify") === "1") {
      // Botón «Actualizar»: acá sí se espera la respuesta de Zernio.
      await verifyPublications(active(publications))
      publications = await loadPublications()
    } else {
      const stale = active(publications.filter((row) => !row.last_verified_at || Date.parse(row.last_verified_at) < Date.now() - 2 * 60_000))
      if (stale.length) after(async () => { await verifyPublications(stale) })
    }

    const assetsForPublishing = await Promise.all(assets.map(async (asset) => ({
      id: asset.id,
      name: asset.nombre,
      assetType: asset.asset_type,
      approvalStatus: asset.approval_status,
      currentVersion: asset.current_version,
      groupId: asset.group_id,
      groupOrder: asset.group_order,
      ...await assetPreview(asset),
    })))

    return NextResponse.json({
      configured: Boolean(integration),
      canPublish: session.isAdmin,
      task: {
        id: task.id,
        projectId: task.project_id,
        title: task.titulo,
        socialCopy: task.social_copy || "",
      },
      accounts,
      assets: assetsForPublishing,
      publications,
      syncError,
    })
  } catch (error) {
    const normalized = apiErrorResponse(error)
    return NextResponse.json({ error: normalized.message, details: normalized.details }, { status: normalized.status })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const requestId = typeof body?.requestId === "string" ? body.requestId : undefined
    if (requestId && !UUID.test(requestId)) return NextResponse.json({ error: "Pedido inválido" }, { status: 400 })
    const input = parsePublishInput({ ...(body || {}), requestId })
    if (!input.taskId) return NextResponse.json({ error: "Falta taskId" }, { status: 400 })

    const { session, task } = await loadTaskContext(input.taskId)
    assertAdmin(session)
    const result = await publishTaskToZernio({
      input,
      task,
      actorUserId: session.user.id,
      assetStatusClient: session.server,
    })

    after(async () => {
      try { await dispatchPublicationTelegramNotices() }
      catch (error) { console.error("[Zernio] Telegram pendiente", error instanceof Error ? error.message : "error") }
    })
    return NextResponse.json(result)
  } catch (error) {
    const normalized = apiErrorResponse(error)
    return NextResponse.json({ error: normalized.message, details: normalized.details }, { status: normalized.status })
  }
}
