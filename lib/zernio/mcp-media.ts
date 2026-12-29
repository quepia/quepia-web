import "server-only"

import crypto from "node:crypto"
import path from "node:path"
import { ASSET_BUCKET, sanitizeFilename } from "@/lib/sistema/assets-storage"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { downloadPublicFile } from "@/lib/zernio/public-download"
import { isInstagramVideoType, ZERNIO_REEL_MAX_SOURCE_BYTES } from "@/lib/zernio/publishing-rules"
import { ZernioRouteError } from "@/lib/zernio/server"
import { APPROVABLE_ASSET_STATUSES, type PublishTaskRow } from "@/lib/zernio/publish-task"

// Medios que llegan desde el MCP: archivos locales subidos con una URL firmada
// (Claude Code) o videos/imágenes generados por IA en una URL pública.

export const MCP_MEDIA_MAX_BYTES = ZERNIO_REEL_MAX_SOURCE_BYTES
export const MCP_UPLOAD_URL_TTL_SECONDS = 60 * 60 * 2
// Marca de las versiones creadas por el MCP: solo esas se pueden quitar desde él.
export const MCP_VERSION_NOTE = "Subido desde el MCP de Quepia"

const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-m4v": ".m4v",
}

const EXTENSION_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/x-m4v",
}

export type AttachMediaItem = {
  source_url?: string
  upload_path?: string
  name?: string
}

function assertAllowedType(contentType: string) {
  const normalized = contentType.split(";", 1)[0].trim().toLowerCase()
  if (!ALLOWED_TYPES[normalized]) {
    throw new ZernioRouteError(415, `Formato no compatible: ${normalized || "desconocido"}. Usá MP4, MOV, WEBM, M4V, JPG, PNG o WEBP.`)
  }
  return normalized
}

/** Un Reel en WEBM o M4V se rechazaba recién al publicar: se corta al subirlo. */
function assertReelFormat(contentType: string) {
  if (contentType.startsWith("video/") && !isInstagramVideoType(contentType)) {
    throw new ZernioRouteError(415, `Un Reel tiene que ser MP4 o MOV (H.264) y este video es ${contentType}. Convertilo antes de subirlo.`)
  }
}

function formatWarnings(contentTypes: string[]) {
  return contentTypes.some((type) => type.startsWith("video/") && !isInstagramVideoType(type))
    ? ["Los videos WEBM y M4V quedan guardados en la tarjeta, pero Instagram no los acepta (ni en Reel, ni en historia, ni en carrusel). Para publicarlos ahí, subilos en MP4 o MOV."]
    : []
}

function mcpPrefix(task: PublishTaskRow) {
  return `${task.project_id}/${task.id}/mcp/`
}

function storagePathFor(task: PublishTaskRow, filename: string, contentType: string) {
  const parsed = path.parse(filename || "")
  const base = sanitizeFilename(parsed.name).slice(0, 80) || "pieza"
  return `${mcpPrefix(task)}${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${base}${ALLOWED_TYPES[contentType]}`
}

export async function createMcpMediaUpload(task: PublishTaskRow, input: {
  filename: string
  content_type: string
  size_bytes: number
  as_reel?: boolean
}) {
  const contentType = assertAllowedType(input.content_type)
  if (input.as_reel) assertReelFormat(contentType)
  const warnings = formatWarnings([contentType])
  if (!Number.isInteger(input.size_bytes) || input.size_bytes <= 0 || input.size_bytes > MCP_MEDIA_MAX_BYTES) {
    throw new ZernioRouteError(413, "El archivo debe pesar menos de 250 MB")
  }
  const storagePath = storagePathFor(task, input.filename, contentType)
  const admin = createAdminClient()
  const { data, error } = await admin.storage.from(ASSET_BUCKET).createSignedUploadUrl(storagePath)
  if (error || !data?.signedUrl) {
    throw new ZernioRouteError(500, error?.message || "No se pudo preparar la subida")
  }
  return {
    upload_url: data.signedUrl,
    upload_path: storagePath,
    method: "PUT",
    headers: { "Content-Type": contentType, "x-upsert": "false" },
    expires_in_seconds: MCP_UPLOAD_URL_TTL_SECONDS,
    curl: `curl -sS -X PUT -H "Content-Type: ${contentType}" --data-binary @<archivo-local> "<upload_url>"`,
    next_step: "After the PUT succeeds, call social_attach_media with this upload_path.",
    ...(warnings.length ? { warnings } : {}),
  }
}

// --- Importación desde URL pública (la defensa SSRF está en public-download) ---

async function downloadPublicMedia(raw: string, checkFormat: (contentType: string) => void) {
  const { bytes, contentType, url } = await downloadPublicFile(raw, {
    maxBytes: MCP_MEDIA_MAX_BYTES,
    // Algunos CDNs devuelven application/octet-stream: se acepta la extensión.
    inspect: (declared, finalUrl) => {
      const contentType = assertAllowedType(
        ALLOWED_TYPES[declared] ? declared : EXTENSION_TYPES[path.extname(finalUrl.pathname).toLowerCase()] || declared,
      )
      checkFormat(contentType)
      return contentType
    },
  })
  return { bytes, contentType, filename: path.basename(url.pathname) || "pieza" }
}

