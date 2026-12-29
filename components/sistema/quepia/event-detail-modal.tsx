"use client"

import { useState, useEffect, useRef } from "react"
import { createClient } from "@/lib/sistema/supabase/client"
import { buildEventTimestamp, formatDateKey, getEventDateKey, getEventTime, toTaskDeadlineTimestamp } from "@/lib/sistema/task-deadlines"
import { describeWriteError } from "@/lib/sistema/task-writes"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { ChevronLeft, ChevronRight, Send, X } from "lucide-react"
import { Button, Field, IconButton, INPUT } from "@/components/sistema/ui"
import {
    EVENT_TYPE_COLORS,
    EVENT_TYPE_LABELS,
    type CalendarEvent,
    type CalendarEventType
} from "@/types/sistema"

interface CalendarComment {
    id: string
    event_id: string
    content: string
    created_at: string
    author_name: string
    is_client: boolean
    user_id?: string | null
}

type CalendarEventWithDetails = CalendarEvent & {
    project?: { id: string; nombre: string; color: string }
    comments?: CalendarComment[]
}

interface EventDetailModalProps {
    event: CalendarEventWithDetails | null
    isOpen: boolean
    onClose: () => void
    onUpdate: () => void
    userId?: string
    userName?: string
    /** Planificaciones ordenadas cronológicamente para recorrer sin cerrar el modal. */
    navigationEvents?: CalendarEventWithDetails[]
    onNavigate?: (event: CalendarEventWithDetails) => void
}

