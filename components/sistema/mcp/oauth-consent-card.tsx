import { AlertTriangle, Check, Minus } from "lucide-react"
import type {
  McpCapabilityView,
  McpOAuthRequest,
  OAuthAuthorizationDetails,
} from "@/lib/mcp/oauth"

const SECONDARY_BUTTON =
  "inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-white/15 px-4 text-sm font-medium text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white sm:w-auto"
const PRIMARY_BUTTON =
  "inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-quepia-cyan px-4 text-sm font-semibold text-black transition-colors hover:bg-[#63efed] sm:w-auto"

export function OAuthConsentCard({
  details,
  request,
  errorMessage,
  csrfToken,
}: {
  details: OAuthAuthorizationDetails
  request: McpOAuthRequest
  errorMessage: string | null
  csrfToken: string
}) {
  const byImpact = (impact: McpCapabilityView["impact"]) =>
    request.capabilities.filter((capability) => capability.impact === impact)

  return (
    <section className="max-w-2xl rounded-lg border border-white/10 bg-white/[0.02]">
      <dl className="grid gap-x-6 gap-y-2 border-b border-white/10 p-4 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <Detail label="Aplicación">
          <span className="font-semibold text-white">
            {details.client.name}
          </span>
          <span className="block text-xs text-white/45">
            El nombre lo declara la propia aplicación.
          </span>
        </Detail>
        <Detail label="Vuelve a">{returnLabel(details.redirectUri)}</Detail>
        <Detail label="Tu cuenta">{details.user.email}</Detail>
        <Detail label="Identificador">
          <span className="font-mono text-xs text-white/55">
            {details.client.id}
          </span>
        </Detail>
      </dl>

      {errorMessage ? (
        <p
          role="alert"
          className="border-b border-white/10 px-4 py-3 text-sm text-red-200"
        >
          {errorMessage}
        </p>
      ) : null}

      <div className="space-y-5 p-4">
        <CapabilityGroup
          title="Prestá atención: tiene efecto fuera de Quepia"
          capabilities={byImpact("critical")}
          critical
        />
        <CapabilityGroup
          title="Va a poder cargar o cambiar"
          capabilities={byImpact("write")}
        />
        <CapabilityGroup
          title="Va a poder ver"
          capabilities={byImpact("read")}
        />
        <CapabilityGroup
          title="No va a poder"
          capabilities={request.deniedCapabilities}
          denied
        />
        <p className="text-xs leading-5 text-white/50">
          Lo que cargue o publique se aplica en el momento, sin otra
          aprobación tuya en el sistema. El acceso no vence: podés cortarlo
          cuando quieras en Conexiones MCP.
        </p>
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-white/10 p-4 sm:flex-row sm:justify-end">
        <DecisionForm
          authorizationId={details.authorizationId}
          csrfToken={csrfToken}
          decision="deny"
          label="Rechazar"
        />
        <DecisionForm
          authorizationId={details.authorizationId}
          csrfToken={csrfToken}
          decision="approve"
          label="Autorizar conexión"
        />
      </div>
    </section>
  )
}

/** El client_id ya tenía consentimiento en Supabase, pero no un permiso vigente. */
export function OAuthReconnectCard({ request }: { request: McpOAuthRequest }) {
  return (
    <section className="max-w-2xl rounded-lg border border-white/10 bg-white/[0.02] p-4">
      <p className="text-sm leading-6 text-white/70">
        <span className="font-semibold text-white">
          {request.clientName ?? "La aplicación"}
        </span>{" "}
        {request.connectionState === "revoked"
          ? "tenía acceso y se le quitó. No se restaura solo."
          : "se aprobó antes, pero su acceso no llegó a registrarse."}{" "}
        Para volver a usarla, descartá la conexión anterior y conectala de nuevo
        desde la aplicación: te va a mostrar los permisos para que los
        apruebes.
      </p>
      <form action="/api/mcp/oauth/revoke" method="post" className="mt-4">
        <input type="hidden" name="client_id" value={request.clientId} />
        <button type="submit" className={PRIMARY_BUTTON}>
          Descartar la conexión anterior
        </button>
      </form>
    </section>
  )
}

function DecisionForm({
  authorizationId,
  csrfToken,
  decision,
  label,
}: {
  authorizationId: string
  csrfToken: string
  decision: "approve" | "deny"
  label: string
}) {
  // El identificador va también en la URL para volver a esta pantalla si en el
  // medio hay que verificar el doble factor. La decisión se lee del cuerpo.
  const query = new URLSearchParams({ authorization_id: authorizationId })
  return (
    <form action={`/api/oauth/decision?${query}`} method="post">
      <input type="hidden" name="authorization_id" value={authorizationId} />
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <button
        type="submit"
        name="decision"
        value={decision}
        className={decision === "approve" ? PRIMARY_BUTTON : SECONDARY_BUTTON}
      >
        {label}
      </button>
    </form>
  )
}

function CapabilityGroup({
  title,
  capabilities,
  critical = false,
  denied = false,
}: {
  title: string
  capabilities: McpCapabilityView[]
  critical?: boolean
  denied?: boolean
}) {
  if (capabilities.length === 0) return null
  const Icon = critical ? AlertTriangle : denied ? Minus : Check

  return (
    <div
      className={
        critical ? "rounded-lg border border-amber-400/40 p-3" : undefined
      }
    >
      <h2
        className={`text-xs font-semibold ${critical ? "text-amber-200" : "text-white/55"}`}
      >
        {title}
      </h2>
      <ul className="mt-2 space-y-1.5">
        {capabilities.map((capability) => (
          <li key={capability.id} className="flex items-start gap-2 text-sm">
            <Icon
              className={`mt-0.5 h-4 w-4 shrink-0 ${critical ? "text-amber-300" : "text-white/40"}`}
              aria-hidden="true"
            />
            <span className={denied ? "text-white/50" : "text-white/85"}>
              <span className={critical ? "font-semibold text-white" : ""}>
                {capability.label}
              </span>
              {capability.description && !denied ? (
                <span className="block text-xs leading-5 text-white/55">
                  {capability.description}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Detail({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <>
      <dt className="text-white/45">{label}</dt>
      <dd className="mb-2 break-words text-white/80 sm:mb-0">{children}</dd>
    </>
  )
}

function returnLabel(redirectUri: string): string {
  try {
    const url = new URL(redirectUri)
    return url.protocol === "http:"
      ? `Un programa en esta computadora (${url.host})`
      : url.host
  } catch {
    return redirectUri
  }
}
