export type McpCapabilityImpact = "critical" | "write" | "read"

export interface McpCapabilityView {
  id: string
  label: string
  description: string | null
  impact: McpCapabilityImpact
}

// Nombres para personas. Qué capacidades se conceden lo decide la base
// (mcp_get_oauth_request); acá solo se traducen.
const MCP_CAPABILITY_LABELS: Record<
  string,
  { label: string; description?: string; critical?: true }
> = {
  "accounting.invoice.write": {
    label: "Emitir facturas y notas de crédito en ARCA",
    description:
      "Son comprobantes fiscales reales. Una factura emitida no se borra: se corrige con una nota de crédito.",
    critical: true,
  },
  "social.publish.write": {
    label: "Publicar en las redes de los clientes",
    description:
      "Subir piezas y publicar, programar, cancelar o reintentar posteos en sus cuentas.",
    critical: true,
  },
  "accounting.expense.write": { label: "Cargar y anular gastos" },
  "accounting.income.write": { label: "Cargar y anular cobros" },
  "accounting.transfer.write": {
    label: "Cargar y anular transferencias entre cuentas",
  },
  "tasks.write": { label: "Crear, modificar y mover tareas" },
  "tasks.structure.write": { label: "Crear proyectos y columnas" },
  "tasks.notify": { label: "Comentar tareas y avisar al equipo" },
  "accounting.read": { label: "Ver la contabilidad" },
  "tasks.read": { label: "Ver proyectos, tareas y equipo" },
  "intelligence.read": { label: "Ver briefs y estrategia de los clientes" },
  "social.analytics.read": { label: "Ver métricas y publicaciones de redes" },
}

export function describeMcpCapability(
  id: string,
  databaseDescription: string | null = null,
): McpCapabilityView {
  const known = Object.hasOwn(MCP_CAPABILITY_LABELS, id)
    ? MCP_CAPABILITY_LABELS[id]
    : null
  return {
    id,
    // Una capacidad nueva sin traducir se muestra igual, con lo que diga la base.
    label: known?.label ?? databaseDescription ?? id,
    description: known?.description ?? null,
    impact: known?.critical
      ? "critical"
      : id.endsWith(".read")
        ? "read"
        : "write",
  }
}

export type McpOAuthConnectionState = "active" | "revoked" | "none"

export interface McpOAuthRequest {
  clientId: string
  clientName: string | null
  connectionState: McpOAuthConnectionState
  capabilities: McpCapabilityView[]
  deniedCapabilities: McpCapabilityView[]
}

export type OAuthConsentDecision = "approve" | "deny"

export interface OAuthAuthorizationDetails {
  authorizationId: string
  redirectUri: string
  scope: string
  scopes: string[]
  client: {
    id: string
    name: string
    uri: string | null
  }
  user: {
    id: string
    email: string
  }
}

export type OAuthAuthorizationResult =
  | {
      kind: "consent"
      details: OAuthAuthorizationDetails
    }
  | {
      kind: "redirect"
      redirectUrl: string
    }

export interface OAuthDecisionRequest {
  authorizationId: string
  decision: OAuthConsentDecision
  csrfToken: string
}

export interface McpOAuthAccessGrant {
  id: string
  expiresAt: string | null
  active: boolean
  lifetime: "oauth_grant" | "database_expiry"
}

export interface McpOAuthServerGrant {
  scopes: string[]
  grantedAt: string
}

export interface McpOAuthClientLifecycle {
  id: string
  name: string | null
  uri: string | null
  type: string | null
  registrationType: string | null
  enabled: boolean
  minAal: "aal1" | "aal2"
  consented: boolean
  registeredAt: string | null
  lastUsedAt: string | null
  grant: McpOAuthAccessGrant | null
  oauthGrant: McpOAuthServerGrant | null
}

export interface McpOAuthLifecycleSnapshot {
  resourceUri: string
  clients: McpOAuthClientLifecycle[]
  oauthGrantStateAvailable: boolean
}

export interface McpOAuthRevokeResult {
  clientId: string
  grantId: string | null
  revoked: boolean
  revokedConnectionCount: number
  idempotentReplay: boolean
}

export type IndependentAttempt<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown }

