"use client"

import { useState, useMemo, useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight, Calendar, Plus, X, Sparkles, Loader2, Trash2 } from "lucide-react"
import { createClient } from "@/lib/sistema/supabase/client"
import { cn } from "@/lib/sistema/utils"
import { buildEventTimestamp, formatDateKey, getEventDateKey, getEventTime, getLocalDateKey, getTaskDeadlineDateKey } from "@/lib/sistema/task-deadlines"
import { describeWriteError } from "@/lib/sistema/task-writes"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import type { TaskWithProject } from "@/lib/sistema/hooks/useAllTasks"
import type { CalendarEvent } from "@/types/sistema"
import { PRIORITY_COLORS, EVENT_TYPE_COLORS, EVENT_TYPE_LABELS } from "@/types/sistema"
import AICalendarModal, { type ImportedEvent } from "./ai-calendar-modal"
import { EventDetailModal } from "./event-detail-modal"
import { useToast } from "@/components/ui/toast-provider"
import { trackExperienceMetric } from "@/lib/sistema/experience-metrics"

import { ManualEventModal } from "./manual-event-modal"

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
  const headerActionButtonClass = "flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs transition-colors"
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
    onCurrentDateChange(date)
  }
  const prevMonth = () => changeMonth(new Date(year, month - 1, 1, 12))
  const nextMonth = () => changeMonth(new Date(year, month + 1, 1, 12))
  const goToToday = () => {
    onCurrentDateChange(new Date(`${todayStr}T12:00:00`))
    setSelectedDate(todayStr)
  }
  const bulkDeleteRef = useDialog<HTMLDivElement>(showBulkDeleteModal, () => setShowBulkDeleteModal(false))

  // En el celular el detalle del día queda debajo de la grilla.
  useEffect(() => {
    if (selectedDate && window.matchMedia("(max-width: 1023px)").matches) {
      dayPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    }
  }, [selectedDate])

  // Build map of date -> items
  const dateItems = useMemo(() => {
    const map = new Map<string, { tasks: TaskWithProject[]; events: (CalendarEvent & { project?: ProjectWithLogo })[] }>()

    for (const task of tasks) {
      const d = getTaskDeadlineDateKey(task)
      if (!task.completed && d) {
        if (!map.has(d)) map.set(d, { tasks: [], events: [] })
        map.get(d)!.tasks.push(task)
      }
    }

    for (const event of events) {
      const d = getEventDateKey(event)
      if (!map.has(d)) map.set(d, { tasks: [], events: [] })
      map.get(d)!.events.push(event)
    }

    return map
  }, [tasks, events])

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

  const weekDays = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]

  // Generate calendar cells
  const cells: { day: number | null; dateStr: string | null }[] = []
  for (let i = 0; i < firstDayOfWeek; i++) cells.push({ day: null, dateStr: null })
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    cells.push({ day: d, dateStr })
  }

  return (
    <div className="flex flex-1 flex-col overflow-y-auto lg:flex-row">
      {/* Calendar Grid */}
      <div className="flex-1 p-3 sm:p-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4 sm:mb-6">
          <div className="flex items-center gap-3">
            <Calendar className="h-5 w-5 text-quepia-cyan" />
            <h2 className="text-lg font-semibold text-white capitalize">{monthName}</h2>
            {(tasksLoading || loading) && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/30" aria-label="Cargando" />}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setShowManualModal(true)}
              className={cn(headerActionButtonClass, "bg-quepia-cyan font-medium text-black hover:bg-quepia-cyan/90")}
            >
              <Plus className="h-3.5 w-3.5" />
              Crear
            </button>
            <button
              onClick={() => setShowAIModal(true)}
              className={cn(headerActionButtonClass, "bg-white/[0.05] text-white/70 hover:bg-white/[0.08] hover:text-white")}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Planificar con IA
            </button>
            <button
              onClick={() => { setBulkDeleteProjectFilter(""); setShowBulkDeleteModal(true) }}
              disabled={loading || Boolean(error) || monthEvents.length === 0}
              className={cn(headerActionButtonClass, "text-white/50 hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40")}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpiar mes
            </button>
            <button onClick={goToToday} className={cn(headerActionButtonClass, "bg-white/[0.05] text-white/60 hover:bg-white/[0.08] hover:text-white")}>
              Hoy
            </button>
            <button onClick={prevMonth} aria-label="Mes anterior" className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-white/[0.06]">
              <ChevronLeft className="h-4 w-4 text-white/40" />
            </button>
            <button onClick={nextMonth} aria-label="Mes siguiente" className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-white/[0.06]">
              <ChevronRight className="h-4 w-4 text-white/40" />
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-500/20 px-3 py-2 text-sm text-red-300">
            No se pudieron cargar los eventos de este mes.
            <button onClick={onRefresh} className="shrink-0 rounded px-2 py-1 text-xs font-semibold hover:bg-white/[0.06]">Reintentar</button>
          </div>
        )}

        {/* Week headers */}
        <div className="grid grid-cols-7 gap-1 mb-2">
          {weekDays.map(d => (
            <div key={d} className="text-center text-[9px] sm:text-[10px] font-semibold text-white/25 uppercase py-0.5 sm:py-1">
              {d}
            </div>
          ))}
        </div>

        {/* Days grid */}
        <div className="grid grid-cols-7 gap-1">
          {cells.map((cell, i) => {
            if (!cell.day || !cell.dateStr) {
              return <div key={`empty-${i}`} className="aspect-square" />
            }

            const items = dateItems.get(cell.dateStr)
            const isToday = cell.dateStr === todayStr
            const isSelected = cell.dateStr === selectedDate
            const hasItems = items && (items.tasks.length > 0 || items.events.length > 0)

            return (
              <button
                key={cell.dateStr}
                onClick={() => setSelectedDate(isSelected ? null : cell.dateStr)}
                aria-pressed={isSelected}
                aria-label={`${formatDateKey(cell.dateStr, { weekday: "long", day: "numeric", month: "long" })}${hasItems ? `, ${items.tasks.length} tareas y ${items.events.length} eventos` : ""}`}
                className={cn(
                  "aspect-square rounded-lg flex flex-col items-start justify-start p-1 sm:p-1.5 transition-all relative group/cell overflow-hidden",
                  isSelected
                    ? "bg-quepia-cyan/10 border border-quepia-cyan/30"
                    : isToday
                      ? "bg-white/[0.06] border border-white/[0.1]"
                      : "hover:bg-white/[0.04] border border-transparent"
                )}
              >
                <span className={cn(
                  "text-[10px] sm:text-xs font-medium mb-0.5 sm:mb-1",
                  isToday ? "text-quepia-cyan" : isSelected ? "text-white" : "text-white/60"
                )}>
                  {cell.day}
                </span>

                {hasItems && (
                  <>
                    {/* Mobile: dots only */}
                    <div className="mt-auto flex flex-wrap gap-1 sm:hidden">
                      {[
                        ...items.tasks.map(t => ({ id: t.id, color: PRIORITY_COLORS[t.priority] })),
                        ...items.events.map(e => ({ id: e.id, color: e.color }))
                      ].slice(0, 4).map((item) => (
                        <span
                          key={item.id}
                          className="inline-block w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />
                      ))}
                      {(items.tasks.length + items.events.length) > 4 && (
                        <span className="text-[9px] text-white/40 font-medium leading-none">+</span>
                      )}
                    </div>

                    {/* Desktop: detailed items */}
                    <div className="hidden sm:flex w-full flex-1 flex-col gap-1 overflow-hidden">
                      {[
                        ...items.tasks.map(t => ({
                          id: t.id,
                          color: PRIORITY_COLORS[t.priority],
                          label: t.project?.nombre || t.titulo,
                          title: t.titulo,
                          projectC: t.project?.color,
                          logo: t.project?.logo_url,
                          isTask: true
                        })),
                        ...items.events.map(e => ({
                          id: e.id,
                          color: e.color,
                          label: e.project?.nombre || e.titulo,
                          title: e.titulo,
                          projectC: e.project?.color,
                          logo: e.project?.logo_url,
                          isTask: false
                        }))
                      ].slice(0, 3).map((item) => (
                        <div key={item.id} className="flex items-center gap-1.5 w-full bg-white/[0.03] border border-white/5 px-1.5 py-1 rounded hover:bg-white/10 transition-colors">
                          {item.logo ? (
                            <img src={item.logo} alt="" className="w-3.5 h-3.5 rounded-full object-cover shrink-0 bg-white/5" />
                          ) : (
                            <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: item.projectC || item.color }} />
                          )}
                          <span className="text-[9px] text-white/80 truncate font-medium leading-none">
                            {item.title}
                          </span>
                        </div>
                      ))}
                      {(items.tasks.length + items.events.length) > 3 && (
                        <div className="px-1 pt-0.5">
                          <span className="text-[9px] text-white/40 font-medium">
                            +{(items.tasks.length + items.events.length) - 3} más
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </button>
            )
          })}
        </div>

        {/* Legend */}
        <div className="mt-6 flex flex-wrap gap-2 sm:gap-4 text-[9px] sm:text-[10px] text-white/30">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-red-500" />
            <span>Urgente</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-orange-500" />
            <span>Alta</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full bg-yellow-500" />
            <span>Media</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="h-2 w-2 rounded-full bg-[#a78bfa]" />
            <span>Efeméride compartida</span>
          </div>
          {Object.entries(EVENT_TYPE_LABELS).map(([key, label]) => (
            <div key={key} className="flex items-center gap-1.5">
              <div className="w-2 h-2 rounded-full" style={{ backgroundColor: EVENT_TYPE_COLORS[key as keyof typeof EVENT_TYPE_COLORS] }} />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Side panel for selected date */}
      {selectedDate && (
        <div ref={dayPanelRef} className="w-full overflow-y-auto border-t border-white/[0.06] bg-white/[0.01] p-4 lg:w-80 lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">
              {formatDateKey(selectedDate, { weekday: "long", day: "numeric", month: "long" })}
            </h3>
            <button onClick={() => setSelectedDate(null)} aria-label="Cerrar el día" className="rounded-lg p-2 transition-all duration-200 hover:bg-white/[0.06]">
              <X className="h-3.5 w-3.5 text-white/30" />
            </button>
          </div>

          {!selectedItems || (selectedItems.tasks.length === 0 && selectedItems.events.length === 0) ? (
            <div className="flex flex-col items-center justify-center py-8">
              <p className="text-sm text-white/30 mb-3">Sin actividad para este día</p>
              <button
                onClick={() => setShowManualModal(true)}
                className="flex min-h-10 items-center gap-1.5 rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/60 transition-all duration-200 hover:bg-white/[0.08] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Crear evento
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <button
                onClick={() => setShowManualModal(true)}
                className="flex min-h-10 w-full items-center gap-1.5 rounded-lg px-2.5 text-xs text-white/50 transition-colors hover:bg-white/[0.04] hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Crear evento este día
              </button>
              {selectedItems.tasks.length > 0 && (
                <div>
                  <h4 className="text-[10px] font-semibold text-white/25 uppercase tracking-wider mb-2">
                    Tareas ({selectedItems.tasks.length})
                  </h4>
                  <div className="space-y-1">
                    {selectedItems.tasks.map(task => (
                      <button
                        key={task.id}
                        onClick={() => onTaskClick(task)}
                        className="flex min-h-10 w-full items-center gap-2 rounded-xl p-2.5 text-left transition-all duration-200 hover:bg-white/[0.04]"
                      >
                        <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: PRIORITY_COLORS[task.priority] }} />
                        <span className="text-xs text-white/70 truncate flex-1">{task.titulo}</span>
                        {task.project && (
                          <div className="flex items-center gap-1.5 px-1.5 py-0.5 rounded shrink-0 bg-white/5 border border-white/5">
                            {task.project.logo_url ? (
                              <img src={task.project.logo_url} alt="" className="w-3 h-3 rounded-full object-cover" />
                            ) : (
                              <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: task.project.color }} />
                            )}
                            <span className="text-[9px] text-white/60">
                              {task.project.nombre}
                            </span>
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedItems.events.length > 0 && (
                <div>
                  <h4 className="text-[10px] font-semibold text-white/25 uppercase tracking-wider mb-2">
                    Eventos ({selectedItems.events.length})
                  </h4>
                  <div className="space-y-1">
                    {selectedItems.events.map(event => (
                      <button
                        key={event.id}
                        disabled={event.source === "efemeride"}
                        onClick={() => setSelectedEvent(event)}
                        className="flex min-h-10 w-full items-center gap-2 rounded-lg p-2.5 text-left transition-colors enabled:hover:bg-white/[0.06]"
                      >
                        <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: event.color }} />
                        <div className="flex-1 min-w-0">
                          <span className="text-xs text-white/70 truncate block">{event.titulo}</span>
                          <span className="text-[9px] text-white/30">
                            {event.source === "efemeride" ? "Efeméride compartida" : [getEventTime(event), EVENT_TYPE_LABELS[event.tipo]].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                        {event.project && (
                          <div className="flex items-center gap-1.5 px-1.5 py-0.5 rounded shrink-0 bg-white/5 border border-white/5">
                            {event.project.logo_url ? (
                              <img src={event.project.logo_url} alt="" className="w-3 h-3 rounded-full object-cover" />
                            ) : (
                              <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: event.project.color }} />
                            )}
                            <span className="text-[9px] text-white/60">
                              {event.project.nombre}
                            </span>
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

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
        navigationEvents={navigableEvents}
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
      {showBulkDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setShowBulkDeleteModal(false)} />
          <div ref={bulkDeleteRef} role="alertdialog" aria-modal="true" aria-label="Limpiar mes" className="relative z-50 max-h-[90svh] w-full overflow-y-auto rounded-t-xl border border-white/10 bg-[#141414] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:max-w-md sm:rounded-xl sm:p-5">
            <h3 className="text-white font-semibold mb-1">Limpiar mes</h3>
            <p className="text-xs text-white/40 mb-4">
              Elegí de quién borrar los eventos de {monthName}. Las tareas y las efemérides no se tocan.
            </p>

            {/* Project filter */}
            <div className="mb-4">
                <label htmlFor="bulk-delete-project" className="mb-1.5 block text-xs text-white/50">
                  Cliente
                </label>
                <select
                  id="bulk-delete-project"
                  value={bulkDeleteProjectFilter}
                  onChange={(e) => setBulkDeleteProjectFilter(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-sm text-white/80 outline-none transition-all duration-200 focus:border-quepia-cyan/30"
                >
                  <option value="">Elegir…</option>
                  {projects
                    .map(p => ({ ...p, count: monthEvents.filter((event) => event.project_id === p.id).length }))
                    .filter(p => p.count > 0)
                    .map(p => (
                      <option key={p.id} value={p.id}>{p.nombre} ({p.count})</option>
                    ))}
                  <option value="all">Todos los clientes ({monthEvents.length})</option>
                </select>
            </div>

            {eventsToDelete.length > 0 && (
              <>
                <ul className="mb-3 max-h-64 divide-y divide-white/[0.05] overflow-y-auto rounded-lg border border-white/[0.08]">
                  {eventsToDelete.map((event) => (
                    <li key={event.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                      <span className="w-12 shrink-0 tabular-nums text-white/40">{formatDateKey(getEventDateKey(event))}</span>
                      <span className="min-w-0 flex-1 truncate text-white/80">{event.titulo}</span>
                      {bulkDeleteProjectFilter === "all" && (
                        <span className="max-w-28 shrink-0 truncate text-white/40">{event.project?.nombre}</span>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="mb-4 text-xs text-red-300">No se puede deshacer. También se borran los comentarios de estos eventos.</p>
              </>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => setShowBulkDeleteModal(false)}
                className="min-h-11 flex-1 rounded-xl py-2 text-sm text-white/50 transition-all duration-200 hover:bg-white/[0.05] hover:text-white"
              >
                Cancelar
              </button>
              <button
                onClick={() => handleBulkDelete()}
                disabled={bulkDeleting || eventsToDelete.length === 0}
                className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-500/80 py-2 text-sm text-white transition-all duration-200 hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {bulkDeleting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    {eventsToDelete.length === 0 ? "Eliminar" : eventsToDelete.length === 1 ? "Eliminar 1 evento" : `Eliminar ${eventsToDelete.length} eventos`}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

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
