"use client"

import React, { useState } from "react"
import { X, Loader2 } from "lucide-react"
import { useToast } from "@/components/ui/toast-provider"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { describeWriteError } from "@/lib/sistema/task-writes"
import { buildEventTimestamp, getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { createClient } from "@/lib/sistema/supabase/client"
import { EVENT_TYPE_LABELS, EVENT_TYPE_COLORS, type CalendarEventType } from "@/types/sistema"

interface ProjectOption {
  id: string
  nombre: string
  color: string
}

interface ManualEventModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
  projects: ProjectOption[]
  userId: string
  preselectedDate?: string
}

const EVENT_TYPES: CalendarEventType[] = ["publicacion", "reunion", "deadline", "entrega", "otro"]

export function ManualEventModal({
  isOpen,
  onClose,
  onSuccess,
  projects,
  userId,
  preselectedDate,
}: ManualEventModalProps) {
  const { toast } = useToast()
  const dialogRef = useDialog<HTMLDivElement>(isOpen, onClose)
  const [loading, setLoading] = useState(false)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [projectId, setProjectId] = useState("")
  const [type, setType] = useState<CalendarEventType>("publicacion")
  const [date, setDate] = useState(preselectedDate || getLocalDateKey())
  const [time, setTime] = useState("09:00")
  const [allDay, setAllDay] = useState(true)

  // Reset form when opening
  React.useEffect(() => {
    if (isOpen) {
      setTitle("")
      setDescription("")
      setProjectId("")
      setType("publicacion")
      setDate(preselectedDate || getLocalDateKey())
      setTime("09:00")
      setAllDay(true)
    }
  }, [isOpen, preselectedDate])

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading || !title.trim() || !projectId || !date || (!allDay && !time)) return

    setLoading(true)
    try {
      const supabase = createClient()
      
      const fechaInicio = buildEventTimestamp(date, allDay ? null : time)
      const project = projects.find(p => p.id === projectId)
      const color = EVENT_TYPE_COLORS[type] || project?.color || "#22c55e"

      const { error } = await supabase
        .from("sistema_calendar_events")
        .insert({
          titulo: title.trim(),
          descripcion: description.trim() || null,
          project_id: projectId,
          tipo: type,
          fecha_inicio: fechaInicio,
          todo_el_dia: allDay,
          color: color,
          created_by: userId,
        })

      if (error) throw error

      toast({ title: "Evento creado", variant: "success" })
      onSuccess()
      onClose()
    } catch (err) {
      console.error("Error creating event:", err)
      toast({ title: "No se pudo crear el evento", description: describeWriteError(err), variant: "error" })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div 
        className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity" 
        onClick={onClose}
      />
      
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Nuevo evento" className="relative z-50 w-full h-[100svh] sm:h-auto sm:max-w-md bg-[#1a1a1a] border-0 sm:border sm:border-white/10 rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col sm:max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-white/10">
          <h2 className="text-lg font-semibold text-white">Nuevo evento</h2>
          <button 
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1 rounded hover:bg-white/10 text-white/50 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form */}
        <form id="manual-event-form" onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 overflow-y-auto">
          {/* Title */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60 uppercase tracking-wide">Título</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Publicación Instagram"
              data-autofocus
              aria-label="Título"
              className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all placeholder:text-white/20"
            />
          </div>

          {/* Project */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60 uppercase tracking-wide">Cliente</label>
            <div className="relative">
              <select
                aria-label="Proyecto"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white appearance-none focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all"
              >
                <option value="">Elegir cliente…</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id}>{p.nombre}</option>
                ))}
              </select>
              <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: projects.find(p => p.id === projectId)?.color }} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* Type */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-white/60 uppercase tracking-wide">Tipo</label>
              <select
                aria-label="Tipo"
                value={type}
                onChange={(e) => setType(e.target.value as CalendarEventType)}
                className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white appearance-none focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all"
              >
                {EVENT_TYPES.map(t => (
                  <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>
                ))}
              </select>
            </div>

            {/* Date */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-white/60 uppercase tracking-wide">Fecha</label>
              <input
                aria-label="Fecha"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all calendar-picker-indicator-invert"
              />
            </div>
          </div>

          {/* Time & All Day */}
          <div className="flex items-center gap-4">
             <label className="flex items-center gap-2 cursor-pointer select-none">
              <input 
                type="checkbox" 
                checked={allDay} 
                onChange={(e) => setAllDay(e.target.checked)} 
                className="h-4 w-4 accent-[#2AE7E4]"
              />
              <span className="text-sm text-white/80">Todo el día</span>
            </label>

            {!allDay && (
              <div className="flex-1">
                 <input
                aria-label="Hora"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all"
                />
              </div>
            )}
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-white/60 uppercase tracking-wide">Descripción</label>
            <textarea
                aria-label="Descripción"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Detalles del evento..."
              className="w-full bg-[#0a0a0a] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-quepia-cyan focus:ring-1 focus:ring-quepia-cyan/50 transition-all placeholder:text-white/20 resize-none"
            />
          </div>
        </form>

        {/* Footer */}
        <div className="p-4 border-t border-white/10 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-white/60 hover:text-white hover:bg-white/5 transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="manual-event-form"
            disabled={loading || !title.trim() || !projectId || !date || (!allDay && !time)}
            className="px-4 py-2 rounded-lg text-sm font-medium bg-quepia-cyan text-black hover:bg-quepia-cyan/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Crear evento
          </button>
        </div>
      </div>
    </div>
  )
}