export function EventDetailModal({ event, isOpen, onClose, onUpdate, userId, userName, navigationEvents = [], onNavigate }: EventDetailModalProps) {
    const { toast } = useToast()
    const { confirm } = useConfirm()
    const [isEditing, setIsEditing] = useState(false)
    const [loading, setLoading] = useState(false)
    const [converting, setConverting] = useState(false)

    const [formData, setFormData] = useState({
        titulo: "",
        descripcion: "",
        fecha: "",
        /** Vacía cuando el evento es de todo el día. */
        hora: "",
        tipo: "publicacion" as CalendarEventType,
        color: "#22c55e"
    })

    const [newComment, setNewComment] = useState("")
    const [sendingComment, setSendingComment] = useState(false)
    const [comments, setComments] = useState<CalendarComment[]>([])
    const commentsRequestRef = useRef(0)
    const shownEventIdRef = useRef<string | null>(null)
    const isEditingRef = useRef(false)
    useEffect(() => {
        isEditingRef.current = isEditing
    }, [isEditing])

    const navigationIndex = event ? navigationEvents.findIndex((item) => item.id === event.id) : -1
    const previousEvent = navigationIndex > 0 ? navigationEvents[navigationIndex - 1] : null
    const nextEvent = navigationIndex >= 0 && navigationIndex < navigationEvents.length - 1
        ? navigationEvents[navigationIndex + 1]
        : null

    const goToEvent = (destination: CalendarEventWithDetails | null) => {
        if (!destination || isEditing) return
        onNavigate?.(destination)
    }

    const fetchComments = async (eventId: string) => {
        const requestId = commentsRequestRef.current + 1
        commentsRequestRef.current = requestId
        try {
            const supabase = createClient()
            const { data, error } = await supabase
                .from('sistema_calendar_comments')
                .select('*')
                .eq('event_id', eventId)
                .order('created_at', { ascending: true })

            if (error) throw error
            if (requestId === commentsRequestRef.current) {
                setComments((data as CalendarComment[]) || [])
            }
        } catch (err) {
            console.error("Error fetching event comments:", err)
        }
    }

    const resetForm = (source: CalendarEventWithDetails) => {
        setIsEditing(false)
        setFormData({
            titulo: source.titulo,
            descripcion: source.descripcion || "",
            fecha: getEventDateKey(source),
            hora: getEventTime(source) || "",
            tipo: source.tipo,
            color: source.color
        })
    }

    useEffect(() => {
        if (event) {
            // Un refresco del calendario no pisa lo que se está escribiendo.
            const sameEvent = shownEventIdRef.current === event.id
            shownEventIdRef.current = event.id
            if (sameEvent && isEditingRef.current) return
            resetForm(event)
            if (sameEvent) return
            // Reset comment input when event changes
            setNewComment("")
            // Keep optimistic initial comments while loading latest
            setComments(event.comments || [])
            fetchComments(event.id)
        } else {
            shownEventIdRef.current = null
        }
    }, [event])

    useEffect(() => {
        if (!isOpen) return

        const handleKeyboardNavigation = (keyboardEvent: KeyboardEvent) => {
            if (isEditing || (keyboardEvent.key !== "ArrowLeft" && keyboardEvent.key !== "ArrowRight")) return
            if (keyboardEvent.metaKey || keyboardEvent.ctrlKey || keyboardEvent.altKey) return

            const target = keyboardEvent.target as HTMLElement | null
            if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return

            const destination = keyboardEvent.key === "ArrowLeft" ? previousEvent : nextEvent
            if (!destination) return
            keyboardEvent.preventDefault()
            onNavigate?.(destination)
        }

        window.addEventListener("keydown", handleKeyboardNavigation)
        return () => window.removeEventListener("keydown", handleKeyboardNavigation)
    }, [isEditing, isOpen, nextEvent, onNavigate, previousEvent])

    // Con cambios sin guardar, Escape sale de la edición antes que del evento.
    const dialogRef = useDialog<HTMLDivElement>(isOpen && Boolean(event), () => {
        if (isEditing && event) resetForm(event)
        else onClose()
    })

    const handleSendComment = async () => {
        if (!event || !newComment.trim() || sendingComment) return

        setSendingComment(true)
        try {
            const supabase = createClient()
            const { error } = await supabase
                .from('sistema_calendar_comments')
                .insert({
                    event_id: event.id,
                    content: newComment,
                    author_name: userName || "Equipo Quepia",
                    is_client: false,
                    user_id: userId
                })

            if (error) throw error

            setNewComment("")
            await fetchComments(event.id)
        } catch (err) {
            console.error("Error sending comment:", err)
            toast({ title: "No se pudo enviar el comentario", description: describeWriteError(err), variant: "error" })
        } finally {
            setSendingComment(false)
        }
    }

    if (!isOpen || !event) return null

    const handleSave = async () => {
        if (!formData.titulo.trim() || !formData.fecha) {
            toast({ title: "Faltan datos", description: "El evento necesita título y fecha.", variant: "error" })
            return
        }
        setLoading(true)
        try {
            const supabase = createClient()
            const { data, error } = await supabase
                .from('sistema_calendar_events')
                .update({
                    titulo: formData.titulo.trim(),
                    descripcion: formData.descripcion,
                    fecha_inicio: buildEventTimestamp(formData.fecha, formData.hora || null),
                    todo_el_dia: !formData.hora,
                    tipo: formData.tipo,
                    color: formData.color
                })
                .eq('id', event.id)
                .select('id')

            if (error) throw error
            if (!data?.length) throw new Error("No tenés permiso para editarlo o ya no existe.")

            toast({ title: "Evento guardado", variant: "success" })
            setIsEditing(false)
            onUpdate()
        } catch (err) {
            console.error("Error updating event:", err)
            toast({ title: "No se pudo guardar el evento", description: describeWriteError(err), variant: "error" })
        } finally {
            setLoading(false)
        }
    }

    const handleDelete = async () => {
        const accepted = await confirm({
            title: `¿Eliminar «${event.titulo}»?`,
            description: comments.length > 0 ? "También se borran sus comentarios. No se puede deshacer." : "No se puede deshacer.",
            confirmText: "Eliminar",
            tone: "danger",
        })
        if (!accepted) return

        setLoading(true)
        try {
            const supabase = createClient()
            const { data, error } = await supabase
                .from('sistema_calendar_events')
                .delete()
                .eq('id', event.id)
                .select('id')

            if (error) throw error
            if (!data?.length) throw new Error("No tenés permiso para eliminarlo o ya no existe.")

            toast({ title: "Evento eliminado", variant: "success" })
            onClose()
            onUpdate()
        } catch (err) {
            console.error("Error deleting event:", err)
            toast({ title: "No se pudo eliminar el evento", description: describeWriteError(err), variant: "error" })
        } finally {
            setLoading(false)
        }
    }

    const handleConvertToTask = async () => {
        if (!userId || !event.project_id) return
        const accepted = await confirm({
            title: "¿Convertir en tarea?",
            description: comments.length > 0
                ? "Se crea la tarea con el título, la descripción y la fecha, y se elimina el evento. Los comentarios no pasan a la tarea."
                : "Se crea la tarea con el título, la descripción y la fecha, y se elimina el evento.",
            confirmText: "Convertir",
        })
        if (!accepted) return

        setConverting(true)
        try {
            const supabase = createClient()

            // 1. Get first column of the project
            const { data: column, error: colError } = await supabase
                .from('sistema_columns')
                .select('id')
                .eq('project_id', event.project_id)
                .order('orden', { ascending: true })
                .limit(1)
                .single()

            if (colError || !column) throw new Error("El proyecto no tiene columnas donde crear la tarea.")

            // 2. Get max orden
            const { data: maxOrden } = await supabase
                .from('sistema_tasks')
                .select('orden')
                .eq('column_id', column.id)
                .order('orden', { ascending: false })
                .limit(1)
                .maybeSingle()

            const newOrden = (maxOrden?.orden || 0) + 1

            // 3. Create Task
            const { error: insertError } = await supabase
                .from('sistema_tasks')
                .insert({
                    project_id: event.project_id,
                    column_id: column.id,
                    titulo: formData.titulo.trim(), // Use current form data in case user edited
                    descripcion: formData.descripcion,
                    deadline: toTaskDeadlineTimestamp(formData.fecha),
                    priority: 'P3', // Default medium
                    orden: newOrden,
                    task_type: 'otro', // Or map from event type if possible
                    completed: false
                })

            if (insertError) throw insertError

            // 4. Delete Event
            const { data: deleted, error: deleteError } = await supabase
                .from('sistema_calendar_events')
                .delete()
                .eq('id', event.id)
                .select('id')

            if (deleteError || !deleted?.length) {
                toast({ title: "Tarea creada, pero el evento sigue en el calendario", description: "Eliminalo a mano para no tenerlo dos veces.", variant: "warning", duration: 8000 })
            } else {
                toast({ title: "El evento ahora es una tarea", variant: "success" })
            }

            onClose()
            onUpdate()
        } catch (err) {
            console.error("Error converting to task:", err)
            toast({ title: "No se pudo convertir en tarea", description: describeWriteError(err), variant: "error" })
        } finally {
            setConverting(false)
        }
    }

    const dayLabel = formData.fecha && formatDateKey(formData.fecha, { weekday: "long", day: "numeric", month: "long", year: "numeric" })

    return (
        <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-5">
            <div className="absolute inset-0 bg-black/60" onClick={onClose} />

            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Evento del calendario" className="relative flex max-h-[100svh] w-full flex-col overflow-hidden rounded-t-lg border border-sys-line bg-sys-panel sm:max-h-[90vh] sm:max-w-2xl sm:rounded-lg sm:shadow-2xl">
                <div className="flex shrink-0 items-center gap-1 border-b border-sys-line py-2 pl-5 pr-3">
                    <p className="min-w-0 flex-1 truncate text-[13px] text-sys-dim">{event.project?.nombre || "Sin cliente"}</p>
                    {navigationEvents.length > 1 && (
                        <>
                            <IconButton label="Evento anterior" title="Evento anterior (←)" onClick={() => goToEvent(previousEvent)} disabled={!previousEvent || isEditing}>
                                <ChevronLeft className="h-4 w-4" />
                            </IconButton>
                            {navigationIndex >= 0 && (
                                <span className="text-[12px] tabular-nums text-sys-dim">{navigationIndex + 1} de {navigationEvents.length}</span>
                            )}
                            <IconButton label="Evento siguiente" title="Evento siguiente (→)" onClick={() => goToEvent(nextEvent)} disabled={!nextEvent || isEditing}>
                                <ChevronRight className="h-4 w-4" />
                            </IconButton>
                        </>
                    )}
                    <IconButton label="Cerrar evento" onClick={onClose}><X className="h-4 w-4" /></IconButton>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                    {isEditing ? (
                        <div className="space-y-4">
                            <Field label="Título">
                                <input
                                    value={formData.titulo}
                                    onChange={(inputEvent) => setFormData((previous) => ({ ...previous, titulo: inputEvent.target.value }))}
                                    className={INPUT}
                                    autoFocus
                                />
                            </Field>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field label="Fecha">
                                    <input
                                        type="date"
                                        value={formData.fecha}
                                        onChange={(inputEvent) => setFormData((previous) => ({ ...previous, fecha: inputEvent.target.value }))}
                                        className={INPUT}
                                    />
                                </Field>
                                <Field label="Tipo">
                                    <select
                                        value={formData.tipo}
                                        onChange={(selectEvent) => setFormData((previous) => ({ ...previous, tipo: selectEvent.target.value as CalendarEventType }))}
                                        className={INPUT}
                                    >
                                        {Object.entries(EVENT_TYPE_LABELS).map(([key, label]) => (
                                            <option key={key} value={key}>{label}</option>
                                        ))}
                                    </select>
                                </Field>
                                <div className="flex min-h-10 items-center gap-4">
                                    <label className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 text-[13px] text-sys-strong">
                                        <input
                                            type="checkbox"
                                            checked={!formData.hora}
                                            onChange={(inputEvent) => setFormData((previous) => ({ ...previous, hora: inputEvent.target.checked ? "" : "09:00" }))}
                                            className="h-4 w-4 accent-[rgb(var(--sys-accent))]"
                                        />
                                        Todo el día
                                    </label>
                                    {formData.hora && (
                                        <input
                                            type="time"
                                            required
                                            aria-label="Hora"
                                            value={formData.hora}
                                            onChange={(inputEvent) => {
                                                const hora = inputEvent.target.value
                                                if (hora) setFormData((previous) => ({ ...previous, hora }))
                                            }}
                                            className={INPUT}
                                        />
                                    )}
                                </div>
                                <div role="group" aria-label="Color del evento" className="flex min-h-10 items-center gap-1">
                                    <span className="mr-2 text-[12px] text-sys-dim">Color</span>
                                    {(Object.entries(EVENT_TYPE_COLORS) as [CalendarEventType, string][]).map(([key, color]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            onClick={() => setFormData((previous) => ({ ...previous, color }))}
                                            aria-pressed={formData.color === color}
                                            aria-label={`Color de ${EVENT_TYPE_LABELS[key].toLowerCase()}`}
                                            className={`flex h-8 w-8 items-center justify-center rounded-full border-2 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ${formData.color === color ? "border-sys-strong" : "border-transparent hover:border-sys-line"}`}
                                        >
                                            <span className="h-4 w-4 rounded-full" style={{ backgroundColor: color }} />
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <Field label="Descripción">
                                <textarea
                                    value={formData.descripcion}
                                    onChange={(textareaEvent) => setFormData((previous) => ({ ...previous, descripcion: textareaEvent.target.value }))}
                                    rows={7}
                                    className={`${INPUT} resize-none leading-relaxed`}
                                />
                            </Field>
                        </div>
                    ) : (
                        <>
                            <h2 className="text-xl font-semibold leading-snug text-sys-strong [overflow-wrap:anywhere]">{formData.titulo}</h2>
                            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[13px] text-sys-soft">
                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: formData.color }} aria-hidden />
                                <span>{EVENT_TYPE_LABELS[formData.tipo]}</span>
                                <span className="text-sys-dim">·</span>
                                <span className="tabular-nums first-letter:uppercase">{dayLabel}{formData.hora && `, ${formData.hora}`}</span>
                            </p>
                            <p className={`mt-5 max-w-[65ch] whitespace-pre-wrap text-[13px] leading-relaxed [overflow-wrap:anywhere] ${formData.descripcion ? "text-sys-soft" : "text-sys-dim"}`}>
                                {formData.descripcion || "Sin descripción."}
                            </p>
                        </>
                    )}

                    <section className="mt-6 border-t border-sys-line pt-5">
                        <h3 className="flex items-baseline gap-2 text-[13px] font-semibold text-sys-strong">
                            Comentarios
                            {comments.length > 0 && <span className="font-normal tabular-nums text-sys-dim">{comments.length}</span>}
                        </h3>
                        {comments.length > 0 && (
                            <ul className="mt-3 max-h-60 space-y-4 overflow-y-auto">
                                {comments.map((comment) => (
                                    <li key={comment.id} className="text-[13px]">
                                        <p className="text-[12px] text-sys-dim">
                                            <span className="font-medium text-sys-soft">{comment.author_name}</span>
                                            {comment.is_client && " · Cliente"}
                                            {" · "}{new Date(comment.created_at).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
                                        </p>
                                        <p className="mt-0.5 whitespace-pre-wrap text-sys-strong [overflow-wrap:anywhere]">{comment.content}</p>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="mt-3 flex items-center gap-2">
                            <input
                                type="text"
                                aria-label="Comentario"
                                value={newComment}
                                onChange={(inputEvent) => setNewComment(inputEvent.target.value)}
                                placeholder="Escribí un comentario"
                                className={INPUT}
                                onKeyDown={(keyboardEvent) => keyboardEvent.key === "Enter" && handleSendComment()}
                            />
                            <Button onClick={handleSendComment} loading={sendingComment} disabled={!newComment.trim()} aria-label="Enviar comentario">
                                {!sendingComment && <Send className="h-3.5 w-3.5" />}
                            </Button>
                        </div>
                    </section>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-sys-line px-5 py-3">
                    <Button variant="ghost" onClick={handleDelete} disabled={loading} className="-ml-3 mr-auto text-sys-danger hover:text-sys-danger">Eliminar</Button>
                    {isEditing ? (
                        <>
                            <Button variant="ghost" onClick={() => resetForm(event)} disabled={loading}>Cancelar</Button>
                            <Button variant="primary" onClick={handleSave} loading={loading}>Guardar</Button>
                        </>
                    ) : (
                        <>
                            <Button onClick={handleConvertToTask} loading={converting} disabled={!userId}>Convertir en tarea</Button>
                            <Button onClick={() => setIsEditing(true)}>Editar</Button>
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}
