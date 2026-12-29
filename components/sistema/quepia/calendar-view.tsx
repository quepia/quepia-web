"use client"

import { useCallback, useState, useMemo, useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight, ListFilter, Loader2, MoreHorizontal, Plus, Sparkles, X } from "lucide-react"
import { createClient } from "@/lib/sistema/supabase/client"
import { cn } from "@/lib/sistema/utils"
import { cardTitle } from "@/lib/sistema/board-view"
import { buildEventTimestamp, formatDateKey, getEventDateKey, getEventTime, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { describeWriteError } from "@/lib/sistema/task-writes"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { CalendarEvent, CalendarEventType } from "@/types/sistema"
import { EVENT_TYPE_LABELS, PRIORITY_LABELS } from "@/types/sistema"
import AICalendarModal, { type ImportedEvent } from "./ai-calendar-modal"
import { EventDetailModal } from "./event-detail-modal"
import { useToast } from "@/components/ui/toast-provider"
import { trackExperienceMetric } from "@/lib/sistema/experience-metrics"

import { ManualEventModal } from "./manual-event-modal"
import { BoardPopover, PanelDivider, PanelItem, PanelTitle } from "./board-popover"
import { LoadError } from "./load-error"
import { Button, EmptyState, Field, IconButton, INPUT, Modal } from "@/components/sistema/ui"

interface ProjectOption {
  id: string
  nombre: string
  color: string
}

interface ProjectWithLogo {
  id: string
  nombre: string
  color: string
  logo_url?: string | null
}

type CalendarItemEvent = CalendarEvent & { project?: ProjectWithLogo }
type DayItems = { tasks: TaskWithProject[]; events: CalendarItemEvent[] }
type ItemKind = "tarea" | "efemeride" | CalendarEventType

const KIND_LABELS: Record<ItemKind, string> = { tarea: "Tareas", ...EVENT_TYPE_LABELS, efemeride: "Efemérides" }
const eventKind = (event: CalendarItemEvent): ItemKind => event.source === "efemeride" ? "efemeride" : event.tipo
const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("es-AR") + text.slice(1)
const longDay = (dateKey: string) => capitalize(formatDateKey(dateKey, { weekday: "long", day: "numeric", month: "long" }))

/** El color es el del cliente. Tarea: círculo vacío. Evento: punto lleno. */
function Dot({ color, hollow, className }: { color?: string; hollow?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("h-2 w-2 shrink-0 rounded-full", hollow && "border-[1.5px]", className)}
      style={hollow ? { borderColor: color || "rgb(var(--sys-dim))" } : { backgroundColor: color || "rgb(var(--sys-dim))" }}
    />
  )
}

const ITEM_ROW = "flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left transition-colors enabled:hover:bg-sys-line/60 [@media(pointer:coarse)]:min-h-11"

