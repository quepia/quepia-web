"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, RotateCcw } from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/components/ui/toast-provider"
import { describeError } from "@/lib/sistema/board-store"
import type { BoardActions } from "@/lib/sistema/hooks/useBoard"

interface ArchivedTasksDialogProps {
    actions: BoardActions
    onClose: () => void
}

type ArchivedTask = Awaited<ReturnType<BoardActions["listArchived"]>>[number]

const formatDate = (value: string) =>
    new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Argentina/Cordoba" })
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

export function ArchivedTasksDialog({ actions, onClose }: ArchivedTasksDialogProps) {
    const { toast } = useToast()
    const [tasks, setTasks] = useState<ArchivedTask[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [query, setQuery] = useState("")

    const load = useCallback(async () => {
        setError(null)
        try {
            setTasks(await actions.listArchived())
        } catch (err) {
            setError(describeError(err))
        }
    }, [actions])

    useEffect(() => { void load() }, [load])

    useEffect(() => {
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose()
        }
        window.addEventListener("keydown", handleKey)
        return () => window.removeEventListener("keydown", handleKey)
    }, [onClose])

    const restore = async (task: ArchivedTask) => {
        setTasks((current) => current?.filter((item) => item.id !== task.id) ?? null)
        const result = await actions.restoreTask(task.id)
        if (result.ok) {
            toast({ title: "Tarea recuperada", description: "Volvió a su columna como completada.", variant: "success" })
            return
        }
        toast({ title: "No se pudo recuperar la tarea", description: result.error, variant: "error" })
        void load()
    }

    const visible = tasks?.filter((task) => normalize(task.titulo).includes(normalize(query.trim())))

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className="flex max-h-[80dvh] flex-col border-white/10 bg-[#141619] text-white shadow-none">
                <DialogHeader>
                    <DialogTitle>Tareas archivadas</DialogTitle>
                    <p className="text-sm text-white/50">Conservan sus comentarios y archivos. Al recuperarlas vuelven al tablero.</p>
                </DialogHeader>

                {error ? (
                    <div role="alert" className="flex flex-col items-center gap-3 py-8 text-sm">
                        <p className="text-red-400">No se pudieron cargar. {error}</p>
                        <button type="button" onClick={() => { void load() }} className="rounded-md border border-white/15 px-3 py-1.5 text-white hover:bg-white/10">
                            Reintentar
                        </button>
                    </div>
                ) : !visible ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-white/40" aria-label="Cargando" /></div>
                ) : tasks?.length === 0 ? (
                    <p className="py-8 text-center text-sm text-white/40">No hay tareas archivadas en este proyecto.</p>
                ) : (
                    <>
                        <input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Buscar por título"
                            aria-label="Buscar tareas archivadas"
                            className="mb-2 h-9 shrink-0 rounded-md border border-white/10 bg-transparent px-3 text-sm outline-none placeholder:text-white/30 focus:border-quepia-cyan/50"
                        />
                        <ul className="min-h-0 flex-1 divide-y divide-white/[0.06] overflow-y-auto">
                            {visible.map((task) => (
                                <li key={task.id} className="flex items-center gap-3 py-2">
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm text-white/85" title={task.titulo}>{task.titulo}</p>
                                        <p className="text-xs text-white/35">Archivada el {formatDate(task.archived_at)}</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => { void restore(task) }}
                                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white"
                                    >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Recuperar
                                    </button>
                                </li>
                            ))}
                            {visible.length === 0 && <li className="py-6 text-center text-sm text-white/40">Sin resultados.</li>}
                        </ul>
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}
