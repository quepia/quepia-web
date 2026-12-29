import { redirect } from "next/navigation"
import { cookies } from "next/headers"
import { AlertTriangle, SearchX, Unplug } from "lucide-react"
import { McpShell } from "@/components/sistema/mcp/mcp-shell"
import {
  OAuthConsentCard,
  OAuthReconnectCard,
} from "@/components/sistema/mcp/oauth-consent-card"
import { StatusCard } from "@/components/sistema/mcp/status-card"
import {
  buildOAuthConsentPath,
  isOAuthAuthorizationId,
  oauthConsentErrorMessage,
} from "@/lib/mcp/oauth"
import {
  getMcpOAuthRequest,
  getOAuthAuthorization,
  requireAal2,
  requireMcpOAuthAdmin,
} from "@/lib/mcp/oauth-server"
import { McpWebError } from "@/lib/mcp/errors"
import { getMcpWebSession } from "@/lib/mcp/server"
import { createOAuthCsrfToken } from "@/lib/mcp/oauth-csrf"
import {
  isOAuthCsrfCookieSecret,
  MCP_OAUTH_CSRF_COOKIE_NAME,
} from "@/lib/mcp/oauth-csrf-cookie"

export const dynamic = "force-dynamic"

function firstSearchParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function OAuthConsentPage({
  searchParams,
}: {
  searchParams: Promise<{
    authorization_id?: string | string[]
    error?: string | string[]
  }>
}) {
  const params = await searchParams
  const authorizationId = firstSearchParam(params.authorization_id)

  if (!isOAuthAuthorizationId(authorizationId)) {
    return (
      <ConsentError
        icon={SearchX}
        title="Solicitud inválida"
        message="La URL no contiene un identificador de autorización válido. No se concedió acceso."
      />
    )
  }

  const consentPath = buildOAuthConsentPath(authorizationId)
  let session: Awaited<ReturnType<typeof getMcpWebSession>>

  try {
    session = await getMcpWebSession()
  } catch (error) {
    if (
      error instanceof McpWebError &&
      error.code === "UNAUTHENTICATED"
    ) {
      redirect(
        `/auth/login?redirectTo=${encodeURIComponent(consentPath)}`,
      )
    }
    throw error
  }

  try {
    await requireMcpOAuthAdmin(session)
    requireAal2(session)

    // La autorización ya se consumió: consultarla otra vez solo diría "vencida"
    // y taparía el motivo real.
    if (firstSearchParam(params.error) === "connection_incomplete") {
      return (
        <ConsentError
          icon={Unplug}
          title="La conexión quedó sin terminar"
          message={oauthConsentErrorMessage("connection_incomplete") ?? ""}
        />
      )
    }

    const authorization = await getOAuthAuthorization(
      session,
      authorizationId,
    )

    const oauthRequest = await getMcpOAuthRequest(session, authorizationId)

    if (authorization.kind === "redirect") {
      // Supabase resuelve sola la reconexión de un client_id ya consentido. El
      // código se entrega únicamente si ese mismo cliente conserva su permiso.
      if (oauthRequest.connectionState === "active") {
        redirect(authorization.redirectUrl)
      }
      return (
        <McpShell
          eyebrow="Conectar una aplicación"
          title={
            oauthRequest.connectionState === "revoked"
              ? "Esta conexión fue revocada"
              : "Esta conexión quedó sin terminar"
          }
          description="La aplicación no recibió acceso."
        >
          <OAuthReconnectCard request={oauthRequest} />
        </McpShell>
      )
    }

    if (oauthRequest.clientId !== authorization.details.client.id) {
      throw new McpWebError(
        "INVALID_RESPONSE",
        "La solicitud OAuth no coincide con el cliente informado.",
        502,
      )
    }

    // Toda conexión nueva se confirma a mano. El nombre lo elige quien registra
    // el cliente, así que nunca alcanza para reconocerlo.
    const cookieStore = await cookies()
    const cookieSecret = cookieStore.get(
      MCP_OAUTH_CSRF_COOKIE_NAME,
    )?.value
    if (!isOAuthCsrfCookieSecret(cookieSecret)) {
      return (
        <ConsentError
          icon={AlertTriangle}
          title="Autorización no disponible"
          message="No fue posible preparar la protección del formulario. Volvé a iniciar la conexión."
        />
      )
    }
    const csrfToken = createOAuthCsrfToken({
      authorizationId,
      userId: session.user.id,
      sessionId: session.sessionId,
      cookieSecret,
    })

    return (
      <McpShell
        eyebrow="Conectar una aplicación"
        title="Revisá antes de conectar"
        description="Una aplicación quiere trabajar en Quepia en tu nombre. Aprobala solo si acabás de iniciar la conexión vos."
      >
        <OAuthConsentCard
          details={authorization.details}
          request={oauthRequest}
          errorMessage={oauthConsentErrorMessage(params.error)}
          csrfToken={csrfToken}
        />
      </McpShell>
    )
  } catch (error) {
    if (error instanceof McpWebError) {
      if (error.code === "AAL2_REQUIRED") {
        redirect(`/auth/mfa?redirectTo=${encodeURIComponent(consentPath)}`)
      }

      if (error.code === "NOT_FOUND") {
        return (
          <ConsentError
            icon={SearchX}
            title="Solicitud no disponible"
            message="Esta autorización venció o ya fue utilizada. Volvé a iniciar la conexión desde la aplicación de IA para generar una solicitud nueva."
          />
        )
      }

      if (error.code === "FORBIDDEN") {
        return (
          <ConsentError
            icon={AlertTriangle}
            title="Acceso denegado"
            message="Solo los administradores pueden conectar aplicaciones. No se concedió acceso."
          />
        )
      }

      if (
        error.code === "CONTROL_PLANE_UNAVAILABLE" ||
        error.code === "INVALID_RESPONSE"
      ) {
        return (
          <ConsentError
            icon={AlertTriangle}
            title="Autorización no disponible"
            message="No se pudo verificar la solicitud. No se concedió acceso. Probá de nuevo en unos minutos."
          />
        )
      }

      return (
        <ConsentError
          icon={AlertTriangle}
          title="Autorización no disponible"
          message="No se pudo validar la solicitud. No se concedió acceso."
        />
      )
    }

    throw error
  }
}

function ConsentError({
  icon,
  title,
  message,
}: {
  icon: typeof AlertTriangle
  title: string
  message: string
}) {
  return (
    <McpShell
      eyebrow="Conectar una aplicación"
      title="No se puede continuar"
      description="La conexión permanece bloqueada hasta verificar una solicitud válida."
    >
      <StatusCard icon={icon} title={title} tone="warning">
        {message}
      </StatusCard>
    </McpShell>
  )
}
