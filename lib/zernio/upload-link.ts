import crypto from "node:crypto"

// Enlace de subida: una página de Quepia donde la persona arrastra las piezas
// de una o varias tarjetas desde su navegador. Existe porque el chat de
// claude.ai no puede hacer el PUT al almacenamiento (su sandbox no tiene red)
// y nadie debería tener que tocar una allowlist para subir una historia.
//
// El token va firmado y lleva adentro qué tarjetas habilita, quién lo pidió y
// hasta cuándo sirve: no hace falta sesión ni una tabla nueva.

export const UPLOAD_LINK_TTL_SECONDS = 60 * 60 * 24
export const UPLOAD_LINK_MAX_TASKS = 20

const VERSION = "v1"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type UploadLinkGrant = {
  taskIds: string[]
  actorUserId: string
  expiresAt: number
}

function signingKey() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new Error("Falta la clave del servidor para firmar el enlace de subida")
  // Clave derivada: la del servicio nunca firma nada directamente.
  return crypto.createHmac("sha256", secret).update("quepia:mcp-upload-link:v1").digest()
}

function sign(payload: string) {
  return crypto.createHmac("sha256", signingKey()).update(`${VERSION}.${payload}`).digest("base64url")
}

export function createUploadLinkToken(input: {
  taskIds: string[]
  actorUserId: string
  now?: number
  ttlSeconds?: number
}) {
  const taskIds = Array.from(new Set(input.taskIds))
  if (!taskIds.length || taskIds.length > UPLOAD_LINK_MAX_TASKS || taskIds.some((id) => !UUID.test(id))) {
    throw new Error(`El enlace admite entre 1 y ${UPLOAD_LINK_MAX_TASKS} tarjetas`)
  }
  if (!UUID.test(input.actorUserId)) throw new Error("Usuario inválido")
  const expiresAt = Math.floor((input.now ?? Date.now()) / 1000) + (input.ttlSeconds ?? UPLOAD_LINK_TTL_SECONDS)
  const payload = Buffer.from(JSON.stringify({ t: taskIds, u: input.actorUserId, e: expiresAt })).toString("base64url")
  return { token: `${VERSION}.${payload}.${sign(payload)}`, expiresAt }
}

/** Devuelve el permiso del enlace, o null si está vencido, roto o alterado. */
export function verifyUploadLinkToken(token: string, now = Date.now()): UploadLinkGrant | null {
  if (typeof token !== "string" || token.length > 4096) return null
  const [version, payload, signature, ...rest] = token.split(".")
  if (version !== VERSION || !payload || !signature || rest.length) return null
  const expected = Buffer.from(sign(payload))
  const received = Buffer.from(signature)
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { t?: unknown; u?: unknown; e?: unknown }
    if (!Array.isArray(data.t) || !data.t.length || data.t.length > UPLOAD_LINK_MAX_TASKS) return null
    if (!data.t.every((id) => typeof id === "string" && UUID.test(id))) return null
    if (typeof data.u !== "string" || !UUID.test(data.u)) return null
    if (typeof data.e !== "number" || data.e * 1000 <= now) return null
    return { taskIds: data.t as string[], actorUserId: data.u, expiresAt: data.e }
  } catch {
    return null
  }
}
