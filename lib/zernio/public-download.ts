import { lookup as dnsLookup } from "node:dns/promises"
import https from "node:https"
import net from "node:net"
import type { IncomingMessage } from "node:http"
import { ZernioRouteError } from "@/lib/zernio/server"

// Descarga de archivos desde una URL pública elegida por quien usa el MCP, con
// defensa contra SSRF. Dos reglas que no hay que romper:
//  1. Las listas IPv4 e IPv6 van separadas. En un mismo net.BlockList, una
//     regla sobre ::ffff:0:0/96 coincide con TODAS las IPv4.
//  2. La conexión usa la misma dirección que se comprobó (sin una segunda
//     consulta DNS que pueda devolver otra cosa).

const BLOCKED_V4 = new net.BlockList()
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED_V4.addSubnet(address, prefix, "ipv4")

// En IPv6 solo 2000::/3 es Internet pública; de ahí se excluyen los rangos
// especiales y los que llevan una IPv4 adentro (Teredo, 6to4).
const GLOBAL_V6 = new net.BlockList()
GLOBAL_V6.addSubnet("2000::", 3, "ipv6")
const BLOCKED_V6 = new net.BlockList()
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) BLOCKED_V6.addSubnet(address, prefix, "ipv6")

/** Devuelve la IPv4 si la dirección es una IPv4 escrita como IPv6 (::ffff:a.b.c.d). */
function mappedIpv4(address: string) {
  let canonical: string
  try {
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  } catch {
    return null
  }
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical)
  if (!match) return null
  const high = parseInt(match[1], 16)
  const low = parseInt(match[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join(".")
}

export function isPublicAddress(address: string) {
  const version = net.isIP(address)
  if (version === 4) return !BLOCKED_V4.check(address, "ipv4")
  // Una dirección con zona (fe80::1%en0) siempre es local.
  if (version !== 6 || address.includes("%")) return false
  const ipv4 = mappedIpv4(address)
  if (ipv4) return !BLOCKED_V4.check(ipv4, "ipv4")
  return GLOBAL_V6.check(address, "ipv6") && !BLOCKED_V6.check(address, "ipv6")
}

export type ResolvedAddress = { address: string; family: number }

export type DownloadTransport = {
  resolve: (host: string) => Promise<ResolvedAddress[]>
  get: (url: URL, addresses: ResolvedAddress[], signal: AbortSignal) => Promise<IncomingMessage>
}

/** GET que solo puede conectarse a las direcciones ya comprobadas. */
export function pinnedGet(
  url: URL,
  addresses: ResolvedAddress[],
  signal: AbortSignal,
  options: https.RequestOptions = {},
) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = https.get(url, {
      ...options,
      agent: false,
      signal,
      headers: { Accept: "*/*", "Accept-Encoding": "identity", "User-Agent": "Mozilla/5.0 (compatible; MediaFetcher/1.0)" },
      lookup: (_host, lookupOptions, callback) => {
        if (lookupOptions.all) callback(null, addresses)
        else callback(null, addresses[0].address, addresses[0].family)
      },
    }, resolve)
    request.on("error", reject)
  })
}

const DEFAULT_TRANSPORT: DownloadTransport = {
  resolve: (host) => dnsLookup(host, { all: true }),
  get: pinnedGet,
}

export async function resolvePublicHttpsUrl(raw: string, transport: Pick<DownloadTransport, "resolve"> = DEFAULT_TRANSPORT) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new ZernioRouteError(400, "La URL del archivo no es válida")
  }
  if (url.protocol !== "https:") throw new ZernioRouteError(400, "La URL del archivo debe ser https")
  if (url.username || url.password) throw new ZernioRouteError(400, "La URL no puede incluir credenciales")
  if (url.port && url.port !== "443") throw new ZernioRouteError(400, "La URL debe usar el puerto 443")
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const addresses = net.isIP(host)
    ? [{ address: host, family: net.isIP(host) }]
    : await transport.resolve(host).catch(() => [])
  if (!addresses.length) throw new ZernioRouteError(400, "No se pudo resolver el servidor del archivo")
  // Alcanza con una dirección interna para rechazar: así no se puede mezclar
  // una pública y una privada en la misma respuesta DNS.
  if (addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new ZernioRouteError(400, "La URL apunta a una red privada")
  }
  return { url, addresses }
}

const MAX_REDIRECTS = 4

/** Descarga completa, comprobando de nuevo el destino en cada redirección. */
export async function downloadPublicFile(raw: string, options: {
  maxBytes: number
  timeoutMs?: number
  // Se llama antes de bajar el cuerpo: sirve para rechazar por formato.
  inspect?: (contentType: string, url: URL) => string
}, transport: DownloadTransport = DEFAULT_TRANSPORT) {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 120_000)
  const tooLarge = () => new ZernioRouteError(413, `El archivo supera ${Math.floor(options.maxBytes / 1024 / 1024)} MB`)
  let response: IncomingMessage | null = null
  try {
    let target = await resolvePublicHttpsUrl(raw, transport)
    for (let redirects = 0; ; redirects += 1) {
      response = await transport.get(target.url, target.addresses, signal)
      const status = response.statusCode || 0
      const location = response.headers.location
      if (status < 300 || status >= 400 || !location) break
      response.destroy()
      if (redirects >= MAX_REDIRECTS) throw new ZernioRouteError(502, "El enlace redirige demasiadas veces")
      let next: string
      try {
        next = new URL(location, target.url).toString()
      } catch {
        throw new ZernioRouteError(502, "El enlace redirige a una dirección que no es válida")
      }
      target = await resolvePublicHttpsUrl(next, transport)
    }
    if (response.statusCode !== 200) {
      throw new ZernioRouteError(502, `No se pudo descargar el archivo (estado ${response.statusCode ?? "sin respuesta"})`)
    }
    const encoding = String(response.headers["content-encoding"] || "identity").toLowerCase()
    if (encoding !== "identity") throw new ZernioRouteError(502, "El servidor entregó el archivo comprimido y no se puede usar")
    if (Number(response.headers["content-length"] || 0) > options.maxBytes) throw tooLarge()

    const declaredType = String(response.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase()
    const contentType = options.inspect ? options.inspect(declaredType, target.url) : declaredType

    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of response as AsyncIterable<Buffer>) {
      total += chunk.byteLength
      if (total > options.maxBytes) throw tooLarge()
      chunks.push(chunk)
    }
    if (!total) throw new ZernioRouteError(400, "El archivo descargado está vacío")
    return { bytes: Buffer.concat(chunks), contentType, url: target.url }
  } catch (error) {
    response?.destroy()
    if (error instanceof ZernioRouteError) throw error
    if (signal.aborted) throw new ZernioRouteError(504, "El servidor del archivo tardó demasiado en responder")
    throw new ZernioRouteError(502, "No se pudo conectar con el servidor del archivo")
  }
}
