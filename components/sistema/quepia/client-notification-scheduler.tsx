"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronRight } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import {
  cancelClientTelegramNotification,
  getTaskClientNotificationSchedules,
  scheduleClientTelegramNotification,
} from "@/lib/sistema/actions/notifications"
import { fromDateTimeInput, toDateTimeInput } from "@/lib/sistema/zoned-datetime"
import { cn } from "@/lib/sistema/utils"
import { Button, Field, INPUT, Loading } from "../ui"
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
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-8 w-full items-center gap-1.5 text-left text-[13px] text-sys-soft hover:text-sys-strong [@media(pointer:coarse)]:min-h-10">
        <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-sys-dim transition-transform", open && "rotate-90")} aria-hidden />
        Avisos programados por Telegram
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
    <div className="space-y-3 pb-2 pl-5 pt-1 text-[13px]">
      {loadError && (
        <p role="alert" className="text-sys-danger">
          No se pudieron cargar los avisos.{" "}
          <button type="button" onClick={() => void load()} className="underline">Reintentar</button>
        </p>
      )}
      {!schedules && !loadError && <Loading label="Cargando avisos" className="justify-start py-1" />}
      {schedules?.length === 0 && <p className="text-sys-dim">No hay avisos programados.</p>}
      {schedules && schedules.length > 0 && (
        <ul className="divide-y divide-sys-line">
          {schedules.map((schedule) => (
            <li key={schedule.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5">
              <div className="min-w-0">
                <p className="tabular-nums text-sys-strong">{formatDay(schedule.scheduled_at)}<span className="text-sys-dim">, {countFiles(schedule.asset_ids.length)}</span></p>
                <p className={cn("break-words text-[12px]", schedule.status === "failed" ? "text-sys-danger" : "text-sys-dim")}>
                  {STATUS_LABELS[schedule.status]}{schedule.error_message ? `: ${schedule.error_message}` : ""}
                </p>
              </div>
              {schedule.status === "pending" && (
                <Button
                  variant="ghost"
                  onClick={() => void handleCancel(schedule)}
                  loading={cancellingId === schedule.id}
                  aria-label={`Cancelar el aviso del ${formatDay(schedule.scheduled_at)}`}
                >
                  Cancelar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {assetIds.length === 0 ? (
        <p className="text-sys-dim">Para programar un aviso, subí al menos una entrega para el cliente.</p>
      ) : (
        <div>
          <div className="flex items-end gap-2">
            <Field label="Día del aviso" className="min-w-0 flex-1 sm:max-w-48">
              <input type="date" value={day} min={firstAvailableDay()} onChange={(event) => setDay(event.target.value)} className={INPUT} />
            </Field>
            <Button onClick={() => void handleSchedule()} disabled={!day} loading={saving} className="h-[34px] [@media(pointer:coarse)]:h-[42px]">{saving ? "Programando" : "Programar"}</Button>
          </div>
          <p className="mt-1 text-[12px] text-sys-dim">Sale a las 12 con {countFiles(assetIds.length)}.</p>
        </div>
      )}
    </div>
  )
}
