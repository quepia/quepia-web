"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, EmptyState, Status } from "@/components/sistema/ui"
import { useConfirm } from "@/components/ui/confirm-provider"
import type { McpActivityEntry, McpActivityKind } from "@/lib/mcp/activity"

interface VoidApiResponse {
  ok: boolean
  code?: string
  data?: { operation_id: string; status: string; voided_at: string | null }
  error?: { code: string; message: string }
}

const KIND_LABELS: Record<McpActivityKind, string> = {
  "accounting.create_expense": "Gasto",
  "accounting.create_income": "Cobro",
  "accounting.mark_income_paid": "Cobro marcado como pagado",
  "accounting.create_transfer": "Transferencia",
  "tasks.create_task": "Tarea nueva",
  "tasks.create_tasks_batch": "Lote de tareas",
  "tasks.update_task": "Tarea editada",
  "tasks.apply_batch_update": "Lote actualizado",
  "tasks.link_publication": "Vínculo editorial",
  "tasks.create_subtasks": "Subtareas",
  "tasks.update_subtask": "Subtarea editada",
  "tasks.set_dependencies": "Bloqueos",
  "tasks.add_links": "Links",
  "tasks.post_update": "Aviso",
  "tasks.create_column": "Columna nueva",
  "tasks.create_project": "Proyecto nuevo",
}

function formatAmount(amount: string | null, currency: string | null): string {
  if (!amount) {
    return "—"
  }
  const value = Number(amount)
  if (!Number.isFinite(value)) {
    return amount
  }
  try {
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency: currency ?? "ARS",
      minimumFractionDigits: 2,
    }).format(value)
  } catch {
    return `${currency ?? ""} ${amount}`.trim()
  }
}

function formatTimestamp(value: string | null): string {
  if (!value) {
    return "—"
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return "—"
  }
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Cordoba",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed)
}

export function ActivityList({
  entries,
  windowHours,
}: {
  entries: readonly McpActivityEntry[]
  windowHours: number
}) {
  if (entries.length === 0) {
    return (
      <EmptyState
        className="mt-5 rounded-lg bg-sys-column"
        title={`El MCP no escribió nada en las últimas ${windowHours} horas.`}
      />
    )
  }

  return (
    <ul className="mt-5 divide-y divide-sys-line rounded-lg bg-sys-column">
      {entries.map((entry) => (
        <ActivityRow key={entry.operationId} entry={entry} />
      ))}
    </ul>
  )
}

function ActivityRow({ entry }: { entry: McpActivityEntry }) {
  const router = useRouter()
  const { confirm } = useConfirm()
  const isTask = entry.module === "tasks"
  const [isVoiding, setIsVoiding] = useState(false)
  const [voided, setVoided] = useState(entry.status === "voided")
  const [message, setMessage] = useState<string | null>(null)

  async function voidOperation() {
    const accepted = await confirm({
      title: isTask ? "¿Anular este cambio?" : "¿Anular este movimiento?",
      description: isTask
        ? `Se deshace “${entry.description ?? entry.taskTitle ?? KIND_LABELS[entry.kind]}”${entry.rowCount && entry.rowCount > 1 ? ` y sus ${entry.rowCount} filas` : ""} en el tablero.`
        : `Se anula ${formatAmount(entry.amount, entry.currency)} y se corrige el saldo de la cuenta.`,
      confirmText: "Anular",
      cancelText: "Volver",
      tone: "danger",
    })
    if (!accepted) return
    setIsVoiding(true)
    setMessage(null)

    try {
      const response = await fetch(
        `/api/mcp/operations/${entry.operationId}/void`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Anulado desde el panel web" }),
        },
      )
      const result = (await response.json()) as VoidApiResponse

      if (response.status === 401) {
        const redirectTo = encodeURIComponent(window.location.pathname)
        window.location.assign(`/auth/login?redirectTo=${redirectTo}`)
        return
      }

      if (result.code === "mfa_required") {
        const redirectTo = encodeURIComponent(window.location.pathname)
        window.location.assign(`/auth/mfa?redirectTo=${redirectTo}`)
        return
      }

      if (!response.ok || !result.ok) {
        setMessage(
          result.error?.message ??
            `No se pudo anular el ${isTask ? "cambio" : "movimiento"}. Volvé a cargar la página.`,
        )
        return
      }

      setVoided(true)
      setMessage(isTask ? "Cambio anulado." : "Movimiento anulado y saldo corregido.")
      router.refresh()
    } catch {
      setMessage(
        "Se cortó la conexión y no sabemos si se anuló. Volvé a cargar la página para ver cómo quedó.",
      )
    } finally {
      setIsVoiding(false)
    }
  }

  const title = isTask
    ? (entry.description ?? entry.taskTitle ?? "Sin detalle")
    : (entry.description ?? entry.clientName ?? entry.projectName ?? "Sin detalle")
  const meta = [
    KIND_LABELS[entry.kind],
    isTask ? (entry.projectName ?? "Sin proyecto") : entry.accountName,
    isTask
      ? entry.rowCount && entry.rowCount > 1 ? `${entry.rowCount} filas` : null
      : entry.date ? `fecha ${entry.date}` : null,
    `registrado ${formatTimestamp(entry.recordedAt)}`,
  ].filter(Boolean)

  return (
    <li className="px-3 py-3 text-[13px] sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:flex-nowrap">
        <div className="min-w-0 flex-1 basis-full sm:basis-0">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <p className={`min-w-0 break-words font-medium ${voided ? "text-sys-dim line-through" : "text-sys-strong"}`}>
              {title}
            </p>
            {voided ? <Status>Anulado</Status> : entry.riskLevel === 3 ? <Status tone="warn">Revisar</Status> : null}
          </div>
          {isTask && entry.taskTitle && entry.taskTitle !== title ? (
            <p className="break-words text-sys-soft">{entry.taskTitle}</p>
          ) : null}
          <p className="mt-0.5 break-words text-[12px] text-sys-dim">{meta.join(" · ")}</p>
        </div>

        {isTask ? null : (
          <p className={`mr-auto shrink-0 font-semibold tabular-nums sm:mr-0 ${voided ? "text-sys-dim line-through" : "text-sys-strong"}`}>
            {formatAmount(entry.amount, entry.currency)}
          </p>
        )}

        {voided ? null : (
          <Button loading={isVoiding} onClick={voidOperation} aria-label={`Anular ${title}`}>
            {isVoiding ? "Anulando…" : "Anular"}
          </Button>
        )}
      </div>

      {message ? (
        <p
          className={`mt-2 text-[12px] ${voided ? "text-sys-dim" : "text-sys-warn"}`}
          role="status"
          aria-live="polite"
        >
          {message}
        </p>
      ) : entry.voidReason ? (
        <p className="mt-1 text-[12px] text-sys-dim">{entry.voidReason}</p>
      ) : null}
    </li>
  )
}
