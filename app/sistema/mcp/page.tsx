import Link from "next/link"
import { redirect } from "next/navigation"
import {
  AlertTriangle,
  CheckCircle2,
  History,
} from "lucide-react"
import { McpShell } from "@/components/sistema/mcp/mcp-shell"
import { OAuthLifecycleList } from "@/components/sistema/mcp/oauth-lifecycle-list"
import { StatusCard } from "@/components/sistema/mcp/status-card"
import { McpWebError } from "@/lib/mcp/errors"
import { getMcpOAuthLifecycle } from "@/lib/mcp/oauth-server"
import { getMcpWebSession } from "@/lib/mcp/server"

export const dynamic = "force-dynamic"

export default async function McpControlPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[]
    error?: string | string[]
  }>
}) {
  const query = await searchParams
  let session: Awaited<ReturnType<typeof getMcpWebSession>>
  try {
    session = await getMcpWebSession()
  } catch (error) {
    if (error instanceof McpWebError && error.code === "UNAUTHENTICATED") {
      redirect("/auth/login?redirectTo=%2Fsistema%2Fmcp")
    }
    throw error
  }

  let lifecycle: Awaited<ReturnType<typeof getMcpOAuthLifecycle>>
  try {
    lifecycle = await getMcpOAuthLifecycle(session)
  } catch (error) {
    if (error instanceof McpWebError) {
      if (error.code === "UNAUTHENTICATED") {
        redirect("/auth/login?redirectTo=%2Fsistema%2Fmcp")
      }

      if (error.code === "FORBIDDEN") {
        return (
          <LifecycleError
            title="Acceso denegado"
            message="Solo los administradores pueden ver las conexiones."
          />
        )
      }

      if (
        error.code === "CONTROL_PLANE_UNAVAILABLE" ||
        error.code === "INVALID_RESPONSE"
      ) {
        return (
          <LifecycleError
            title="No se pudieron cargar las conexiones"
            message="La base no respondió. No se cambió nada. Probá de nuevo en unos minutos."
          />
        )
      }

      return (
        <LifecycleError
          title="No se pudieron cargar las conexiones"
          message="No se pudo validar tu sesión. No se cambió nada."
        />
      )
    }

    throw error
  }

  const notice = lifecycleNotice(query.status, query.error)

  return (
    <McpShell
      eyebrow="Seguridad"
      title="Conexiones MCP"
      description="Aplicaciones que trabajan en Quepia en tu nombre. Cada persona ve y corta las suyas."
    >
      {notice ? (
        <StatusCard
          icon={notice.tone === "success" ? CheckCircle2 : AlertTriangle}
          title={notice.title}
          tone={notice.tone}
        >
          {notice.message}
        </StatusCard>
      ) : null}

      <p className={`text-sm text-white/55 ${notice ? "mt-4" : ""}`}>
        Entraste como {session.user.email ?? session.user.id}. Lo que cargan las
        aplicaciones se aplica al instante:{" "}
        <Link
          href="/sistema/mcp/actividad"
          className="inline-flex items-center gap-1 text-quepia-cyan underline underline-offset-4 hover:text-[#63efed]"
        >
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          revisar y anular lo registrado
        </Link>
      </p>

      <OAuthLifecycleList lifecycle={lifecycle} />
    </McpShell>
  )
}

function LifecycleError({
  title,
  message,
}: {
  title: string
  message: string
}) {
  return (
    <McpShell
      eyebrow="Seguridad"
      title="Conexiones MCP"
      description="No se muestran conexiones hasta poder verificar tu acceso."
    >
      <StatusCard icon={AlertTriangle} title={title} tone="warning">
        {message}
      </StatusCard>
    </McpShell>
  )
}

function firstQueryValue(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function lifecycleNotice(
  statusValue: string | string[] | undefined,
  errorValue: string | string[] | undefined,
): {
  title: string
  message: string
  tone: "success" | "warning" | "danger"
} | null {
  const error = firstQueryValue(errorValue)
  if (error === "forbidden") {
    return {
      title: "Revocación rechazada",
      message: "Tu cuenta no tiene permiso para cortar esta conexión.",
      tone: "danger",
    }
  }
  if (error === "control_plane_unavailable") {
    return {
      title: "La base no respondió",
      message: "No se modificó ninguna conexión.",
      tone: "warning",
    }
  }
  if (error) {
    return {
      title: "No se pudo revocar",
      message: "La conexión sigue como se ve en la lista.",
      tone: "danger",
    }
  }

  const status = firstQueryValue(statusValue)
  if (status === "revoked") {
    return {
      title: "Acceso revocado",
      message:
        "La aplicación ya no puede usar Quepia. Para volver a usarla hay que conectarla y aprobarla de nuevo.",
      tone: "success",
    }
  }
  if (status === "already_revoked") {
    return {
      title: "Conexión descartada",
      message:
        "No tenía acceso vigente y se limpió lo que quedaba. Ya podés conectarla de nuevo desde la aplicación.",
      tone: "success",
    }
  }
  if (status === "revoked_db_only") {
    return {
      title: "Acceso cortado; falta limpiar la aprobación",
      message:
        "La aplicación ya no puede usar Quepia, pero Supabase no confirmó que borró su aprobación. Revocala de nuevo para completar la limpieza.",
      tone: "warning",
    }
  }
  if (status === "revoked_auth_only") {
    return {
      title: "Falta completar la revocación",
      message:
        "Las sesiones de la aplicación se cerraron, pero la base no confirmó el corte. Revocala de nuevo para completarlo.",
      tone: "warning",
    }
  }
  if (status === "revocation_failed") {
    return {
      title: "Revocación no confirmada",
      message:
        "No se pudo confirmar el corte. Tomá la conexión como activa y volvé a intentarlo.",
      tone: "danger",
    }
  }

  return null
}