/** Tareas y eventos de un día, para el panel lateral y la agenda del celular. */
function DayList({ items, todayKey, dateKey, onTask, onEvent }: {
  items: DayItems
  todayKey: string
  dateKey: string
  onTask: (task: TaskWithProject) => void
  onEvent: (event: CalendarItemEvent) => void
}) {
  return (
    <ul>
      {items.tasks.map((task) => (
        <li key={task.id}>
          <button type="button" onClick={() => onTask(task)} title={task.titulo} className={ITEM_ROW}>
            <Dot hollow color={task.project?.color} className="mt-[5px]" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[13px] leading-[1.4] text-sys-strong">{cardTitle(task)}</span>
              <span className="block truncate text-[12px] text-sys-dim">
                {dateKey < todayKey && <span className="font-medium text-sys-danger">Atrasada · </span>}
                {(task.priority === "P1" || task.priority === "P2") && (
                  <span className={cn("font-medium", task.priority === "P1" ? "text-sys-danger" : "text-sys-warn")}>{PRIORITY_LABELS[task.priority]} · </span>
                )}
                Tarea{task.project && ` · ${task.project.nombre}`}
              </span>
            </span>
          </button>
        </li>
      ))}
      {items.events.map((event) => (
        <li key={event.id}>
          <button type="button" disabled={event.source === "efemeride"} onClick={() => onEvent(event)} title={event.titulo} className={ITEM_ROW}>
            <Dot color={event.project?.color || event.color} className="mt-[5px]" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[13px] leading-[1.4] text-sys-strong">{event.titulo}</span>
              <span className="block truncate text-[12px] tabular-nums text-sys-dim">
                {event.source === "efemeride"
                  ? "Efeméride compartida"
                  : [getEventTime(event), EVENT_TYPE_LABELS[event.tipo], event.project?.nombre].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

interface CalendarViewProps {
  tasks: TaskWithProject[]
  events: (CalendarEvent & { project?: ProjectWithLogo })[]
  loading: boolean
  error?: string | null
  tasksLoading?: boolean
  currentDate: Date
  onCurrentDateChange: (date: Date) => void
  onTaskClick: (task: TaskWithProject) => void
  userId?: string
  userName?: string
  projects?: ProjectOption[]
  onRefresh?: () => void
}

export function CalendarView({ tasks, events, loading, error, tasksLoading = false, currentDate, onCurrentDateChange, onTaskClick, userId, userName, projects = [], onRefresh }: CalendarViewProps) {
  const { toast } = useToast()
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [showAIModal, setShowAIModal] = useState(false)
  const [showManualModal, setShowManualModal] = useState(false)
  const dayPanelRef = useRef<HTMLDivElement>(null)
  const [selectedEvent, setSelectedEvent] = useState<(CalendarEvent & { project?: ProjectWithLogo }) | null>(null)
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [bulkDeleteProjectFilter, setBulkDeleteProjectFilter] = useState<string>("")
  const [projectFilter, setProjectFilter] = useState<string | null>(null)
  const [kindFilter, setKindFilter] = useState<ItemKind | null>(null)
  const [showPastDays, setShowPastDays] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)
  /** Cuántos renglones entran en cada día según el alto disponible. */
  const [rowsPerDay, setRowsPerDay] = useState(3)
  const selectedEventId = selectedEvent?.id ?? null

  // Sync selectedEvent with events prop when it changes (e.g. after adding a comment or refresh)
  useEffect(() => {
    if (selectedEventId && events.length > 0) {
      const updatedEvent = events.find((event) => event.id === selectedEventId)
      if (updatedEvent && updatedEvent !== selectedEvent) {
        setSelectedEvent(updatedEvent)
      }
    }
  }, [events, selectedEvent, selectedEventId])

  const year = currentDate.getFullYear()
  const month = currentDate.getMonth()

  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstDayOfWeek = new Date(year, month, 1).getDay()
  const monthName = currentDate.toLocaleDateString("es-AR", { month: "long", year: "numeric" })

  const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}-`
  const todayStr = getLocalDateKey()

  const changeMonth = (date: Date) => {
    setSelectedDate(null)
    setShowPastDays(false)
    onCurrentDateChange(date)
  }
  const prevMonth = () => changeMonth(new Date(year, month - 1, 1, 12))
  const nextMonth = () => changeMonth(new Date(year, month + 1, 1, 12))
  const goToToday = () => {
    onCurrentDateChange(new Date(`${todayStr}T12:00:00`))
    setSelectedDate(todayStr)
  }

  // En el celular el detalle del día queda debajo de la grilla.
  useEffect(() => {
    if (selectedDate && window.matchMedia("(max-width: 1023px)").matches) {
      dayPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    }
  }, [selectedDate])

  const matchesFilters = useCallback(
    (projectId: string | null | undefined, kind: ItemKind) => (!projectFilter || projectId === projectFilter) && (!kindFilter || kind === kindFilter),
    [projectFilter, kindFilter]
  )

  // Build map of date -> items
  const dateItems = useMemo(() => {
    const map = new Map<string, { tasks: TaskWithProject[]; events: (CalendarEvent & { project?: ProjectWithLogo })[] }>()

    for (const task of tasks) {
      const d = getTaskDeadlineDateKey(task)
      if (!task.completed && d && matchesFilters(task.project_id, "tarea")) {
        if (!map.has(d)) map.set(d, { tasks: [], events: [] })
        map.get(d)!.tasks.push(task)
      }
    }

    for (const event of events) {
      if (!matchesFilters(event.project_id, eventKind(event))) continue
      const d = getEventDateKey(event)
      if (!map.has(d)) map.set(d, { tasks: [], events: [] })
      map.get(d)!.events.push(event)
    }

    return map
  }, [tasks, events, matchesFilters])

  // Lo que hay este mes por cliente y por tipo, sin filtrar.
  const filterOptions = useMemo(() => {
    const byProject = new Map<string, { nombre: string; color: string; count: number }>()
    const byKind = new Map<ItemKind, number>()
    const add = (project: ProjectOption | null | undefined, kind: ItemKind) => {
      byKind.set(kind, (byKind.get(kind) || 0) + 1)
      if (!project) return
      const current = byProject.get(project.id)
      byProject.set(project.id, { nombre: project.nombre, color: project.color, count: (current?.count || 0) + 1 })
    }
    for (const task of tasks) {
      if (!task.completed && getTaskDeadlineDateKey(task)?.startsWith(monthPrefix)) add(task.project, "tarea")
    }
    for (const event of events) {
      if (getEventDateKey(event).startsWith(monthPrefix)) add(event.project, eventKind(event))
    }
    return {
      projects: Array.from(byProject).sort((a, b) => a[1].nombre.localeCompare(b[1].nombre, "es")),
      kinds: (Object.keys(KIND_LABELS) as ItemKind[]).filter((kind) => byKind.has(kind)).map((kind) => [kind, byKind.get(kind) || 0] as const),
    }
  }, [tasks, events, monthPrefix])

  const selectedItems = selectedDate ? dateItems.get(selectedDate) : null
  // Lo mismo que dibuja la grilla: los eventos propios cuyo día cae en este mes.
  const monthEvents = useMemo(
    () => events.filter((event) => event.source !== "efemeride" && getEventDateKey(event).startsWith(monthPrefix)),
    [events, monthPrefix]
  )

  const navigableEvents = useMemo(() => {
    return monthEvents
      .slice()
      .sort((first, second) => {
        const byDate = getEventDateKey(first).localeCompare(getEventDateKey(second))
          || (getEventTime(first) || "").localeCompare(getEventTime(second) || "")
        if (byDate !== 0) return byDate
        return first.created_at.localeCompare(second.created_at)
      })
  }, [monthEvents])

  const eventsToDelete = useMemo(() => {
    if (!bulkDeleteProjectFilter) return []
    return navigableEvents.filter((event) => bulkDeleteProjectFilter === "all" || event.project_id === bulkDeleteProjectFilter)
  }, [bulkDeleteProjectFilter, navigableEvents])

  // Domingo a sábado, con huecos hasta completar la última semana.
  const cells: (string | null)[] = Array.from({ length: firstDayOfWeek }, () => null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${monthPrefix}${String(d).padStart(2, "0")}`)
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks = cells.length / 7

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const observer = new ResizeObserver(([entry]) => {
      setRowsPerDay(Math.max(1, Math.floor((entry.contentRect.height / weeks - 36) / 22)))
    })
    observer.observe(grid)
    return () => observer.disconnect()
  }, [weeks])

  const monthDays = cells.filter((day): day is string => Boolean(day && dateItems.has(day)))
  const inCurrentMonth = todayStr.startsWith(monthPrefix)
  const pastDays = inCurrentMonth ? monthDays.filter((day) => day < todayStr) : []
  const agendaDays = selectedDate
    ? []
    : showPastDays ? monthDays : monthDays.slice(pastDays.length)

  const filterLabel = [
    projectFilter && (projects.find((project) => project.id === projectFilter)?.nombre
      || filterOptions.projects.find(([id]) => id === projectFilter)?.[1].nombre || "Cliente"),
    kindFilter && KIND_LABELS[kindFilter],
  ].filter(Boolean).join(", ")
  const clearFilters = () => { setProjectFilter(null); setKindFilter(null) }
  const openBulkDelete = () => { setBulkDeleteProjectFilter(""); setShowBulkDeleteModal(true) }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Barra: mes, filtros y acciones */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-2 sm:px-5">
        <IconButton label="Mes anterior" onClick={prevMonth} className="-ml-1.5"><ChevronLeft className="h-4 w-4" /></IconButton>
        <IconButton label="Mes siguiente" onClick={nextMonth}><ChevronRight className="h-4 w-4" /></IconButton>
        <h1 className="ml-1 whitespace-nowrap text-[15px] font-semibold text-sys-strong" aria-live="polite">
          <span className="sm:hidden">{capitalize(currentDate.toLocaleDateString("es-AR", { month: "short" }).replace(".", ""))} {year}</span>
          <span className="max-sm:hidden">{capitalize(monthName)}</span>
        </h1>
        {(tasksLoading || loading) && <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin text-sys-dim" aria-label="Cargando" />}
        <Button variant="ghost" onClick={goToToday} className="ml-1 px-2.5">Hoy</Button>

        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <BoardPopover
            label="Filtrar por cliente o tipo"
            triggerClassName={filterLabel ? "text-sys-accent hover:text-sys-accent" : undefined}
            trigger={<><ListFilter className="h-3.5 w-3.5" /><span className="max-w-48 truncate max-sm:hidden">{filterLabel || "Filtrar"}</span></>}
          >
            {(close) => (
              <>
                {filterOptions.kinds.length > 0 && <PanelTitle>Tipo</PanelTitle>}
                {filterOptions.kinds.map(([kind, count]) => (
                  <PanelItem key={kind} checked={kindFilter === kind} count={count} onClick={() => setKindFilter(kindFilter === kind ? null : kind)}>
                    {KIND_LABELS[kind]}
                  </PanelItem>
                ))}
                {filterOptions.projects.length > 0 && <PanelTitle>Cliente</PanelTitle>}
                {filterOptions.projects.map(([id, project]) => (
                  <PanelItem key={id} checked={projectFilter === id} count={project.count} onClick={() => setProjectFilter(projectFilter === id ? null : id)}>
                    <Dot color={project.color} />
                    <span className="truncate">{project.nombre}</span>
                  </PanelItem>
                ))}
                {filterOptions.kinds.length === 0 && <p className="px-2 py-2 text-[13px] text-sys-dim">No hay nada este mes.</p>}
                {filterLabel && (
                  <>
                    <PanelDivider />
                    <PanelItem onClick={() => { clearFilters(); close() }}>Quitar filtros</PanelItem>
                  </>
                )}
              </>
            )}
          </BoardPopover>
        </div>

        <div className="flex items-center gap-1 sm:ml-auto">
          <Button variant="ghost" onClick={() => setShowAIModal(true)} className="px-2.5 max-lg:hidden">
            <Sparkles className="h-3.5 w-3.5" />
            Planificar con IA
          </Button>
          <BoardPopover
            label="Más opciones del calendario"
            align="right"
            triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10"
            trigger={<MoreHorizontal className="h-4 w-4" />}
          >
            {(close) => (
              <>
                <PanelItem className="lg:hidden" onClick={() => { close(); setShowAIModal(true) }}>Planificar con IA</PanelItem>
                <PanelItem danger disabled={loading || Boolean(error) || monthEvents.length === 0} onClick={() => { close(); openBulkDelete() }}>
                  Limpiar mes
                </PanelItem>
              </>
            )}
          </BoardPopover>
          <Button variant="primary" aria-label="Crear evento" onClick={() => setShowManualModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span className="max-sm:hidden">Crear evento</span>
          </Button>
        </div>
      </div>

      {error && (
        <div className="shrink-0 px-3 sm:px-5">
          <LoadError message="No se pudieron cargar los eventos de este mes." onRetry={() => onRefresh?.()} />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto lg:flex lg:overflow-hidden">
        <div className="lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col lg:overflow-y-auto">
          <div aria-hidden className="grid shrink-0 grid-cols-7 px-3 text-[12px] text-sys-dim sm:px-5 lg:border-b lg:border-sys-line lg:px-0">
            {["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"].map((day) => (
              <div key={day} className="py-1.5 max-lg:text-center lg:px-3">{day}</div>
            ))}
          </div>

          <div
            ref={gridRef}
            className="grid grid-cols-7 px-3 pb-2 [grid-auto-rows:44px] sm:px-5 lg:min-h-[480px] lg:flex-1 lg:p-0 lg:[grid-auto-rows:minmax(0,1fr)]"
          >
            {cells.map((day, index) => {
              const cellBorder = cn("lg:border-sys-line", index % 7 !== 6 && "lg:border-r", index < cells.length - 7 && "lg:border-b")
              if (!day) return <div key={`empty-${index}`} className={cellBorder} />

              const items = dateItems.get(day)
              const total = items ? items.tasks.length + items.events.length : 0
              const isToday = day === todayStr
              const isSelected = day === selectedDate
              const entries = items ? [
                ...items.tasks.map((task) => ({ id: task.id, hollow: true, color: task.project?.color, time: null as string | null, title: cardTitle(task), quiet: false })),
                ...items.events.map((event) => ({ id: event.id, hollow: false, color: event.project?.color || event.color, time: getEventTime(event), title: event.titulo, quiet: event.source === "efemeride" })),
              ] : []
              const shown = total > rowsPerDay ? Math.max(0, rowsPerDay - 1) : total

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDate(isSelected ? null : day)}
                  aria-pressed={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${formatDateKey(day, { weekday: "long", day: "numeric", month: "long" })}${items ? `, ${items.tasks.length} tareas y ${items.events.length} eventos` : ""}`}
                  className={cn(
                    "flex min-w-0 flex-col overflow-hidden text-left transition-colors focus-visible:!outline-offset-[-2px] max-lg:items-center max-lg:rounded-md max-lg:pt-1.5 lg:px-1.5 lg:pb-1 lg:pt-1",
                    cellBorder,
                    isSelected ? "bg-sys-card" : "hover:bg-sys-column",
                  )}
                >
                  <span className={cn(
                    "text-[13px] leading-5 tabular-nums lg:px-1.5 lg:text-[12px] lg:leading-6",
                    isToday ? "font-semibold text-sys-accent" : day < todayStr ? "text-sys-dim" : "text-sys-soft",
                  )}>
                    {Number(day.slice(8))}
                    {isToday && <span className="max-lg:hidden"> · Hoy</span>}
                  </span>

                  {/* Celular: solo puntos. El detalle está en la agenda de abajo. */}
                  <span className="mt-1 flex h-1.5 gap-1 lg:hidden">
                    {entries.slice(0, 3).map((entry) => <Dot key={entry.id} hollow={entry.hollow} color={entry.color} className="h-1.5 w-1.5" />)}
                    {total > 3 && <span className="text-[11px] leading-[6px] text-sys-dim">+</span>}
                  </span>

                  <span className="hidden w-full lg:block">
                    {entries.slice(0, shown).map((entry) => (
                      <span key={entry.id} title={entry.title} className="flex h-[22px] items-center gap-1.5 px-1.5 text-[12px]">
                        <Dot hollow={entry.hollow} color={entry.color} />
                        {entry.time && <span className="shrink-0 tabular-nums text-sys-dim">{entry.time}</span>}
                        <span className={cn("truncate", entry.quiet || (day < todayStr && !entry.hollow) ? "text-sys-dim" : "text-sys-strong")}>{entry.title}</span>
                      </span>
                    ))}
                    {total > shown && (
                      <span className="flex h-[22px] items-center px-1.5 text-[12px] text-sys-dim">{shown === 0 ? `${total} en total` : `${total - shown} más`}</span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>

          <p className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-sys-line px-5 py-2 text-[12px] text-sys-dim max-lg:hidden">
            <span className="flex items-center gap-1.5"><Dot hollow />Tarea</span>
            <span className="flex items-center gap-1.5"><Dot />Evento</span>
            <span>El color es el del cliente.</span>
          </p>
        </div>

        {/* Día elegido: panel lateral en pantalla grande, debajo de la grilla en el celular. */}
        {selectedDate && (
          <div ref={dayPanelRef} className="border-t border-sys-line px-3 py-3 sm:px-5 lg:w-80 lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-t-0 lg:px-3">
            <div className="mb-1 flex items-center justify-between gap-2 pl-2">
              <h2 className="text-[13px] font-semibold text-sys-strong">{longDay(selectedDate)}</h2>
              <IconButton label="Cerrar el día" onClick={() => setSelectedDate(null)}><X className="h-4 w-4" /></IconButton>
            </div>
            {selectedItems
              ? <DayList items={selectedItems} dateKey={selectedDate} todayKey={todayStr} onTask={onTaskClick} onEvent={setSelectedEvent} />
              : <p className="px-2 py-2 text-[13px] text-sys-dim">{filterLabel ? "Nada coincide con el filtro este día." : "No hay nada para este día."}</p>}
            <Button variant="ghost" onClick={() => setShowManualModal(true)} className="mt-1 w-full justify-start px-2 text-sys-dim">
              <Plus className="h-3.5 w-3.5" />
              Crear evento este día
            </Button>
          </div>
        )}

        {/* Agenda del celular */}
        {!selectedDate && (
          <div className="border-t border-sys-line px-3 pb-6 pt-2 sm:px-5 lg:hidden">
            {!showPastDays && pastDays.length > 0 && (
              <Button variant="ghost" onClick={() => setShowPastDays(true)} className="w-full justify-start px-2 text-sys-dim">
                {pastDays.length === 1 ? "Ver 1 día anterior" : `Ver ${pastDays.length} días anteriores`}
              </Button>
            )}
            {agendaDays.map((day) => (
              <section key={day} className="pt-3">
                <h2 className={cn("px-2 pb-0.5 text-[12px] font-medium", day === todayStr ? "text-sys-accent" : "text-sys-dim")}>
                  {day === todayStr && "Hoy · "}{longDay(day)}
                </h2>
                <DayList items={dateItems.get(day)!} dateKey={day} todayKey={todayStr} onTask={onTaskClick} onEvent={setSelectedEvent} />
              </section>
            ))}
            {agendaDays.length === 0 && !loading && !tasksLoading && !error && (
              <EmptyState
                title={filterLabel ? "Nada coincide con el filtro" : pastDays.length > 0 ? "No queda nada este mes" : "No hay nada este mes"}
                description={filterLabel ? undefined : "Tocá un día para crear un evento."}
                action={filterLabel ? <Button onClick={clearFilters}>Quitar filtros</Button> : undefined}
              />
            )}
          </div>
        )}
      </div>

      {/* Event Details Modal */}
      <EventDetailModal
        event={selectedEvent}
        isOpen={!!selectedEvent}
        onClose={() => setSelectedEvent(null)}
        onUpdate={() => {
          onRefresh?.()
        }}
        userId={userId}
        userName={userName}
        navigationEvents={navigableEvents.filter((event) => matchesFilters(event.project_id, eventKind(event)))}
        onNavigate={(event) => {
          setSelectedEvent(event)
          setSelectedDate(getEventDateKey(event))
        }}
      />

      <AICalendarModal
        isOpen={showAIModal}
        onClose={() => setShowAIModal(false)}
        projects={projects}
        onImport={handleImportToProject}
      />

      {/* Manual Event Modal */}
      <ManualEventModal
        isOpen={showManualModal}
        onClose={() => setShowManualModal(false)}
        onSuccess={() => {
          onRefresh?.()
        }}
        projects={projects}
        userId={userId || ""}
        preselectedDate={selectedDate || undefined}
      />

      {/* Bulk delete confirmation modal */}
      <Modal
        open={showBulkDeleteModal}
        onClose={() => setShowBulkDeleteModal(false)}
        size="sm"
        title="Limpiar mes"
        description={`Elegí de quién borrar los eventos de ${monthName}. Las tareas y las efemérides no se tocan.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowBulkDeleteModal(false)}>Cancelar</Button>
            <Button variant="danger" loading={bulkDeleting} disabled={eventsToDelete.length === 0} onClick={() => handleBulkDelete()}>
              {eventsToDelete.length === 0 ? "Eliminar" : eventsToDelete.length === 1 ? "Eliminar 1 evento" : `Eliminar ${eventsToDelete.length} eventos`}
            </Button>
          </>
        }
      >
        <Field label="Cliente">
          <select data-autofocus value={bulkDeleteProjectFilter} onChange={(e) => setBulkDeleteProjectFilter(e.target.value)} className={INPUT}>
            <option value="">Elegir…</option>
            {projects
              .map(p => ({ ...p, count: monthEvents.filter((event) => event.project_id === p.id).length }))
              .filter(p => p.count > 0)
              .map(p => (
                <option key={p.id} value={p.id}>{p.nombre} ({p.count})</option>
              ))}
            <option value="all">Todos los clientes ({monthEvents.length})</option>
          </select>
        </Field>

        {eventsToDelete.length > 0 && (
          <>
            <ul className="mt-4 max-h-64 divide-y divide-sys-line overflow-y-auto border-y border-sys-line">
              {eventsToDelete.map((event) => (
                <li key={event.id} className="flex items-center gap-3 py-2 text-[13px]">
                  <span className="w-12 shrink-0 tabular-nums text-sys-dim">{formatDateKey(getEventDateKey(event))}</span>
                  <span className="min-w-0 flex-1 truncate text-sys-strong">{event.titulo}</span>
                  {bulkDeleteProjectFilter === "all" && (
                    <span className="max-w-28 shrink-0 truncate text-sys-dim">{event.project?.nombre}</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[13px] text-sys-danger">No se puede deshacer. También se borran los comentarios de estos eventos.</p>
          </>
        )}
      </Modal>
    </div>
  )

  async function handleBulkDelete() {
    // Se borra exactamente lo que está en la lista del aviso, ni más ni menos.
    const ids = eventsToDelete.map((event) => event.id)
    if (ids.length === 0) return

    setBulkDeleting(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('sistema_calendar_events')
        .delete()
        .in('id', ids)
        .select('id')

      if (error) throw error

      const deleted = data?.length || 0
      setShowBulkDeleteModal(false)
      if (deleted < ids.length) {
        toast({
          title: deleted === 0 ? "No se eliminó ningún evento" : `Se eliminaron ${deleted} de ${ids.length} eventos`,
          description: "No tenés permiso sobre el resto o ya no existían.",
          variant: deleted === 0 ? "error" : "warning"
        })
      } else {
        toast({ title: deleted === 1 ? "Se eliminó 1 evento" : `Se eliminaron ${deleted} eventos`, variant: "success" })
      }
    } catch (err) {
      console.error("Error bulk deleting events:", err)
      trackExperienceMetric("errors_shown")
      toast({
        title: "No se pudieron eliminar los eventos",
        description: describeWriteError(err),
        variant: "error"
      })
    } finally {
      setBulkDeleting(false)
      onRefresh?.()
    }
  }

  /** Devuelve si se importó todo: el asistente queda abierto cuando falla. */
  async function handleImportToProject(imported: ImportedEvent[], projectId: string): Promise<boolean> {
    try {
      const eventsJson = imported.map(ev => ({
        titulo: ev.topic,
        descripcion: `**${ev.pillar}** — ${ev.format}\n\n${ev.copy_suggestion}`,
        tipo: "publicacion",
        fecha_inicio: buildEventTimestamp(ev.date.split("T")[0]),
        todo_el_dia: true,
        color: "#22c55e",
      }))

      const res = await fetch("/api/calendar-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events: eventsJson, projectId }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error || `El servidor respondió ${res.status}.`)

      toast({ title: `Se importaron ${result.count} eventos`, variant: "success" })
      const firstDate = eventsJson.map((ev) => ev.fecha_inicio).sort()[0]
      if (firstDate) changeMonth(new Date(firstDate.slice(0, 10) + "T12:00:00"))
      onRefresh?.()
      return true
    } catch (err) {
      console.error("Error importing events:", err)
      trackExperienceMetric("errors_shown")
      toast({ title: "No se pudieron importar los eventos", description: describeWriteError(err), variant: "error" })
      return false
    }
  }
}
