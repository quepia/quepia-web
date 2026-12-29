import { NextResponse } from "next/server"
import { z } from "zod"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { attachMcpMedia, createMcpMediaUpload, MCP_VERSION_NOTE, removeMcpMedia } from "@/lib/zernio/mcp-media"
import { assetPreview, loadAssets, loadPublishTask } from "@/lib/zernio/publish-task"
import { verifyUploadLinkToken, type UploadLinkGrant } from "@/lib/zernio/upload-link"
import { apiErrorResponse, ZernioRouteError } from "@/lib/zernio/server"

// Lo que usa la página /subir/<token>. No hay sesión: el permiso es el token
// firmado que pidió un administrador desde el MCP, y solo alcanza para subir
// piezas a las tarjetas que nombra (y quitar las que se subieron así).
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_BODY_BYTES = 16 * 1024
const uuid = z.string().uuid()
const token = z.string().min(20).max(4096)

const requestSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("cards"), token }).strict(),
  z.object({
    op: z.literal("sign"),
    token,
    task_id: uuid,
    filename: z.string().min(1).max(200),
    content_type: z.string().min(3).max(100),
    size_bytes: z.number().int().positive(),
  }).strict(),
  z.object({
    op: z.literal("attach"),
    token,
    task_id: uuid,
    upload_path: z.string().min(1).max(512),
    name: z.string().min(1).max(120).optional(),
  }).strict(),
  z.object({ op: z.literal("remove"), token, task_id: uuid, asset_id: uuid }).strict(),
])

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

async function grantedTask(grant: UploadLinkGrant, taskId: string) {
  if (!grant.taskIds.includes(taskId)) throw new ZernioRouteError(403, "Este enlace no habilita esa tarjeta")
  const task = await loadPublishTask(createAdminClient(), taskId)
  if (!task) throw new ZernioRouteError(404, "La tarjeta ya no existe")
  return task
}

async function listCards(grant: UploadLinkGrant) {
  const admin = createAdminClient()
  const cards = []
  let projectName: string | null = null
  for (const taskId of grant.taskIds) {
    const task = await loadPublishTask(admin, taskId)
    if (!task) continue
    if (projectName === null) {
      const { data } = await admin.from("sistema_projects").select("nombre").eq("id", task.project_id).maybeSingle()
      projectName = (data?.nombre as string | undefined) || ""
    }
    const assets = await loadAssets(task.id)
    // Solo se ofrecen para quitar las piezas que entraron por el MCP o este enlace.
    const { data: own } = await admin.from("sistema_assets").select("id").eq("task_id", task.id).eq("descripcion", MCP_VERSION_NOTE)
    const ownIds = new Set((own || []).map((row) => row.id as string))
    cards.push({
      task_id: task.id,
      title: task.titulo,
      task_type: task.task_type,
      assets: await Promise.all(assets.map(async (asset) => {
        const preview = await assetPreview(asset)
        return {
          id: asset.id,
          name: asset.nombre,
          file_type: preview.fileType,
          preview_url: preview.previewUrl && /^https:/i.test(preview.previewUrl) ? preview.previewUrl : null,
          removable: ownIds.has(asset.id) && asset.approval_status !== "published",
        }
      })),
    })
  }
  return { project: projectName || "", expires_at: new Date(grant.expiresAt * 1000).toISOString(), cards }
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json") {
    return json({ ok: false, error: "La solicitud requiere JSON." }, 415)
  }
  const raw = await request.text().catch(() => "")
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return json({ ok: false, error: "La solicitud es demasiado grande." }, 413)
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return json({ ok: false, error: "El JSON no es válido." }, 400)
  }
  const parsed = requestSchema.safeParse(body)
  if (!parsed.success) return json({ ok: false, error: "Solicitud inválida." }, 400)
  const input = parsed.data

  const grant = verifyUploadLinkToken(input.token)
  if (!grant) return json({ ok: false, error: "El enlace venció o no es válido. Pedile uno nuevo a Claude." }, 401)

  try {
    switch (input.op) {
      case "cards":
        return json({ ok: true, data: await listCards(grant) })
      case "sign": {
        const upload = await createMcpMediaUpload(
          await grantedTask(grant, input.task_id),
          // Por este enlace cada video entra solo, es decir, como Reel.
          { ...input, as_reel: input.content_type.startsWith("video/") },
        )
        return json({ ok: true, data: { upload_url: upload.upload_url, upload_path: upload.upload_path, headers: upload.headers } })
      }
      case "attach": {
        const task = await grantedTask(grant, input.task_id)
        const result = await attachMcpMedia({
          task,
          actorUserId: grant.actorUserId,
          items: [{ upload_path: input.upload_path, name: input.name }],
        })
        return json({ ok: true, data: { asset_id: result.assets[0]?.id ?? null } })
      }
      case "remove":
        return json({ ok: true, data: await removeMcpMedia(await grantedTask(grant, input.task_id), input.asset_id) })
    }
  } catch (error) {
    const normalized = apiErrorResponse(error)
    if (normalized.status >= 500) console.error("[upload-link]", input.op, normalized.status, normalized.message)
    return json({ ok: false, error: normalized.message }, normalized.status >= 400 && normalized.status < 600 ? normalized.status : 502)
  }
}
