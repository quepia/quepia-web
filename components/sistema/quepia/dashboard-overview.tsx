"use client"

import { useMemo, useState, useEffect, useCallback } from "react"
import Link from "next/link"
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  FolderOpen,
  TrendingUp,
  Calendar,
  ArrowRight,
  Eye,
  Activity,
  Bot,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { compareTaskDeadlines, compareTaskPriority, diffDateKeys, formatDateKey, formatRelativeDateKey, getEventDateKey, getEventTime, getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { CalendarEvent } from "@/types/sistema"
import type { ProjectWithChildren } from "@/types/sistema"
import { PRIORITY_COLORS } from "@/types/sistema"
import { flattenWorkProjects } from "@/lib/sistema/project-tree"
import { isReferenceColumn } from "@/lib/sistema/task-filters"
import { describeApproval } from "@/lib/sistema/pending-approvals"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"

interface DashboardOverviewProps {
  tasks: TaskWithProject[]
  events: (CalendarEvent & { project?: { id: string; nombre: string; color: string } })[]
  eventsLoading?: boolean
  onTaskClick: (task: TaskWithProject) => void
  onViewChange: (view: string) => void
  onProjectOpen: (projectId: string) => void
  projects: ProjectWithChildren[]
  mostVisitedProjectId?: string | null
  userRole?: string
  showMcpSetup?: boolean
}

interface PendingAsset {
  id: string
  nombre: string
  approval_status: string
  current_version: number
  updated_at: string
  task?: {
    titulo: string
  }
  versions?: {
    file_url: string
    thumbnail_url?: string | null
  }[]
}

export function DashboardOverview({ tasks, events, eventsLoading = false, onTaskClick, onViewChange, onProjectOpen, projects, mostVisitedProjectId, userRole, showMcpSetup = false }: DashboardOverviewProps) {
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([])
  const [pendingTotals, setPendingTotals] = useState({ pending: 0, changes: 0 })
  const { confirm } = useConfirm()
  const { toast } = useToast()
  const [isApprovingAll, setIsApprovingAll] = useState(false)
  const cardClass = "rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4 shadow-sm sm:p-5"
  const rowActionClass = "min-h-11 w-full rounded-xl px-3 py-2.5 text-left transition-all duration-200 hover:bg-white/[0.06]"

  const todayStr = getLocalDateKey()

  const loadPendingAssets = useCallback(async () => {
    try {
      const { getPendingAssets } = await import("@/lib/sistema/actions/assets")
      const res = await getPendingAssets()
      if (res.success && res.data) {
        setPendingAssets(res.data)
        setPendingTotals({ pending: res.pendingTotal || 0, changes: res.changesTotal || 0 })
      }
    } catch (error) {
      console.error("Error loading pending assets:", error)
    }
  }, [])

  useEffect(() => {
    loadPendingAssets()
  }, [loadPendingAssets])

  const todayTasks = useMemo(() => {
    return tasks
      .filter(t => !t.completed && getTaskDeadlineDateKey(t) === todayStr)
      .sort(compareTaskPriority)
  }, [tasks, todayStr])

  const overdueTasks = useMemo(() => {
    return tasks
      .filter(t => {
        const deadline = getTaskDeadlineDateKey(t)
        return Boolean(!t.completed && deadline && deadline < todayStr)
      })
      .sort(compareTaskDeadlines)
  }, [tasks, todayStr])

  const upcomingTasks = useMemo(() => {
    const nextWeekStr = shiftDateKey(todayStr, 7)
    return tasks
      .filter(t => {
        const deadline = getTaskDeadlineDateKey(t)
        return Boolean(!t.completed && deadline && deadline > todayStr && deadline <= nextWeekStr)
      })
      .sort(compareTaskDeadlines)
      .slice(0, 5)
  }, [tasks, todayStr])

  const upcomingEvents = useMemo(() => {
    const nextWeekStr = shiftDateKey(todayStr, 7)
    return events
      .filter(e => getEventDateKey(e) >= todayStr && getEventDateKey(e) <= nextWeekStr)
      .slice(0, 5)
  }, [events, todayStr])

  const undatedCount = useMemo(
    () => tasks.filter((task) => !task.completed && !getTaskDeadlineDateKey(task) && !isReferenceColumn(task.column?.nombre)).length,
    [tasks]
  )

  const quickAccessProjects = useMemo(() => {
    const sortedProjects = flattenWorkProjects(projects).sort((a, b) =>
      a.nombre.localeCompare(b.nombre, "es", { sensitivity: "base" })
    )

    if (!mostVisitedProjectId) return sortedProjects

    const mostVisitedIndex = sortedProjects.findIndex(project => project.id === mostVisitedProjectId)
    if (mostVisitedIndex <= 0) return sortedProjects

    const [mostVisited] = sortedProjects.splice(mostVisitedIndex, 1)
    sortedProjects.unshift(mostVisited)
    return sortedProjects
  }, [projects, mostVisitedProjectId])

  const recentActivity = useMemo(() => {
    return tasks
      .map(task => {
        const activityDate = task.completed_at || task.updated_at || task.created_at
        return {
          task,
          activityDate,
          type: task.completed && task.completed_at ? "completed" : "updated",
        }
      })
      .filter(
        (item): item is { task: TaskWithProject; activityDate: string; type: "completed" | "updated" } =>
          Boolean(item.activityDate)
      )
      .sort((a, b) => new Date(b.activityDate).getTime() - new Date(a.activityDate).getTime())
      .slice(0, 6)
  }, [tasks])

  const completedThisWeek = useMemo(() => {
    const weekAgo = shiftDateKey(todayStr, -7)
    return tasks.filter((task) => task.completed && task.completed_at && getLocalDateKey(new Date(task.completed_at)) >= weekAgo).length
  }, [tasks, todayStr])

  const activeWorkCount = useMemo(() => tasks.filter(t => !t.completed).length, [tasks])
  const atRiskCount = useMemo(
    () => overdueTasks.length + pendingTotals.changes,
    [overdueTasks.length, pendingTotals.changes]
  )
  // Los que tienen cambios pedidos se muestran, pero nunca entran en la aprobación.
  const approvableAssets = useMemo(
    () => pendingAssets.filter(asset => asset.approval_status === "pending_review"),
    [pendingAssets]
  )
  const reviewTotal = pendingTotals.pending + pendingTotals.changes

  const formatDate = (dateKey: string) =>
    Math.abs(diffDateKeys(todayStr, dateKey)) <= 1
      ? formatRelativeDateKey(dateKey, todayStr)
      : formatDateKey(dateKey, { weekday: "short", day: "numeric", month: "short" })

  const daysUntil = (dateKey: string) => {
    const diff = diffDateKeys(todayStr, dateKey)
    if (diff < -1) return `Hace ${Math.abs(diff)} días`
    if (diff > 1) return `En ${diff} días`
    return formatRelativeDateKey(dateKey, todayStr)
  }

  const formatActivityDate = (value: string) => daysUntil(getLocalDateKey(new Date(value)))

  const handleApproveAllPending = async () => {
    const selection = approvableAssets
    if (isApprovingAll || selection.length === 0) return

    const remaining = pendingTotals.pending - selection.length
    const accepted = await confirm({
      title: selection.length === 1 ? "¿Aprobar este archivo?" : `¿Aprobar estos ${selection.length} archivos?`,
      description: [
        `${selection.map(asset => asset.nombre).join(", ")}.`,
        remaining > 0 ? `Otros ${remaining} en revisión que no se ven acá quedan como están.` : "",
      ].filter(Boolean).join(" "),
      confirmText: "Aprobar",
      tone: "success",
    })
    if (!accepted) return

    setIsApprovingAll(true)
    try {
      const { approvePendingAssets } = await import("@/lib/sistema/actions/assets")
      const result = await approvePendingAssets(selection.map(asset => ({ id: asset.id, version: asset.current_version })))
      if (result.success) {
        toast(describeApproval(result.approved, result.skipped))
      } else {
        toast({ title: "No se pudieron aprobar los archivos", description: result.error, variant: "error" })
      }
      await loadPendingAssets()
    } catch (error) {
      console.error("Error approving pending reviews:", error)
      toast({ title: "No se pudieron aprobar los archivos", description: "No hay conexión con el servidor.", variant: "error" })
    } finally {
      setIsApprovingAll(false)
    }
  }

  return (
    <div className="flex-1 space-y-5 overflow-y-auto p-3 sm:space-y-6 sm:p-6">
      {showMcpSetup ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-quepia-cyan/20 bg-gradient-to-br from-quepia-cyan/10 via-white/[0.035] to-quepia-purple/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex min-w-0 items-start gap-3">
            <div className="shrink-0 rounded-xl border border-quepia-cyan/20 bg-quepia-cyan/10 p-2.5 text-quepia-cyan">
              <Bot className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Configurar MCP
              </h2>
              <p className="mt-1 text-sm leading-6 text-white/55">
                Conectá un asistente compatible para consultar la contabilidad
                y preparar gastos con los controles de Quepia.
              </p>
            </div>
          </div>
          <Link
            href="/sistema/mcp"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-quepia-cyan/15 px-4 py-2.5 text-sm font-semibold text-quepia-cyan transition-colors hover:bg-quepia-cyan/25"
          >
            Configurar MCP
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-3">
          <p className="text-[10px] uppercase tracking-wider text-white/35">Trabajo activo</p>
          <p className="mt-1 text-xl font-semibold text-white">{activeWorkCount}</p>
        </div>
        <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3">
          <p className="text-[10px] uppercase tracking-wider text-red-300/70">Riesgo</p>
          <p className="mt-1 text-xl font-semibold text-red-300">{atRiskCount}</p>
        </div>
        <div className="rounded-xl border border-orange-500/20 bg-orange-500/10 p-3">
          <p className="text-[10px] uppercase tracking-wider text-orange-300/70">En revisión</p>
          <p className="mt-1 text-xl font-semibold text-orange-300">{pendingTotals.pending}</p>
        </div>
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3">
          <p className="text-[10px] uppercase tracking-wider text-emerald-300/70">Completadas (7d)</p>
          <p className="mt-1 text-xl font-semibold text-emerald-300">{completedThisWeek}</p>
        </div>
      </div>

      {undatedCount > 0 && (
        <button
          onClick={() => onViewChange("today")}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-white/[0.06] px-3 py-2 text-left text-sm text-white/70 transition-colors hover:bg-white/[0.04]"
        >
          <span>{undatedCount === 1 ? "Hay 1 tarea pendiente sin fecha" : `Hay ${undatedCount} tareas pendientes sin fecha`}</span>
          <span className="flex shrink-0 items-center gap-1 text-xs text-quepia-cyan">Ordenarlas <ArrowRight className="h-3 w-3" /></span>
        </button>
      )}

      {/* Quick Access */}
      <div className={cardClass}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-quepia-cyan" />
            Acceso rápido
          </h3>
          <button
            onClick={() => onViewChange("portfolio")}
            className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-quepia-cyan transition-all duration-200 hover:bg-white/[0.04]"
          >
            Avance de clientes <ArrowRight className="h-3 w-3" />
          </button>
        </div>
        {quickAccessProjects.length > 0 ? (
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {quickAccessProjects.map((project) => (
              <button
                key={project.id}
                onClick={() => onProjectOpen(project.id)}
                className="flex w-full items-center gap-3 rounded-xl bg-white/[0.03] p-3 text-left transition-all duration-200 hover:bg-white/[0.06]"
              >
                <div className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-white/90">{project.nombre}</p>
                  <p className="text-xs text-white/40">
                    {project.id === mostVisitedProjectId ? "Más visitado" : "Cliente"}
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-white/40" />
              </button>
            ))}
          </div>
        ) : (
          <p className="py-3 text-center text-sm text-white/40">Todavía no tenés clientes asignados.</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        {/* Today's Tasks */}
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Calendar className="h-4 w-4 text-quepia-cyan" />
              Hoy ({todayTasks.length})
            </h3>
            <button onClick={() => onViewChange("today")} className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-quepia-cyan transition-all duration-200 hover:bg-white/[0.04]">
              Ver todo <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {todayTasks.length === 0 ? (
            <div className="py-3 text-center">
              <p className="text-sm text-white/30">No hay tareas para hoy</p>
              <button
                onClick={() => onViewChange("calendar")}
                className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-white/[0.06] px-3 py-2 text-xs text-white/70 transition-all duration-200 hover:bg-white/[0.1]"
              >
                Ver calendario
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {todayTasks.slice(0, 5).map(task => (
                <button
                  key={task.id}
                  onClick={() => onTaskClick(task)}
                  className={cn(rowActionClass, "flex items-center gap-3")}
                >
                  <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: PRIORITY_COLORS[task.priority] }} />
                  <span className="text-sm text-white/80 truncate flex-1">{task.titulo}</span>
                  {task.project && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/[0.06] text-white/40 shrink-0">{task.project.nombre}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Overdue Tasks */}
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <AlertTriangle className={cn("h-4 w-4", overdueTasks.length > 0 ? "text-red-400" : "text-white/30")} />
              Vencidas ({overdueTasks.length})
            </h3>
          </div>
          {overdueTasks.length === 0 ? (
            <p className="text-sm text-white/30 py-4 text-center">Sin tareas vencidas</p>
          ) : (
            <div className="space-y-2">
              {overdueTasks.slice(0, 5).map(task => (
                <button
                  key={task.id}
                  onClick={() => onTaskClick(task)}
                  className={cn(rowActionClass, "flex items-center gap-3")}
                >
                  <div className="w-2 h-2 rounded-full shrink-0 bg-red-400" />
                  <span className="text-sm text-white/80 truncate flex-1">{task.titulo}</span>
                  <span className="text-[10px] text-red-400 shrink-0">{daysUntil(getTaskDeadlineDateKey(task)!)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Upcoming Tasks */}
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-400" />
              Próximas tareas
            </h3>
            <button onClick={() => onViewChange("upcoming")} className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-quepia-cyan transition-all duration-200 hover:bg-white/[0.04]">
              Ver todo <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {upcomingTasks.length === 0 ? (
            <p className="text-sm text-white/30 py-4 text-center">Sin tareas próximas</p>
          ) : (
            <div className="space-y-2">
              {upcomingTasks.map(task => (
                <button
                  key={task.id}
                  onClick={() => onTaskClick(task)}
                  className={cn(rowActionClass, "flex items-center gap-3")}
                >
                  <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: PRIORITY_COLORS[task.priority] }} />
                  <span className="text-sm text-white/80 truncate flex-1">{task.titulo}</span>
                  <span className="text-[10px] text-white/40 shrink-0">{daysUntil(getTaskDeadlineDateKey(task)!)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Upcoming Events */}
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-400" />
              Eventos próximos
            </h3>
          </div>
          {eventsLoading && upcomingEvents.length === 0 ? (
            <p className="text-sm text-white/30 py-4 text-center">Cargando eventos...</p>
          ) : upcomingEvents.length === 0 ? (
            <p className="text-sm text-white/30 py-4 text-center">Sin eventos próximos</p>
          ) : (
            <div className="space-y-2">
              {upcomingEvents.map(event => (
                <button
                  key={event.id}
                  onClick={() => onViewChange("calendar")}
                  className={cn(rowActionClass, "flex items-center gap-3")}
                >
                  <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: event.color }} />
                  <span className="text-sm text-white/80 truncate flex-1">{event.titulo}</span>
                  <span className="text-[10px] text-white/40 shrink-0">{[formatDate(getEventDateKey(event)), getEventTime(event)].filter(Boolean).join(" · ")}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Pending Reviews Section */}
      <div className={cardClass}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Eye className="h-4 w-4 text-orange-400" />
            Revisiones Pendientes
            {reviewTotal > pendingAssets.length && (
              <span className="text-xs font-normal text-white/40">
                {pendingAssets.length} de {reviewTotal}
              </span>
            )}
          </h3>
          {approvableAssets.length > 0 && (
            <button
              onClick={handleApproveAllPending}
              disabled={isApprovingAll}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200 transition-all duration-200 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isApprovingAll ? "Aprobando..." : approvableAssets.length === 1 ? "Aprobar la que se ve" : `Aprobar las ${approvableAssets.length} que se ven`}
            </button>
          )}
        </div>
        {pendingAssets.length === 0 ? (
          <div className="py-3 text-center">
            <p className="text-sm text-white/30">No hay revisiones pendientes</p>
            <button
              onClick={() => onViewChange("upcoming")}
              className="mt-3 inline-flex min-h-10 items-center rounded-lg bg-white/[0.06] px-3 py-2 text-xs text-white/70 transition-all duration-200 hover:bg-white/[0.1]"
            >
              Ver próximos entregables
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {pendingAssets.map((asset) => (
              <div key={asset.id} className="group cursor-pointer rounded-xl border border-white/[0.04] bg-white/[0.02] p-3 transition-all duration-200 hover:bg-white/[0.04]"
                onClick={() => asset.task && onTaskClick(asset.task as unknown as TaskWithProject)}
              >
                <div className="flex items-center gap-3 mb-2">
                  {asset.versions?.[0]?.file_url && /\.(jpg|jpeg|png|gif|webp|svg|avif)(\?.*)?$/i.test(asset.versions[0].file_url) ? (
                    <div className="w-10 h-10 rounded bg-white/5 overflow-hidden shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={asset.versions[0].thumbnail_url || asset.versions[0].file_url} className="w-full h-full object-cover" alt={asset.nombre} />
                    </div>
                  ) : (
                    <div className="w-10 h-10 rounded bg-white/5 flex items-center justify-center shrink-0">
                      <FolderOpen className="w-5 h-5 text-white/20" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm text-white/90 truncate">{asset.nombre}</p>
                    <p className="text-xs text-white/40 truncate">{asset.task?.titulo}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-2">
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-400">
                    {asset.approval_status === 'changes_requested' ? 'Cambios solicitados' : 'Pendiente revisión'}
                  </span>
                  <span className="text-[10px] text-white/30">
                    {formatActivityDate(asset.updated_at)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Team Activity (Admin) */}
      {userRole === 'admin' && (
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-400" />
              Actividad reciente del equipo
            </h3>
          </div>
          {recentActivity.length === 0 ? (
            <p className="text-sm text-white/30 py-4 text-center">Sin actividad reciente</p>
          ) : (
            <div className="space-y-2">
              {recentActivity.map(({ task, activityDate, type }) => (
                <button
                  key={`${task.id}-${activityDate}`}
                  onClick={() => onTaskClick(task)}
                  className={cn(rowActionClass, "flex items-center gap-3")}
                >
                  <span className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded-full shrink-0",
                    type === "completed" ? "bg-green-500/10 text-green-400" : "bg-white/10 text-white/50"
                  )}>
                    {type === "completed" ? "Completada" : "Cambió"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-white/85 truncate">{task.titulo}</p>
                    <p className="text-xs text-white/40 truncate">
                      {task.project?.nombre || "Proyecto sin nombre"}
                      {task.assignee?.nombre ? ` · ${task.assignee.nombre}` : ""}
                    </p>
                  </div>
                  <span className="text-[10px] text-white/40 shrink-0">{formatActivityDate(activityDate)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Admin Panel Quick Access */}
      {userRole === 'admin' && (
        <div className={cardClass}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-pink-400" />
              Panel de Administración
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-5">
            <button
              onClick={() => onViewChange("admin-users")}
              className="group flex min-h-28 flex-col items-center gap-2 rounded-xl border border-white/[0.04] bg-white/[0.02] p-4 transition-all duration-200 hover:bg-white/[0.06]"
            >
              <div className="p-2 rounded-full bg-blue-500/10 text-blue-400 group-hover:scale-110 transition-transform">
                <FolderOpen className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-white/80 sm:text-sm">Usuarios</span>
            </button>

            <button
              onClick={() => onViewChange("admin-projects")}
              className="group flex min-h-28 flex-col items-center gap-2 rounded-xl border border-white/[0.04] bg-white/[0.02] p-4 transition-all duration-200 hover:bg-white/[0.06]"
            >
              <div className="p-2 rounded-full bg-purple-500/10 text-purple-400 group-hover:scale-110 transition-transform">
                <FolderOpen className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-white/80 sm:text-sm">Portfolio web</span>
            </button>

            <button
              onClick={() => onViewChange("admin-services")}
              className="group flex min-h-28 flex-col items-center gap-2 rounded-xl border border-white/[0.04] bg-white/[0.02] p-4 transition-all duration-200 hover:bg-white/[0.06]"
            >
              <div className="p-2 rounded-full bg-green-500/10 text-green-400 group-hover:scale-110 transition-transform">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-white/80 sm:text-sm">Servicios</span>
            </button>

            <button
              onClick={() => onViewChange("admin-team")}
              className="group flex min-h-28 flex-col items-center gap-2 rounded-xl border border-white/[0.04] bg-white/[0.02] p-4 transition-all duration-200 hover:bg-white/[0.06]"
            >
              <div className="p-2 rounded-full bg-orange-500/10 text-orange-400 group-hover:scale-110 transition-transform">
                <TrendingUp className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-white/80 sm:text-sm">Equipo</span>
            </button>

            <button
              onClick={() => onViewChange("admin-config")}
              className="group flex min-h-28 flex-col items-center gap-2 rounded-xl border border-white/[0.04] bg-white/[0.02] p-4 transition-all duration-200 hover:bg-white/[0.06]"
            >
              <div className="p-2 rounded-full bg-gray-500/10 text-gray-400 group-hover:scale-110 transition-transform">
                <Eye className="h-5 w-5" />
              </div>
              <span className="text-xs font-medium text-white/80 sm:text-sm">Configuración</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