export interface IndependentRevocationOutcome<AuthResult, DatabaseResult> {
  auth: IndependentAttempt<AuthResult>
  database: IndependentAttempt<DatabaseResult>
}

export type McpOAuthRevocationPanelStatus =
  | "revoked"
  | "already_revoked"
  | "revoked_db_only"
  | "revoked_auth_only"
  | "revocation_failed"

const AUTHORIZATION_ID_PATTERN = /^[A-Za-z0-9._~-]{1,256}$/
const OAUTH_CSRF_TOKEN_PATTERN =
  /^v1\.[0-9]{10}\.[A-Za-z0-9_-]{43}$/
const CLIENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SCOPE_PATTERN = /^[A-Za-z0-9:._/-]{1,128}$/
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/
const INTERNAL_URL_BASE = "https://internal.quepia.invalid"
const MAX_REDIRECT_LENGTH = 8_192
const MAX_LIFECYCLE_CLIENTS = 500

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readBoundedString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | null {
  const value = record[key]
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return null
  }

  return value
}

function readTimestamp(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = readBoundedString(record, key, 128)
  return value && Number.isFinite(Date.parse(value)) ? value : null
}

export function isOAuthAuthorizationId(value: unknown): value is string {
  return (
    typeof value === "string" && AUTHORIZATION_ID_PATTERN.test(value)
  )
}

export function isOAuthCsrfToken(value: unknown): value is string {
  return (
    typeof value === "string" && OAUTH_CSRF_TOKEN_PATTERN.test(value)
  )
}

export function isOAuthClientId(value: unknown): value is string {
  return typeof value === "string" && CLIENT_ID_PATTERN.test(value)
}

export function normalizeInternalRedirect(
  value: string | null | undefined,
  fallback = "/sistema",
): string {
  const safeFallback =
    fallback.startsWith("/") &&
    !fallback.startsWith("//") &&
    !fallback.includes("\\") &&
    !CONTROL_CHARACTER_PATTERN.test(fallback)
      ? fallback
      : "/sistema"

  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return safeFallback
  }

  try {
    const url = new URL(value, INTERNAL_URL_BASE)
    if (url.origin !== INTERNAL_URL_BASE || !url.pathname.startsWith("/")) {
      return safeFallback
    }

    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return safeFallback
  }
}

export function buildOAuthConsentPath(
  authorizationId: string,
  errorCode?: string,
): string {
  const params = new URLSearchParams({ authorization_id: authorizationId })
  if (errorCode) {
    params.set("error", errorCode)
  }

  return `/oauth/consent?${params.toString()}`
}

export function parseOAuthScopes(scope: string): string[] {
  const scopes = [...new Set(scope.split(/\s+/).filter(Boolean))]
  if (
    scopes.length === 0 ||
    scopes.length > 32 ||
    scopes.some((candidate) => !SCOPE_PATTERN.test(candidate))
  ) {
    throw new Error("INVALID_OAUTH_SCOPES")
  }

  return scopes
}

export function isAllowedOAuthRedirect(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_REDIRECT_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return false
  }

  try {
    const url = new URL(value)
    if (url.username || url.password) {
      return false
    }

    if (url.protocol === "https:") {
      return true
    }

    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "::1" ||
        url.hostname === "[::1]")
    )
  } catch {
    return false
  }
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

