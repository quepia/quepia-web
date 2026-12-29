import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock3,
  FileCheck2,
  ShieldAlert,
  XCircle,
} from "lucide-react"
import {
  operationCanBeApproved,
  operationIsExpired,
  type McpExpenseOperation,
} from "@/lib/mcp/contracts"
import type { McpAuthenticatorLevel } from "@/lib/mcp/server"
import { ApprovalButton } from "@/components/sistema/mcp/approval-button"
import { StatusCard } from "@/components/sistema/mcp/status-card"

const STATUS_LABELS: Record<McpExpenseOperation["status"], string> = {
  prepared: "Preparada",
  awaiting_approval: "Esperando aprobación",
  approved: "Aprobada",
  committed: "Registrada",
  rejected: "Rechazada",
  expired: "Expirada",
  cancelled: "Cancelada",
  failed: "Fallida",
  revoked: "Revocada",
}

function formatExpiration(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("es-AR", {
    timeZone: "America/Argentina/Cordoba", dateStyle: "medium", timeStyle: "short",
  })
}

function terminalState(operation: McpExpenseOperation) {
  if (operationIsExpired(operation)) {
    return {
      icon: Clock3,
      tone: "warning" as const,
      title: "La solicitud expiró",
      description:
        "No puede aprobarse. Pedile a la aplicación que prepare una operación nueva.",
    }
  }

  switch (operation.status) {
    case "approved":
      return {
        icon: CheckCircle2,
        tone: "success" as const,
        title: "Esta operación ya fue aprobada",
        description:
          "No hace falta aprobarla de nuevo. La aplicación ya puede registrar el gasto.",
      }
    case "committed":
      return {
        icon: FileCheck2,
        tone: "success" as const,
        title: "El gasto ya fue registrado",
        description:
          "La operación terminó y no admite otra aprobación desde esta página.",
      }
    case "revoked":
    case "cancelled":
      return {
        icon: Ban,
        tone: "danger" as const,
        title:
          operation.status === "revoked"
            ? "La operación fue revocada"
            : "La operación fue cancelada",
        description:
          "El permiso o la operación dejó de estar vigente. No se realizó una nueva aprobación.",
      }
    case "rejected":
      return {
        icon: XCircle,
        tone: "danger" as const,
        title: "La operación fue rechazada",
        description: "Su estado es final y no puede aprobarse desde este enlace.",
      }
    case "failed":
      return {
        icon: AlertTriangle,
        tone: "danger" as const,
        title: "La operación falló",
        description:
          "No puede aprobarse. Revisá la actividad del MCP antes de volver a prepararla.",
      }
    case "prepared":
      return {
        icon: Clock3,
        tone: "neutral" as const,
        title: "Todavía no solicitó aprobación",
        description:
          "Se va a poder aprobar cuando la aplicación pida la aprobación.",
      }
    default:
      return null
  }
}

const FIELD_LABELS: Record<string, string> = {
  amount: "Importe",
  currency: "Moneda",
  description: "Detalle",
  date: "Fecha",
  expense_date: "Fecha",
  account_name: "Cuenta",
  account_id: "Cuenta",
  category_name: "Categoría",
  category_id: "Categoría",
  project_name: "Proyecto",
  project_id: "Proyecto",
  counterparty_name: "Proveedor",
  counterparty_id: "Proveedor",
  notes: "Notas",
  type: "Tipo",
}

/** Todo lo que trae la operación, campo por campo: nada queda sin mostrar. */
function fieldLabel(key: string) {
  const label = FIELD_LABELS[key] ?? key.replace(/_/g, " ")
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function OperationDetails({
  operation,
  aal,
}: {
  operation: McpExpenseOperation
  aal: McpAuthenticatorLevel
}) {
  const state = terminalState(operation)
  const insufficientAal = aal !== "aal2"
  const canApprove = operationCanBeApproved(operation) && !insufficientAal

  return (
    <div className="space-y-5">
      {state && (
        <StatusCard icon={state.icon} title={state.title} tone={state.tone}>
          {state.description}
        </StatusCard>
      )}

      {!state && insufficientAal && (
        <StatusCard
          icon={ShieldAlert}
          title="Falta la verificación en dos pasos (AAL2)"
          tone="warning"
        >
          Tu sesión actual es {aal ?? "desconocida"}. La base también rechazará la
          aprobación hasta que completes la verificación en dos pasos.
        </StatusCard>
      )}

      <section>
        <h2 className="mb-2 text-[13px] font-semibold text-sys-strong">Qué se va a registrar</h2>
        <dl className="divide-y divide-sys-line rounded-lg bg-sys-column text-[13px]">
          {Object.entries(operation.normalizedPayload).map(([key, value]) => (
            <Detail
              key={key}
              label={fieldLabel(key)}
              value={value === null || value === "" ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}
            />
          ))}
        </dl>
      </section>

      {operation.status === "awaiting_approval" && (
        <section>
          <p className="mb-3 max-w-[70ch] text-[13px] leading-5 text-sys-dim">
            Aprobar vale solo para estos datos exactos. Este paso no registra el gasto:
            habilita a la aplicación a registrarlo.
          </p>
          <ApprovalButton
            operationId={operation.operationId}
            payloadHash={operation.payloadHash}
            disabled={!canApprove}
            disabledReason={
              insufficientAal
                ? "Completá autenticación multifactor antes de aprobar."
                : operationIsExpired(operation)
                  ? "La operación expiró."
                  : undefined
            }
          />
        </section>
      )}

      <section className="border-t border-sys-line pt-5">
        <h2 className="mb-2 text-[13px] font-semibold text-sys-strong">Datos de la solicitud</h2>
        <dl className="divide-y divide-sys-line rounded-lg bg-sys-column text-[13px]">
          <Detail label="Estado" value={STATUS_LABELS[operation.status]} />
          <Detail label="Vence" value={formatExpiration(operation.expiresAt)} />
          <Detail label="Riesgo" value={String(operation.riskLevel)} />
          <Detail label="Hash de los datos" value={operation.payloadHash} mono />
        </dl>
        <details className="mt-2 text-[12px] text-sys-dim">
          <summary className="w-fit cursor-pointer py-1 hover:text-sys-strong">Ver los datos exactos (JSON)</summary>
          <pre className="mt-1 max-h-[28rem] overflow-auto rounded-lg bg-sys-column p-4 font-mono text-[12px] leading-5 text-sys-soft">
            {JSON.stringify(operation.normalizedPayload, null, 2)}
          </pre>
        </details>
      </section>
    </div>
  )
}

function Detail({
  label,
  value,
  mono = false,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className="grid gap-x-4 px-3 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:px-4">
      <dt className="text-sys-dim">{label}</dt>
      <dd className={`break-words text-sys-strong ${mono ? "break-all font-mono text-[12px]" : ""}`}>{value}</dd>
    </div>
  )
}
