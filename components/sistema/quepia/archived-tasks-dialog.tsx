"use client"

import { useCallback, useEffect, useState } from "react"
import { useToast } from "@/components/ui/toast-provider"
import { describeError } from "@/lib/sistema/board-store"
import type { BoardActions } from "@/lib/sistema/hooks/useBoard"
import { Button, EmptyState, Loading, Modal } from "../ui"
import { matches, SearchField } from "./admin-parts"
import { LoadError } from "./load-error"

interface ArchivedTasksDialogProps {
    actions: BoardActions
    onClose: () => void
}

type ArchivedTask = Awaited<ReturnType<BoardActions["listArchived"]>>[number]

const formatDate = (value: string) =>
    new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Argentina/Cordoba" })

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

    const visible = tasks?.filter((task) => matches(query, task.titulo))

    return (
        <Modal title="Tareas archivadas" description="Conservan sus comentarios y archivos. Al recuperarlas vuelven al tablero." onClose={onClose}>
            {error ? <LoadError message={`No se pudieron cargar. ${error}`} onRetry={() => { void load() }} />
                : !visible ? <Loading label="Cargando tareas" />
                : tasks?.length === 0 ? <EmptyState title="No hay tareas archivadas en este proyecto" />
                : (
                    <>
                        <SearchField value={query} onChange={setQuery} label="Buscar por título" className="mb-2 sm:w-full" />
                        {visible.length === 0 ? <EmptyState title="Ninguna tarea coincide con la búsqueda" /> : (
                            <ul className="divide-y divide-sys-line">
                                {visible.map((task) => (
                                    <li key={task.id} className="flex items-center gap-3 py-2">
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate text-[13px] text-sys-strong" title={task.titulo}>{task.titulo}</p>
                                            <p className="text-[12px] text-sys-dim">Archivada el {formatDate(task.archived_at)}</p>
                                        </div>
                                        <Button onClick={() => { void restore(task) }} aria-label={`Recuperar ${task.titulo}`}>Recuperar</Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </>
                )}
        </Modal>
    )
}
