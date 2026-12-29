"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronDown, ChevronRight, Loader2, X } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import {
  cancelClientTelegramNotification,
  getTaskClientNotificationSchedules,
  scheduleClientTelegramNotification,
} from "@/lib/sistema/actions/notifications"
import { fromDateTimeInput, toDateTimeInput } from "@/lib/sistema/zoned-datetime"
import type { AssetWithVersions, ClientNotificationSchedule, ClientNotificationScheduleStatus } from "@/types/sistema"

interface ClientNotificationSchedulerProps {
  taskId: string
  projectId: string
  userId: string
  assets: AssetWithVersions[]
}

const STATUS_LABELS: Record<ClientNotificationScheduleStatus, string> = {
  pending: "Pendiente",
  processing: "En proceso",
  sent: "Enviado",
  failed: "No se pudo enviar",
  cancelled: "Cancelado",
}

const HOUR = 60 * 60 * 1000

/** Día en Córdoba; los avisos salen a las 12. */
const dayFrom = (ms: number) => toDateTimeInput(new Date(ms).toISOString()).slice(0, 10)
const tomorrow = () => dayFrom(Date.now() + 24 * HOUR)
const firstAvailableDay = () => dayFrom(Date.now() + 12 * HOUR)

const formatDay = (value: string) =>
  new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Argentina/Cordoba" })

const countFiles = (count: number) => `${count} ${count === 1 ? "archivo" : "archivos"}`

/** Plegado no pide nada: la mayoría de las veces la ficha se abre para otra cosa. */
export function ClientNotificationScheduler(props: ClientNotificationSchedulerProps) {
  const [open, setOpen] = useState(false)
  const Icon = open ? ChevronDown : ChevronRight
  return (
    <div className="rounded-lg border border-white/[0.06]">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-white/60 hover:text-white">
        Avisos programados por Telegram
        <Icon className="h-4 w-4 text-white/40" />
      </button>
      {open && <Schedules key={props.taskId} {...props} />}
    </div>
  )
}

function Schedules({ taskId, projectId, userId, assets }: ClientNotificationSchedulerProps) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [schedules, setSchedules] = useState<ClientNotificationSchedule[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [day, setDay] = useState(tomorrow)
  const [saving, setSaving] = useState(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const assetIds = useMemo(
    () => assets.filter((asset) => !asset.access_revoked && !asset.is_reference && asset.versions?.length).map((asset) => asset.id),
    [assets]
  )

  const load = useCallback(async () => {
    const result = await getTaskClientNotificationSchedules({ taskId, limit: 8 }).catch(() => null)
    setLoadError(!result?.success)
    if (result?.success) setSchedules(result.schedules)
  }, [taskId])

  useEffect(() => { void load() }, [load])

  const handleSchedule = async () => {
    const scheduledAt = fromDateTimeInput(day && `${day}T12:00`)
    if (!scheduledAt || new Date(scheduledAt) <= new Date()) {
      toast({ title: "Elegí otro día", description: "El aviso sale a las 12 y ese horario ya pasó.", variant: "warning" })
      return
    }
    setSaving(true)
    const result = await scheduleClientTelegramNotification({ projectId, taskId, actorUserId: userId, assetIds, scheduledAt })
      .catch(() => ({ success: false as const, error: "No pudimos conectarnos. Fijate en la lista antes de volver a programarlo." }))
    setSaving(false)
    if (result.success) toast({ title: "Aviso programado", description: `${countFiles(assetIds.length)}, ${formatDay(scheduledAt)} a las 12.`, variant: "success" })
    else toast({ title: "No se pudo programar", description: result.error || "Probá de nuevo.", variant: "error" })
    await load()
  }

  const handleCancel = async (schedule: ClientNotificationSchedule) => {
    const accepted = await confirm({
      title: "¿Cancelar este aviso?",
      description: `Estaba programado para el ${formatDay(schedule.scheduled_at)}.`,
      confirmText: "Cancelar aviso",
      cancelText: "Volver",
      tone: "danger",
    })
    if (!accepted) return
    setCancellingId(schedule.id)
    const result = await cancelClientTelegramNotification({ scheduleId: schedule.id, actorUserId: userId })
      .catch(() => ({ success: false as const, error: "No pudimos conectarnos. Probá de nuevo." }))
    setCancellingId(null)
    if (!result.success) toast({ title: "No se pudo cancelar", description: result.error || "El aviso ya no está pendiente.", variant: "error" })
    await load()
  }

  return (
    <div className="space-y-3 border-t border-white/[0.06] p-3">
      {loadError && (
        <p role="alert" className="text-xs text-red-300">
          No se pudieron cargar los avisos.{" "}
          <button type="button" onClick={() => void load()} className="underline">Reintentar</button>
        </p>
      )}
      {!schedules && !loadError && <Loader2 className="h-4 w-4 animate-spin text-white/40" />}
      {schedules?.length === 0 && <p className="text-xs text-white/45">No hay avisos programados.</p>}
      {schedules && schedules.length > 0 && (
        <ul className="space-y-1.5">
          {schedules.map((schedule) => (
            <li key={schedule.id} className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="text-white/70">{formatDay(schedule.scheduled_at)} · {countFiles(schedule.asset_ids.length)}</p>
                <p className={schedule.status === "failed" ? "text-[11px] text-red-300" : "text-[11px] text-white/40"}>
                  {STATUS_LABELS[schedule.status]}{schedule.error_message ? `: ${schedule.error_message}` : ""}
                </p>
              </div>
              {schedule.status === "pending" && (
                <button
                  type="button"
                  onClick={() => void handleCancel(schedule)}
                  disabled={cancellingId === schedule.id}
                  aria-label={`Cancelar el aviso del ${formatDay(schedule.scheduled_at)}`}
                  className="rounded-md p-1.5 text-white/35 hover:text-red-300 disabled:opacity-50"
                >
                  {cancellingId === schedule.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {assetIds.length === 0 ? (
        <p className="text-xs text-white/45">Para programar un aviso, subí al menos una entrega para el cliente.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-[11px] text-white/40">Día (sale a las 12, con {countFiles(assetIds.length)})</span>
            <input
              type="date"
              value={day}
              min={firstAvailableDay()}
              onChange={(event) => setDay(event.target.value)}
              className="w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-white outline-none [color-scheme:dark] focus:border-quepia-cyan"
            />
          </label>
          <button
            type="button"
            onClick={() => void handleSchedule()}
            disabled={saving || !day}
            className="rounded-md bg-quepia-cyan px-3 py-1.5 text-xs font-medium text-black disabled:opacity-50"
          >
            {saving ? "Programando…" : "Programar"}
          </button>
        </div>
      )}
    </div>
  )
}
