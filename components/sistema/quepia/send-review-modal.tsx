"use client"

import { useEffect, useState } from "react"
import { Button, EmptyState, Loading, Modal } from "@/components/sistema/ui"
import { createClient } from "@/lib/sistema/supabase/client"
import type { ClientAccess, Task } from "@/types/sistema"
import { ClientAccessLink } from "./client-access-link"

type Access = Pick<ClientAccess, "id" | "nombre" | "email" | "delivery_email" | "can_view_tasks" | "expires_at">

interface SendReviewModalProps {
    task: Task | null
    isOpen: boolean
    onClose: () => void
}

/** La revisión ocurre en el portal del cliente: acá se elige a quién mandarle el enlace. */
export function SendReviewModal({ task, isOpen, onClose }: SendReviewModalProps) {
    if (!isOpen || !task) return null

    return (
        <Modal title="Enviar a revisión" description={task.titulo} size="sm" onClose={onClose}>
            <ReviewRecipients key={task.id} task={task} />
        </Modal>
    )
}

function ReviewRecipients({ task }: { task: Task }) {
    const [state, setState] = useState<{ deliveries: number; accesses: Access[] } | "loading" | "error">("loading")
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let cancelled = false
        const supabase = createClient()
        void Promise.all([
            supabase
                .from("sistema_assets")
                .select("id", { count: "exact", head: true })
                .eq("task_id", task.id)
                .eq("is_reference", false)
                .not("access_revoked", "is", true),
            supabase
                .from("sistema_client_access")
                .select("id, nombre, email, delivery_email, can_view_tasks, expires_at")
                .eq("project_id", task.project_id)
                .order("nombre"),
        ]).then(([assets, accesses]) => {
            if (cancelled) return
            if (assets.error || accesses.error) return setState("error")
            setState({
                deliveries: assets.count || 0,
                accesses: (accesses.data || []).filter((access) =>
                    access.can_view_tasks && (!access.expires_at || new Date(access.expires_at) > new Date())),
            })
        }, () => { if (!cancelled) setState("error") })
        return () => { cancelled = true }
    }, [attempt, task.id, task.project_id])

    if (state === "loading") return <Loading label="Buscando accesos" />
    if (state === "error") {
        return (
            <EmptyState
                title="No se pudieron cargar los accesos"
                action={<Button onClick={() => { setState("loading"); setAttempt((value) => value + 1) }}>Reintentar</Button>}
            />
        )
    }
    if (state.deliveries === 0) {
        return <EmptyState title="Esta tarea todavía no tiene entregas" description="Abrila, subí un archivo para el cliente y volvé a intentar." />
    }
    if (state.accesses.length === 0) {
        return <EmptyState title="Nadie del cliente puede ver tareas" description="Quien administra el proyecto puede crear un acceso en «Cliente», arriba del tablero." />
    }
    return (
        <>
            <p className="text-[13px] leading-5 text-sys-soft">
                El cliente aprueba o pide cambios desde su portal. Generá el enlace y mandáselo: no se envía nada solo.
            </p>
            <ul className="mt-4 divide-y divide-sys-line border-t border-sys-line">
                {state.accesses.map((access) => (
                    <li key={access.id} className="space-y-2.5 py-3 last:pb-0">
                        <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-sys-strong">{access.nombre}</p>
                            <p className="truncate text-[12px] text-sys-dim">{access.delivery_email || access.email || "Sin correo cargado"}</p>
                        </div>
                        <ClientAccessLink client={access} taskId={task.id} taskTitle={task.titulo} />
                    </li>
                ))}
            </ul>
        </>
    )
}