// --- Alta del asset en la tarjeta ------------------------------------------

async function verifyUploadedObject(task: PublishTaskRow, uploadPath: string) {
  if (!uploadPath.startsWith(mcpPrefix(task)) || uploadPath.includes("..")) {
    throw new ZernioRouteError(403, "La subida no pertenece a esta tarjeta")
  }
  const admin = createAdminClient()
  const directory = path.posix.dirname(uploadPath)
  const name = path.posix.basename(uploadPath)
  const { data, error } = await admin.storage.from(ASSET_BUCKET).list(directory, { search: name, limit: 5 })
  if (error) throw new ZernioRouteError(500, error.message)
  const object = (data || []).find((entry) => entry.name === name)
  if (!object) throw new ZernioRouteError(404, "Todavía no se subió el archivo a esa ruta. Hacé el PUT primero.")
  const metadata = (object.metadata || {}) as Record<string, unknown>
  const size = Number(metadata.size || 0)
  const declaredType = String(metadata.mimetype || "")
  const contentType = assertAllowedType(
    ALLOWED_TYPES[declaredType] ? declaredType : EXTENSION_TYPES[path.extname(name).toLowerCase()] || declaredType,
  )
  if (size > MCP_MEDIA_MAX_BYTES) throw new ZernioRouteError(413, "El archivo supera 250 MB")
  return { storagePath: uploadPath, contentType, size, filename: name }
}

export async function attachMcpMedia(params: {
  task: PublishTaskRow
  actorUserId: string
  items: AttachMediaItem[]
  assetType?: "single" | "reel" | "carousel"
  name?: string
}) {
  const { task, actorUserId, items } = params
  if (!items.length || items.length > 10) throw new ZernioRouteError(400, "Enviá entre 1 y 10 archivos")
  const admin = createAdminClient()
  // Un único video sin tipo indicado entra como Reel.
  const becomesReel = params.assetType === "reel" || (!params.assetType && items.length === 1)
  const checkFormat = (contentType: string) => { if (becomesReel) assertReelFormat(contentType) }

  const stored: Array<{ storagePath: string; contentType: string; size: number; filename: string; name?: string }> = []
  const createdPaths: string[] = []
  try {
    for (const item of items) {
      if (Boolean(item.source_url) === Boolean(item.upload_path)) {
        throw new ZernioRouteError(400, "Cada archivo necesita source_url o upload_path, no ambos")
      }
      if (item.upload_path) {
        const uploaded = await verifyUploadedObject(task, item.upload_path)
        checkFormat(uploaded.contentType)
        stored.push({ ...uploaded, name: item.name })
        continue
      }
      const downloaded = await downloadPublicMedia(item.source_url!, checkFormat)
      const storagePath = storagePathFor(task, downloaded.filename, downloaded.contentType)
      const { error } = await admin.storage.from(ASSET_BUCKET).upload(storagePath, downloaded.bytes, {
        contentType: downloaded.contentType,
        upsert: false,
      })
      if (error) throw new ZernioRouteError(500, `No se pudo guardar el archivo: ${error.message}`)
      createdPaths.push(storagePath)
      stored.push({
        storagePath,
        contentType: downloaded.contentType,
        size: downloaded.bytes.byteLength,
        filename: downloaded.filename,
        name: item.name,
      })
    }

    const videos = stored.filter((file) => file.contentType.startsWith("video/")).length
    const assetType = params.assetType
      || (stored.length > 1 ? "carousel" : videos === 1 ? "reel" : "single")
    if (assetType === "reel" && (stored.length !== 1 || videos !== 1)) {
      throw new ZernioRouteError(400, "Un Reel lleva exactamente un video")
    }
    if (assetType === "single" && stored.length !== 1) {
      throw new ZernioRouteError(400, "Para varios archivos usá asset_type carousel")
    }
    const groupId = assetType === "carousel" ? crypto.randomUUID() : null

    const assets = []
    for (const [index, file] of stored.entries()) {
      const baseName = (file.name || params.name || path.parse(file.filename).name || task.titulo).slice(0, 120)
      const nombre = stored.length > 1 && !file.name ? `${baseName} ${index + 1}` : baseName
      const { data: asset, error: assetError } = await admin
        .from("sistema_assets")
        .insert({
          task_id: task.id,
          project_id: task.project_id,
          nombre,
          descripcion: MCP_VERSION_NOTE,
          asset_type: assetType,
          group_id: groupId,
          group_order: index,
          current_version: 1,
          created_by: actorUserId,
        })
        .select("id, nombre, asset_type, approval_status, group_id, group_order")
        .single()
      if (assetError || !asset) throw new ZernioRouteError(500, assetError?.message || "No se pudo crear el asset")

      const { error: versionError } = await admin.from("sistema_asset_versions").insert({
        asset_id: asset.id,
        version_number: 1,
        file_url: file.storagePath,
        storage_path: file.storagePath,
        file_type: file.contentType,
        file_size: file.size || null,
        original_filename: file.filename,
        notes: MCP_VERSION_NOTE,
        uploaded_by: actorUserId,
      })
      if (versionError) {
        await admin.from("sistema_assets").delete().eq("id", asset.id)
        throw new ZernioRouteError(500, versionError.message)
      }
      assets.push({ ...asset, file_type: file.contentType, file_size: file.size })
    }
    const warnings = formatWarnings(stored.map((file) => file.contentType))
    return { assets, asset_type: assetType, group_id: groupId, ...(warnings.length ? { warnings } : {}) }
  } catch (error) {
    if (createdPaths.length) await admin.storage.from(ASSET_BUCKET).remove(createdPaths)
    throw error
  }
}