// El consentimiento se envía por formulario y la respuesta debe llevar al
// redirect_uri del cliente OAuth, que es cross-origin. La CSP del sitio declara
// `form-action 'self'`, y Chrome y Safari aplican esa directiva también a los
// redirects que siguen al envío del formulario: un 303 hacia el cliente queda
// bloqueado sin error visible. Un documento same-origin con meta refresh no
// está sujeto a form-action, así que la navegación final funciona para
// cualquier cliente registrado sin depender de una allowlist estática.
export function buildOAuthRedirectDocument(redirectUrl: string): string {
  if (!isAllowedOAuthRedirect(redirectUrl)) {
    throw new Error("INVALID_OAUTH_REDIRECT")
  }

  const safeUrl = escapeHtmlAttribute(redirectUrl)

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0; url=${safeUrl}">
<title>Volviendo a la aplicación</title>
</head>
<body style="margin:0;background:#05060a;color:#f5f5f5;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px">
<main style="max-width:32rem;text-align:center">
<p style="font-size:0.75rem;letter-spacing:0.2em;text-transform:uppercase;color:rgba(245,245,245,0.45);margin:0 0 12px">Autorización OAuth 2.1</p>
<h1 style="font-size:1.5rem;font-weight:600;margin:0 0 12px">Volviendo a la aplicación</h1>
<p style="font-size:0.95rem;line-height:1.6;color:rgba(245,245,245,0.6);margin:0 0 20px">Estamos devolviendo la decisión al cliente que solicitó la conexión.</p>
<p style="margin:0"><a href="${safeUrl}" style="color:#5ad1e6;font-weight:600">Continuar manualmente</a></p>
</main>
</body>
</html>`
}

export function parseOAuthAuthorizationResult(
  value: unknown,
  expectedAuthorizationId: string,
  expectedUserId: string,
): OAuthAuthorizationResult {
  if (!isRecord(value)) {
    throw new Error("INVALID_OAUTH_AUTHORIZATION")
  }

  if ("redirect_url" in value) {
    if (!isAllowedOAuthRedirect(value.redirect_url)) {
      throw new Error("INVALID_OAUTH_REDIRECT")
    }

    return {
      kind: "redirect",
      redirectUrl: value.redirect_url,
    }
  }

  const authorizationId = readBoundedString(
    value,
    "authorization_id",
    256,
  )
  const redirectUri = readBoundedString(value, "redirect_uri", 2_048)
  const scope = readBoundedString(value, "scope", 4_096)
  const client = isRecord(value.client) ? value.client : null
  const user = isRecord(value.user) ? value.user : null
  const clientId = client
    ? readBoundedString(client, "id", 128)
    : null
  const clientName = client
    ? readBoundedString(client, "name", 256)
    : null
  const clientUriValue =
    client && typeof client.uri === "string" && client.uri.length <= 2_048
      ? client.uri
      : null
  const userId = user ? readBoundedString(user, "id", 128) : null
  const userEmail = user
    ? readBoundedString(user, "email", 320)
    : null

  if (
    !authorizationId ||
    !isOAuthAuthorizationId(authorizationId) ||
    authorizationId !== expectedAuthorizationId ||
    !redirectUri ||
    !scope ||
    !clientId ||
    !isOAuthClientId(clientId) ||
    !clientName ||
    !userId ||
    userId !== expectedUserId ||
    !userEmail
  ) {
    throw new Error("INVALID_OAUTH_AUTHORIZATION")
  }

  return {
    kind: "consent",
    details: {
      authorizationId,
      redirectUri,
      scope,
      scopes: parseOAuthScopes(scope),
      client: {
        id: clientId,
        name: clientName,
        uri: clientUriValue,
      },
      user: {
        id: userId,
        email: userEmail,
      },
    },
  }
}

export function parseOAuthDecisionRequest(
  rawBody: string,
): OAuthDecisionRequest | null {
  const params = new URLSearchParams(rawBody)
  const keys = [...params.keys()]
  if (
    keys.length !== 3 ||
    params.getAll("authorization_id").length !== 1 ||
    params.getAll("decision").length !== 1 ||
    params.getAll("csrf_token").length !== 1 ||
    keys.some(
      (key) =>
        key !== "authorization_id" &&
        key !== "decision" &&
        key !== "csrf_token",
    )
  ) {
    return null
  }

  const authorizationId = params.get("authorization_id")
  const decision = params.get("decision")
  const csrfToken = params.get("csrf_token")
  if (
    !isOAuthAuthorizationId(authorizationId) ||
    !isOAuthCsrfToken(csrfToken) ||
    (decision !== "approve" && decision !== "deny")
  ) {
    return null
  }

  return { authorizationId, decision, csrfToken }
}

export function parseMcpOAuthRevokeRequest(rawBody: string): string | null {
  const params = new URLSearchParams(rawBody)
  const keys = [...params.keys()]
  if (
    keys.length !== 1 ||
    keys[0] !== "client_id" ||
    params.getAll("client_id").length !== 1
  ) {
    return null
  }

  const clientId = params.get("client_id")
  return isOAuthClientId(clientId) ? clientId : null
}

export function parseMcpOAuthLifecycle(
  value: unknown,
): Omit<McpOAuthLifecycleSnapshot, "oauthGrantStateAvailable"> {
  if (!isRecord(value)) {
    throw new Error("INVALID_MCP_OAUTH_LIFECYCLE")
  }

  const resourceUri = readBoundedString(value, "resource_uri", 2_048)
  if (!resourceUri) {
    throw new Error("INVALID_MCP_RESOURCE_URI")
  }

  try {
    if (new URL(resourceUri).protocol !== "https:") {
      throw new Error("INVALID_MCP_RESOURCE_URI")
    }
  } catch {
    throw new Error("INVALID_MCP_RESOURCE_URI")
  }

  if (
    !Array.isArray(value.clients) ||
    value.clients.length > MAX_LIFECYCLE_CLIENTS
  ) {
    throw new Error("INVALID_MCP_OAUTH_CLIENTS")
  }

  const seenClientIds = new Set<string>()
  const clients = value.clients.map((candidate) => {
    if (!isRecord(candidate)) {
      throw new Error("INVALID_MCP_OAUTH_CLIENT")
    }

    const id = readBoundedString(candidate, "id", 128)
    if (!id || !isOAuthClientId(id) || seenClientIds.has(id)) {
      throw new Error("INVALID_MCP_OAUTH_CLIENT_ID")
    }
    seenClientIds.add(id)

    const enabled = candidate.enabled
    const minAal = candidate.min_aal
    if (
      typeof enabled !== "boolean" ||
      (minAal !== "aal1" && minAal !== "aal2")
    ) {
      throw new Error("INVALID_MCP_OAUTH_POLICY")
    }

    let grant: McpOAuthAccessGrant | null = null
    if (candidate.grant !== undefined && candidate.grant !== null) {
      if (!isRecord(candidate.grant)) {
        throw new Error("INVALID_MCP_OAUTH_GRANT")
      }

      const grantId = readBoundedString(candidate.grant, "id", 128)
      const expiresAtValue = candidate.grant.expires_at
      const expiresAt =
        expiresAtValue === null || expiresAtValue === undefined
          ? null
          : readBoundedString(candidate.grant, "expires_at", 128)
      const lifetime = candidate.grant.lifetime
      if (
        !grantId ||
        !isOAuthClientId(grantId) ||
        (expiresAt !== null &&
          (!expiresAt || !Number.isFinite(Date.parse(expiresAt)))) ||
        typeof candidate.grant.active !== "boolean" ||
        (lifetime !== "oauth_grant" && lifetime !== "database_expiry") ||
        (lifetime === "oauth_grant" && expiresAt !== null) ||
        (lifetime === "database_expiry" && expiresAt === null)
      ) {
        throw new Error("INVALID_MCP_OAUTH_GRANT")
      }

      grant = {
        id: grantId,
        expiresAt,
        active: candidate.grant.active,
        lifetime,
      }
    }

    return {
      id,
      name:
        typeof candidate.name === "string" &&
        candidate.name.length > 0 &&
        candidate.name.length <= 256
          ? candidate.name
          : null,
      uri:
        typeof candidate.uri === "string" &&
        candidate.uri.length > 0 &&
        candidate.uri.length <= 2_048
          ? candidate.uri
          : null,
      type:
        typeof candidate.type === "string" &&
        candidate.type.length <= 64
          ? candidate.type
          : null,
      registrationType:
        typeof candidate.registration_type === "string" &&
        candidate.registration_type.length <= 64
          ? candidate.registration_type
          : null,
      enabled,
      minAal,
      consented: candidate.consented === true,
      registeredAt: readTimestamp(candidate, "registered_at"),
      lastUsedAt: readTimestamp(candidate, "last_used_at"),
      grant,
      oauthGrant: null,
    } satisfies McpOAuthClientLifecycle
  })

  return { resourceUri, clients }
}

export function mergeMcpOAuthServerGrants(
  lifecycle: Omit<McpOAuthLifecycleSnapshot, "oauthGrantStateAvailable">,
  value: unknown,
): McpOAuthLifecycleSnapshot {
  if (!Array.isArray(value) || value.length > MAX_LIFECYCLE_CLIENTS) {
    throw new Error("INVALID_OAUTH_SERVER_GRANTS")
  }

  const grantsByClientId = new Map<string, McpOAuthServerGrant>()
  for (const candidate of value) {
    if (!isRecord(candidate) || !isRecord(candidate.client)) {
      throw new Error("INVALID_OAUTH_SERVER_GRANT")
    }

    const clientId = readBoundedString(candidate.client, "id", 128)
    const grantedAt = readBoundedString(candidate, "granted_at", 128)
    if (
      !clientId ||
      !isOAuthClientId(clientId) ||
      grantsByClientId.has(clientId) ||
      !grantedAt ||
      !Number.isFinite(Date.parse(grantedAt)) ||
      !Array.isArray(candidate.scopes) ||
      candidate.scopes.some((scope) => typeof scope !== "string")
    ) {
      throw new Error("INVALID_OAUTH_SERVER_GRANT")
    }

    const scopes = parseOAuthScopes(candidate.scopes.join(" "))
    grantsByClientId.set(clientId, { scopes, grantedAt })
  }

  return {
    ...lifecycle,
    oauthGrantStateAvailable: true,
    clients: lifecycle.clients.map((client) => ({
      ...client,
      oauthGrant: grantsByClientId.get(client.id) ?? null,
    })),
  }
}

export function shouldShowMcpSetupPrompt(
  lifecycle: McpOAuthLifecycleSnapshot,
): boolean {
  if (!lifecycle.oauthGrantStateAvailable) {
    return false
  }

  return !lifecycle.clients.some(
    (client) =>
      client.enabled &&
      client.grant?.active === true &&
      client.oauthGrant !== null,
  )
}

export function parseMcpOAuthRequest(value: unknown): McpOAuthRequest {
  if (!isRecord(value)) {
    throw new Error("INVALID_MCP_OAUTH_REQUEST")
  }

  const clientId = value.client_id
  const connectionState = value.connection_state
  if (
    !isOAuthClientId(clientId) ||
    (connectionState !== "active" &&
      connectionState !== "revoked" &&
      connectionState !== "none") ||
    !Array.isArray(value.capabilities) ||
    // Sin permisos para mostrar no hay nada que se pueda aprobar a conciencia.
    value.capabilities.length === 0 ||
    !Array.isArray(value.denied_capabilities)
  ) {
    throw new Error("INVALID_MCP_OAUTH_REQUEST")
  }

  const capabilities = value.capabilities.map((candidate) => {
    const id = isRecord(candidate)
      ? readBoundedString(candidate, "id", 96)
      : null
    if (!id || !isRecord(candidate)) {
      throw new Error("INVALID_MCP_OAUTH_REQUEST")
    }
    return describeMcpCapability(
      id,
      typeof candidate.description === "string"
        ? candidate.description
        : null,
    )
  })
  const deniedCapabilities = value.denied_capabilities.map((id) => {
    if (typeof id !== "string") {
      throw new Error("INVALID_MCP_OAUTH_REQUEST")
    }
    return describeMcpCapability(id)
  })

  return {
    clientId,
    clientName:
      typeof value.client_name === "string" && value.client_name.length > 0
        ? value.client_name
        : null,
    connectionState,
    capabilities,
    deniedCapabilities,
  }
}

export type McpOAuthClientState =
  | "active"
  | "incomplete"
  | "revocation_incomplete"
  | "no_access"

/**
 * "incomplete": Supabase Auth guarda el consentimiento, pero no hay permiso
 * MCP vigente. La aplicación cree estar conectada y recibe siempre un rechazo.
 */
export function mcpOAuthClientState(
  client: McpOAuthClientLifecycle,
  oauthGrantStateAvailable: boolean,
): McpOAuthClientState {
  const consented = client.consented || client.oauthGrant !== null
  const hasGrant = client.enabled && client.grant?.active === true
  if (hasGrant) {
    return consented || !oauthGrantStateAvailable
      ? "active"
      : "revocation_incomplete"
  }
  return consented ? "incomplete" : "no_access"
}

export function parseMcpOAuthRevokeResult(
  value: unknown,
  expectedClientId: string,
): McpOAuthRevokeResult {
  if (!isRecord(value)) {
    throw new Error("INVALID_MCP_OAUTH_REVOKE_RESULT")
  }

  const clientId = readBoundedString(value, "client_id", 128)
  const grantIdValue = value.grant_id
  const grantId =
    grantIdValue === null
      ? null
      : typeof grantIdValue === "string" &&
          isOAuthClientId(grantIdValue)
        ? grantIdValue
        : undefined
  const revokedConnectionCount = value.revoked_connection_count

  if (
    clientId !== expectedClientId ||
    !isOAuthClientId(clientId) ||
    grantId === undefined ||
    typeof value.revoked !== "boolean" ||
    typeof value.idempotent_replay !== "boolean" ||
    !Number.isInteger(revokedConnectionCount) ||
    (revokedConnectionCount as number) < 0
  ) {
    throw new Error("INVALID_MCP_OAUTH_REVOKE_RESULT")
  }

  return {
    clientId,
    grantId,
    revoked: value.revoked,
    revokedConnectionCount: revokedConnectionCount as number,
    idempotentReplay: value.idempotent_replay,
  }
}

export async function runIndependentOAuthRevocations<
  AuthResult,
  DatabaseResult,
>(
  revokeAuth: () => Promise<AuthResult>,
  revokeDatabase: () => Promise<DatabaseResult>,
): Promise<IndependentRevocationOutcome<AuthResult, DatabaseResult>> {
  let authPromise: Promise<AuthResult>
  try {
    authPromise = Promise.resolve(revokeAuth())
  } catch (error) {
    authPromise = Promise.reject(error)
  }

  // Se invoca sin esperar Auth: el kill switch DB comienza aunque la red de
  // Supabase Auth quede pendiente hasta el timeout del runtime.
  let databasePromise: Promise<DatabaseResult>
  try {
    databasePromise = Promise.resolve(revokeDatabase())
  } catch (error) {
    databasePromise = Promise.reject(error)
  }

  const [authSettled, databaseSettled] = await Promise.allSettled([
    authPromise,
    databasePromise,
  ])
  const auth: IndependentAttempt<AuthResult> =
    authSettled.status === "fulfilled"
      ? { ok: true, value: authSettled.value }
      : { ok: false, error: authSettled.reason }
  const database: IndependentAttempt<DatabaseResult> =
    databaseSettled.status === "fulfilled"
      ? { ok: true, value: databaseSettled.value }
      : { ok: false, error: databaseSettled.reason }

  return { auth, database }
}

export function isOAuthGrantAbsentError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false
  }

  const code =
    typeof error.code === "string" ? error.code.toLowerCase() : ""
  if (code === "feature_disabled") {
    return false
  }

  return (
    error.status === 404 ||
    code === "oauth_grant_not_found" ||
    code === "grant_not_found" ||
    code === "not_found"
  )
}

export function classifyMcpOAuthRevocation(
  input: {
    authSucceeded: boolean
    databaseSucceeded: boolean
    databaseRevoked: boolean
  },
): McpOAuthRevocationPanelStatus {
  if (input.authSucceeded && input.databaseSucceeded) {
    return input.databaseRevoked ? "revoked" : "already_revoked"
  }

  if (input.databaseSucceeded) {
    return "revoked_db_only"
  }

  if (input.authSucceeded) {
    return "revoked_auth_only"
  }

  return "revocation_failed"
}

export function oauthConsentErrorMessage(
  code: string | string[] | undefined,
): string | null {
  const normalized = Array.isArray(code) ? code[0] : code
  switch (normalized) {
    case "session_expired":
      return "Tu sesión venció. Volvé a iniciar sesión para continuar."
    case "admin_required":
      return "Tu cuenta no está habilitada como administradora global del MCP."
    case "authorization_expired":
      return "La solicitud de autorización venció o ya fue utilizada."
    case "oauth_unavailable":
      return "El servidor de autorización no está disponible en este entorno."
    case "connection_incomplete":
      return "Tu aprobación no terminó de registrarse, así que la aplicación no recibió acceso. Volvé a iniciar la conexión desde ella. Si sigue fallando, descartá la conexión sin terminar en Conexiones MCP."
    case "request_failed":
      return "No se pudo completar la decisión. No se concedió acceso."
    default:
      return null
  }
}
