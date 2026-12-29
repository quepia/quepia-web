import type { Annotation } from "@/types/sistema"

type Row = Record<string, unknown>

const text = (value: unknown) => typeof value === "string" ? value : ""
const percent = (value: unknown) => {
  const number = Number(value)
  return value !== null && value !== undefined && Number.isFinite(number) ? number : -1
}

/** Las dos RPC del portal usaron nombres distintos: el visor recibe siempre estos. */
export function normalizeAnnotation(raw: Row, versionId: string): Annotation {
  return {
    id: text(raw.id),
    asset_version_id: text(raw.asset_version_id) || versionId,
    author_id: null,
    author_name: text(raw.author_name) || "Cliente",
    // -1 es un comentario general, sin punto en la imagen.
    x_percent: percent(raw.x_percent ?? raw.x),
    y_percent: percent(raw.y_percent ?? raw.y),
    feedback_type: (text(raw.feedback_type) || "correction_minor") as Annotation["feedback_type"],
    contenido: text(raw.contenido ?? raw.content),
    resolved: raw.resolved === true,
    resolved_by: null,
    resolved_at: null,
    created_at: text(raw.created_at),
  }
}

/** Una carga a medias (sin versión o sin archivo) o retirada no llega al cliente. */
export function isDeliverable(asset: Row) {
  return Boolean(asset?.id && asset.current_version_id && (asset.storage_path || asset.file_url)) && asset.access_revoked !== true
}

const time = (value: unknown) => {
  const parsed = typeof value === "string" ? new Date(value).getTime() : NaN
  return Number.isFinite(parsed) ? parsed : 0
}

export function assetTimestamp(asset: Row) {
  return time(asset.version_created_at) || time(asset.asset_created_at)
}

export function compareNewestFirst(a: Row, b: Row) {
  return assetTimestamp(b) - assetTimestamp(a) || Number(b.version_number || 0) - Number(a.version_number || 0)
}
