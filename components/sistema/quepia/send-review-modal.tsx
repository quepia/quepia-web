"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { createClient } from "@/lib/sistema/supabase/client"
import { useEscapeLayer } from "@/lib/sistema/hooks/useEscapeLayer"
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
    useEscapeLayer(isOpen, onClose)
    if (!isOpen || !task) return null

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className="border-white/10 bg-[#141414] text-white sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Enviar a revisión</DialogTitle>
                    <p className="text-xs text-white/50">{task.titulo}</p>
                </DialogHeader>
                <ReviewRecipients key={task.id} task={task} />
            </DialogContent>
        </Dialog>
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

    if (state === "loading") {
        return <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-white/40" /></div>
    }
    if (state === "error") {
        return (
            <p className="text-sm text-white/60">
                No se pudieron cargar los accesos.{" "}
                <button type="button" className="text-quepia-cyan hover:underline" onClick={() => { setState("loading"); setAttempt((value) => value + 1) }}>Reintentar</button>
            </p>
        )
    }
    if (state.deliveries === 0) {
        return <p className="text-sm text-white/60">Esta tarea todavía no tiene entregas para el cliente. Abrila, subí un archivo y volvé a intentar.</p>
    }
    if (state.accesses.length === 0) {
        return <p className="text-sm text-white/60">No hay un acceso vigente con permiso para ver tareas. Quien administra el proyecto puede crearlo en «Cliente», arriba del tablero.</p>
    }
    return (
        <div className="space-y-3">
            <p className="text-xs text-white/50">
                El cliente aprueba o pide cambios desde su portal. Generá su enlace y mandáselo: no se envía nada automáticamente.
            </p>
            {state.accesses.map((access) => (
                <div key={access.id} className="space-y-2 border-t border-white/[0.08] pt-3">
                    <div>
                        <p className="text-sm text-white/85">{access.nombre}</p>
                        <p className="text-[11px] text-white/40">{access.delivery_email || access.email || "Sin correo cargado"}</p>
                    </div>
                    <ClientAccessLink client={access} taskId={task.id} taskTitle={task.titulo} />
                </div>
            ))}
        </div>
    )
}
