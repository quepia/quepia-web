"use client"

import { useMemo, useState, useEffect, useCallback } from "react"
import Link from "next/link"
import { ChevronRight, ImageIcon } from "lucide-react"
import { Button, EmptyState, Loading, Page, PageHeader, ROW, Section, Status, SURFACE } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { compareTaskDeadlines, compareTaskPriority, diffDateKeys, formatDateKey, formatRelativeDateKey, getEventDateKey, getEventTime, getLocalDateKey, getTaskDeadlineDateKey, shiftDateKey } from "@/lib/sistema/task-deadlines"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { CalendarEvent } from "@/types/sistema"
import type { ProjectWithChildren } from "@/types/sistema"
import { flattenWorkProjects } from "@/lib/sistema/project-tree"
import { isReferenceColumn } from "@/lib/sistema/task-filters"
import { describeApproval } from "@/lib/sistema/pending-approvals"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { LoadError } from "./load-error"
import { ProjectTable } from "./portfolio-view"
import { TaskListRow, TaskRows } from "./task-list-row"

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
    project?: { nombre: string } | null
  }
  versions?: {
    file_url: string
    thumbnail_url?: string | null
  }[]
}

const IMAGE_URL = /\.(jpg|jpeg|png|gif|webp|svg|avif)(\?.*)?$/i
/** Filas a la vista en cada parte; el resto está a un toque. */
const TASKS_SHOWN = 6
const PROJECTS_SHOWN = 12

const ADMIN_LINKS = [
  { view: "admin-users", label: "Usuarios" },
  { view: "admin-projects", label: "Portfolio web" },
  { view: "admin-services", label: "Servicios" },
  { view: "admin-team", label: "Equipo" },
  { view: "admin-config", label: "Configuración" },
]

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const LINK_ROW = "flex min-h-9 w-full items-center justify-between gap-3 rounded-md text-left text-[13px] text-sys-soft transition-colors hover:text-sys-strong [@media(pointer:coarse)]:min-h-10"

