import { redirect } from "next/navigation"
import { AlertTriangle, ShieldX } from "lucide-react"
import { ActivityList } from "@/components/sistema/mcp/activity-list"
import { McpShell } from "@/components/sistema/mcp/mcp-shell"
import { StatusCard } from "@/components/sistema/mcp/status-card"
import { getMcpActivity } from "@/lib/mcp/activity"
import { McpWebError } from "@/lib/mcp/errors"
import { getMcpWebSession } from "@/lib/mcp/server"

export const dynamic = "force-dynamic"

const WINDOW_HOURS = 24

export default async function McpActivityPage() {
  try {
    const session = await getMcpWebSession()
    const activity = await getMcpActivity(session, { hours: WINDOW_HOURS })

    return (
      <McpShell
        title="Actividad del MCP"
        description={`Lo que escribieron las aplicaciones en las últimas ${activity.windowHours} horas. Se aplica al instante, sin aprobación previa; acá lo revisás y anulás lo que no corresponda.`}
      >
        <ActivityList
          entries={activity.entries}
          windowHours={activity.windowHours}
        />

        <p className="mt-4 max-w-[75ch] text-[12px] leading-5 text-sys-dim">
          Anular deshace lo que esa operación escribió: elimina las filas que
          creó y devuelve a su estado previo las que cambió. Solo alcanza lo que
          escribió el MCP, y se detiene si una persona editó la tarea después.
        </p>
      </McpShell>
    )
  } catch (error) {
    if (error instanceof McpWebError) {
      if (error.code === "UNAUTHENTICATED") {
        redirect("/auth/login?redirectTo=%2Fsistema%2Fmcp%2Factividad")
      }

      if (error.code === "FORBIDDEN") {
        return (
          <ActivityError
            icon={ShieldX}
            title="Acceso denegado"
            message="Tu cuenta no figura como administradora del sistema."
            tone="danger"
          />
        )
      }

      if (
        error.code === "CONTROL_PLANE_UNAVAILABLE" ||
        error.code === "INVALID_RESPONSE"
      ) {
        return (
          <ActivityError
            icon={AlertTriangle}
            title="Actividad no disponible"
            message="La base no respondió. Probá de nuevo en unos minutos."
          />
        )
      }
    }

    throw error
  }
}

function ActivityError({
  icon,
  title,
  message,
  tone = "warning",
}: {
  icon: typeof AlertTriangle
  title: string
  message: string
  tone?: "warning" | "danger"
}) {
  return (
    <McpShell
      title="Actividad del MCP"
      description="No se muestra actividad hasta poder verificar tu acceso."
    >
      <StatusCard icon={icon} title={title} tone={tone}>
        {message}
      </StatusCard>
    </McpShell>
  )
}