/**
 * Quita un asset que subió el MCP y todavía no se usó: sin publicaciones
 * activas ni publicadas que lo incluyan. Nunca toca piezas cargadas por una
 * persona.
 */
export async function removeMcpMedia(task: PublishTaskRow, assetId: string) {
  const admin = createAdminClient()
  const { data: asset, error } = await admin
    .from("sistema_assets")
    .select("id, task_id, approval_status, versions:sistema_asset_versions(id, notes, storage_path)")
    .eq("id", assetId)
    .maybeSingle()
  if (error) throw new ZernioRouteError(500, error.message)
  if (!asset || asset.task_id !== task.id) throw new ZernioRouteError(404, "Asset no encontrado en esta tarjeta")
  const versions = (asset.versions || []) as Array<{ id: string; notes: string | null; storage_path: string | null }>
  if (!versions.length || versions.some((version) => version.notes !== MCP_VERSION_NOTE)) {
    throw new ZernioRouteError(403, "Solo se pueden quitar desde el MCP las piezas que subió el MCP")
  }
  if (asset.approval_status === "published") {
    throw new ZernioRouteError(409, "La pieza ya se publicó y no se puede quitar")
  }
  const { data: publications, error: publicationsError } = await admin
    .from("sistema_zernio_publications")
    .select("id, status")
    .eq("task_id", task.id)
    .contains("asset_ids", [assetId])
    .in("status", ["preparing", "draft", "scheduled", "publishing", "published", "partial"])
  if (publicationsError) throw new ZernioRouteError(500, publicationsError.message)
  if (publications?.length) {
    throw new ZernioRouteError(409, "La pieza está en una publicación vigente. Cancelala o editala antes de quitarla.")
  }
  const paths = versions.map((version) => version.storage_path).filter((value): value is string => Boolean(value))
  const { error: deleteError } = await admin.from("sistema_assets").delete().eq("id", assetId)
  if (deleteError) throw new ZernioRouteError(500, deleteError.message)
  if (paths.length) await admin.storage.from(ASSET_BUCKET).remove(paths)
  return { removed_asset_id: assetId }
}

// --- Aprobación al publicar -------------------------------------------------

/**
 * El administrador confirmó en la conversación que estas piezas son las
 * finales: se marcan como aprobadas para que la historia se pueda programar
 * sin pasar por el panel. Las que tienen cambios pedidos no se tocan: alguien
 * dijo que había algo para corregir y eso se resuelve mirando la pieza.
 */
export async function approveMcpAssets(task: PublishTaskRow, assetIds: string[]) {
  const ids = Array.from(new Set(assetIds))
  if (!ids.length) return { approved_asset_ids: [] as string[] }
  const admin = createAdminClient()
  const { data: assets, error } = await admin
    .from("sistema_assets")
    .select("id, nombre, approval_status")
    .eq("task_id", task.id)
    .in("id", ids)
  if (error) throw new ZernioRouteError(500, error.message)
  const blocked = (assets || []).filter((asset) => asset.approval_status === "changes_requested")
  if (blocked.length) {
    throw new ZernioRouteError(
      422,
      `${blocked.map((asset) => `"${asset.nombre}"`).join(", ")} tiene cambios pedidos. Subí la versión corregida o resolvelo en el panel antes de publicar.`,
    )
  }
  const pending = (assets || []).filter((asset) => APPROVABLE_ASSET_STATUSES.includes(asset.approval_status)).map((asset) => asset.id)
  if (!pending.length) return { approved_asset_ids: [] as string[] }
  const { data: updated, error: updateError } = await admin
    .from("sistema_assets")
    .update({ approval_status: "approved_final" })
    .eq("task_id", task.id)
    .in("id", pending)
    .in("approval_status", APPROVABLE_ASSET_STATUSES)
    .select("id")
  if (updateError) throw new ZernioRouteError(500, `No se pudieron aprobar las piezas: ${updateError.message}`)
  return { approved_asset_ids: (updated || []).map((asset) => asset.id as string) }
}