export function DashboardOverview({ tasks, events, eventsLoading = false, onTaskClick, onViewChange, onProjectOpen, projects, mostVisitedProjectId, userRole, showMcpSetup = false }: DashboardOverviewProps) {
  const [pendingAssets, setPendingAssets] = useState<PendingAsset[]>([])
  const [pendingTotals, setPendingTotals] = useState({ pending: 0, changes: 0 })
  const { confirm } = useConfirm()
  const { toast } = useToast()
  const [isApprovingAll, setIsApprovingAll] = useState(false)
  const [reviewsState, setReviewsState] = useState<"loading" | "ready" | "error">("loading")
  const [showAllProjects, setShowAllProjects] = useState(false)

  const todayStr = getLocalDateKey()

  const loadPendingAssets = useCallback(async () => {
    try {
      const { getPendingAssets } = await import("@/lib/sistema/actions/assets")
      const res = await getPendingAssets()
      if (res.success && res.data) {
        setPendingAssets(res.data)
        setPendingTotals({ pending: res.pendingTotal || 0, changes: res.changesTotal || 0 })
        setReviewsState("ready")
      } else {
        setReviewsState("error")
      }
    } catch (error) {
      console.error("Error loading pending assets:", error)
      setReviewsState("error")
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

  const isAdmin = userRole === "admin"
  const today = formatDateKey(todayStr, { weekday: "long", day: "numeric", month: "long" })
  const visibleProjects = showAllProjects ? quickAccessProjects : quickAccessProjects.slice(0, PROJECTS_SHOWN)
  const reviewSummary = [
    pendingTotals.pending > 0 && `${pendingTotals.pending} en revisión`,
    pendingTotals.changes > 0 && `${pendingTotals.changes} con cambios pedidos`,
  ].filter(Boolean).join(" · ")

  return (
    <Page>
      <PageHeader
        title={today.charAt(0).toUpperCase() + today.slice(1)}
        description={`${plural(activeWorkCount, "tarea abierta", "tareas abiertas")} · ${plural(completedThisWeek, "completada", "completadas")} en los últimos 7 días`}
        actions={<Button onClick={() => onViewChange("calendar")}>Ver calendario</Button>}
      />

      {/* En el celular las dos columnas se vuelven una sola y `order` intercala sus partes. */}
      <div className="flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_304px] xl:gap-x-10">
        <div className="contents xl:block">
          {overdueTasks.length > 0 && (
            <Section
              first
              className="order-1"
              title="Vencidas"
              count={<span className="font-medium text-sys-danger">{overdueTasks.length}</span>}
              actions={overdueTasks.length > TASKS_SHOWN && <Button variant="ghost" onClick={() => onViewChange("today")} className="-mr-3">Ver las {overdueTasks.length}</Button>}
            >
              <TaskRows>
                {overdueTasks.slice(0, TASKS_SHOWN).map((task) => (
                  <TaskListRow key={task.id} task={task} onOpen={onTaskClick} aside={<span className="text-sys-danger">{daysUntil(getTaskDeadlineDateKey(task)!)}</span>} />
                ))}
              </TaskRows>
            </Section>
          )}

          <Section
            first={overdueTasks.length === 0}
            className="order-1"
            title="Para hoy"
            count={todayTasks.length}
            actions={<Button variant="ghost" onClick={() => onViewChange("today")} className="-mr-3">Ver todo</Button>}
          >
            {todayTasks.length > 0 ? (
              <TaskRows>
                {todayTasks.slice(0, TASKS_SHOWN).map((task) => <TaskListRow key={task.id} task={task} onOpen={onTaskClick} aside="" />)}
              </TaskRows>
            ) : (
              <p className="text-[13px] text-sys-dim">{overdueTasks.length > 0 ? "Nada vence hoy. Queda ponerse al día con lo vencido." : "No hay nada vencido ni para hoy."}</p>
            )}
            {undatedCount > 0 && (
              <p className="mt-3 text-[13px] text-sys-dim">
                {undatedCount === 1 ? "Hay 1 tarea pendiente sin fecha." : `Hay ${undatedCount} tareas pendientes sin fecha.`}{" "}
                <button type="button" onClick={() => onViewChange("today")} className="text-sys-accent hover:underline [@media(pointer:coarse)]:py-2.5">Ordenarlas</button>
              </p>
            )}
          </Section>

          <Section
            className="order-2"
            title="Para revisar"
            count={reviewSummary || undefined}
            actions={approvableAssets.length > 0 && (
              <Button onClick={handleApproveAllPending} loading={isApprovingAll}>
                {isApprovingAll ? "Aprobando…" : approvableAssets.length === 1 ? "Aprobar la que se ve" : `Aprobar las ${approvableAssets.length} que se ven`}
              </Button>
            )}
          >
            {reviewsState === "error" && (
              <LoadError message="No se pudieron cargar las revisiones pendientes." onRetry={() => { setReviewsState("loading"); void loadPendingAssets() }} />
            )}
            {pendingAssets.length > 0 ? (
              <>
                <ul className={cn(SURFACE, "overflow-hidden")}>
                  {pendingAssets.map((asset) => {
                    const version = asset.versions?.[0]
                    const image = version?.file_url && IMAGE_URL.test(version.file_url) ? version.thumbnail_url || version.file_url : null
                    const needsChanges = asset.approval_status === "changes_requested"
                    return (
                      <li key={asset.id} className="border-b border-sys-line/60 last:border-0">
                        <button
                          type="button"
                          disabled={!asset.task}
                          onClick={() => asset.task && onTaskClick(asset.task as unknown as TaskWithProject)}
                          className={cn(ROW, "w-full text-left disabled:hover:bg-transparent")}
                        >
                          <span className="flex h-10 w-8 shrink-0 items-center justify-center overflow-hidden rounded bg-sys-line/60">
                            {image
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={image} className="h-full w-full object-cover" alt="" loading="lazy" />
                              : <ImageIcon className="h-4 w-4 text-sys-dim" aria-hidden />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sys-strong">{asset.nombre}</span>
                            <span className="block truncate text-[12px] text-sys-dim">{[asset.task?.project?.nombre, asset.task?.titulo].filter(Boolean).join(" · ")}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end sm:flex-row sm:items-center sm:gap-3">
                            <Status tone={needsChanges ? "danger" : "warn"}>{needsChanges ? "Cambios pedidos" : "En revisión"}</Status>
                            <span className="text-right text-[12px] tabular-nums text-sys-dim sm:w-20">{formatActivityDate(asset.updated_at)}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {reviewTotal > pendingAssets.length && (
                  <p className="mt-2 text-[12px] text-sys-dim">Se ven las {pendingAssets.length} más recientes de {reviewTotal}.</p>
                )}
              </>
            ) : reviewsState === "loading" ? (
              <Loading label="Cargando revisiones" className="justify-start py-0" />
            ) : reviewsState === "ready" && (
              <p className="text-[13px] text-sys-dim">Ninguna pieza espera revisión.</p>
            )}
          </Section>

          <Section
            className="order-4"
            title="Clientes"
            count={quickAccessProjects.length}
            actions={<Button variant="ghost" onClick={() => onViewChange("portfolio")} className="-mr-3">Avance de clientes</Button>}
          >
            {quickAccessProjects.length > 0 ? (
              <>
                <ProjectTable
                  projects={visibleProjects}
                  tasks={tasks}
                  onProjectClick={onProjectOpen}
                  showCompleted={false}
                  noteFor={(project) => project.id === mostVisitedProjectId ? "Más visitado" : null}
                />
                {quickAccessProjects.length > PROJECTS_SHOWN && (
                  <Button variant="ghost" aria-expanded={showAllProjects} onClick={() => setShowAllProjects((value) => !value)} className="mt-2">
                    {showAllProjects ? "Ver menos" : `Ver los ${quickAccessProjects.length} clientes`}
                  </Button>
                )}
              </>
            ) : (
              <EmptyState title="Todavía no tenés clientes asignados" description="Cuando te sumen a uno, aparece acá con sus cifras." />
            )}
          </Section>
        </div>

        <div className="contents xl:block">
          <Section
            className="order-3 xl:border-t-0 xl:pt-0"
            title="Próximos 7 días"
            actions={<Button variant="ghost" onClick={() => onViewChange("upcoming")} className="-mr-3">Ver todo</Button>}
          >
            {upcomingTasks.length > 0 ? (
              <TaskRows>
                {upcomingTasks.map((task) => (
                  <TaskListRow key={task.id} task={task} onOpen={onTaskClick} aside={formatDate(getTaskDeadlineDateKey(task)!)} />
                ))}
              </TaskRows>
            ) : (
              <p className="text-[13px] text-sys-dim">Ninguna tarea vence en la semana.</p>
            )}
          </Section>

          <Section className="order-3" title="Eventos">
            {upcomingEvents.length > 0 ? (
              <ul className={cn(SURFACE, "overflow-hidden")}>
                {upcomingEvents.map((event) => (
                  <li key={event.id} className="border-b border-sys-line/60 last:border-0">
                    <button type="button" onClick={() => onViewChange("calendar")} className={cn(ROW, "w-full gap-2.5 text-left")}>
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: event.color }} />
                      <span className="line-clamp-2 min-w-0 flex-1 text-sys-strong">{event.titulo}</span>
                      <span className="shrink-0 text-right text-[12px] tabular-nums text-sys-dim">
                        {formatDate(getEventDateKey(event))}
                        {getEventTime(event) && <span className="block">{getEventTime(event)}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : eventsLoading ? (
              <Loading label="Cargando eventos" className="justify-start py-0" />
            ) : (
              <p className="text-[13px] text-sys-dim">No hay eventos en la semana.</p>
            )}
          </Section>

          {isAdmin && (
            <Section className="order-5" title="Actividad del equipo">
              {recentActivity.length === 0 ? (
                <p className="text-[13px] text-sys-dim">Sin actividad reciente.</p>
              ) : (
                <ul className="-my-1.5">
                  {recentActivity.map(({ task, activityDate, type }) => (
                    <li key={`${task.id}-${activityDate}`}>
                      <button type="button" onClick={() => onTaskClick(task)} className="group block w-full rounded-md py-1.5 text-left">
                        <span className="block truncate text-[13px] text-sys-soft transition-colors group-hover:text-sys-strong">{task.titulo}</span>
                        <span className="block truncate text-[12px] text-sys-dim">
                          <span className={cn(type === "completed" && "text-sys-ok")}>{type === "completed" ? "Completada" : "Cambió"}</span>
                          {` ${formatActivityDate(activityDate).toLowerCase()} · ${task.project?.nombre || "Proyecto sin nombre"}`}
                          {task.assignee?.nombre ? ` · ${task.assignee.nombre}` : ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          {(isAdmin || showMcpSetup) && (
            <Section className="order-6" title={isAdmin ? "Administración" : "Herramientas"}>
              <ul className="-mt-2">
                {isAdmin && ADMIN_LINKS.map(({ view, label }) => (
                  <li key={view}>
                    <button type="button" onClick={() => onViewChange(view)} className={LINK_ROW}>
                      {label} <ChevronRight className="h-3.5 w-3.5 text-sys-dim" aria-hidden />
                    </button>
                  </li>
                ))}
                {showMcpSetup && (
                  <li>
                    <Link href="/sistema/mcp" className={cn(LINK_ROW, "py-2")}>
                      <span>
                        Configurar MCP
                        <span className="block text-[12px] text-sys-dim">Conectá un asistente para consultar la contabilidad y preparar gastos con los controles de Quepia.</span>
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-sys-dim" aria-hidden />
                    </Link>
                  </li>
                )}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </Page>
  )
}
