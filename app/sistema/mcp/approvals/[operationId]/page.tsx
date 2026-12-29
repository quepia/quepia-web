import { redirect } from "next/navigation"
import {
  AlertTriangle,
  LockKeyhole,
  SearchX,
  ShieldX,
} from "lucide-react"
import { McpShell } from "@/components/sistema/mcp/mcp-shell"
import { OperationDetails } from "@/components/sistema/mcp/operation-details"
import { StatusCard } from "@/components/sistema/mcp/status-card"
import { isUuid } from "@/lib/mcp/contracts"
import { McpWebError } from "@/lib/mcp/errors"
import {
  getMcpExpenseOperation,
  getMcpWebSession,
} from "@/lib/mcp/server"

export const dynamic = "force-dynamic"

export default async function ApprovalPage({
  params,
}: {
  params: Promise<{ operationId: string }>
}) {
  const { operationId } = await params

  if (!isUuid(operationId)) {
    return (
      <ApprovalError
        icon={SearchX}
        title="Identificador inválido"
        message="El enlace no contiene un identificador de operación válido. No se leyó ni aprobó nada."
      />
    )
  }

  try {
    const session = await getMcpWebSession()
    const operation = await getMcpExpenseOperation(
      session.supabase,
      operationId,
    )

    return (
      <McpShell
        title="Revisá la operación preparada"
        description="Una aplicación preparó este gasto. Los datos salen de la base, no del enlace."
      >
        <OperationDetails operation={operation} aal={session.aal} />
      </McpShell>
    )
  } catch (error) {
    if (error instanceof McpWebError) {
      if (error.code === "UNAUTHENTICATED") {
        const redirectTo = encodeURIComponent(
          `/sistema/mcp/approvals/${operationId}`,
        )
        redirect(`/auth/login?redirectTo=${redirectTo}`)
      }

      if (error.code === "FORBIDDEN") {
        return (
          <ApprovalError
            icon={ShieldX}
            title="Acceso denegado"
            message="Tu cuenta no puede revisar esta operación. No se mostraron sus datos."
            tone="danger"
          />
        )
      }

      if (error.code === "NOT_FOUND") {
        return (
          <ApprovalError
            icon={SearchX}
            title="Operación no disponible"
            message="No existe, expiró fuera del período de retención o no pertenece a tu sesión."
          />
        )
      }

      if (error.code === "INVALID_RESPONSE") {
        return (
          <ApprovalError
            icon={AlertTriangle}
            title="Datos inválidos"
            message="Los datos de la operación no llegaron como se esperaba. No se muestran y no se aprobó nada."
            tone="danger"
          />
        )
      }

      if (error.code === "CONTROL_PLANE_UNAVAILABLE") {
        return (
          <ApprovalError
            icon={LockKeyhole}
            title="La base no respondió"
            message="No se pudo consultar la operación. No se aprobó nada."
          />
        )
      }
    }

    throw error
  }
}
function ApprovalError({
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
      title="No se puede revisar la operación"
      description="La aprobación permanece bloqueada hasta obtener una operación válida desde la base."
    >
      <StatusCard icon={icon} title={title} tone={tone}>
        {message}
      </StatusCard>
    </McpShell>
  )
}
