"use client"

import { useState, useEffect } from "react"
import { X } from "lucide-react"
import { useToast } from "@/components/ui/toast-provider"
import { updatePreferences, getPreferences } from "@/lib/sistema/actions/preferences"
import { Button, IconButton, Loading } from "../ui"
import { CHECKBOX } from "./admin-parts"

interface NotificationSettingsProps {
    userId: string
    onClose?: () => void
}

export function NotificationSettings({ userId, onClose }: NotificationSettingsProps) {
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [loadError, setLoadError] = useState(false)
    const { toast } = useToast()

    const [preferences, setPreferences] = useState({
        email_enabled: true,
        in_app_enabled: true,
        notify_mentions: true,
        notify_assignments: true,
        notify_approvals: true,
        notify_status_changes: true // Added to match schema
    })

    useEffect(() => {
        let mounted = true
        
        async function loadPreferences() {
            try {
                const result = await getPreferences(userId)
                if (mounted && !result.success) setLoadError(true)
                if (mounted && result.success && result.data) {
                    setPreferences(prev => ({
                        ...prev,
                        ...result.data
                    }))
                }
            } catch (error) {
                console.error("Failed to load preferences", error)
                if (mounted) setLoadError(true)
            } finally {
                if (mounted) setLoading(false)
            }
        }

        loadPreferences()

        return () => { mounted = false }
    }, [userId])

    const handleToggle = (key: keyof typeof preferences) => {
        setPreferences(prev => ({ ...prev, [key]: !prev[key] }))
    }

    const handleSave = async () => {
        setSaving(true)
        try {
            const result = await updatePreferences(userId, { ...preferences, frequency: "immediate" })
            if (result.success) {
                toast({ title: "Ajustes guardados", variant: "success" })
                if (onClose) onClose()
            } else {
                console.error("Failed to save preferences:", result.error)
                toast({ title: "No se pudieron guardar los ajustes", description: "Probá de nuevo en un momento.", variant: "error" })
            }
        } catch (error) {
            console.error("Error saving preferences:", error)
            toast({ title: "No se pudieron guardar los ajustes", description: "Revisá la conexión y probá de nuevo.", variant: "error" })
        } finally {
            setSaving(false)
        }
    }

    const option = (key: keyof typeof preferences, label: string, hint?: string) => (
        <label key={key} className="-mx-2 flex min-h-9 cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 transition-colors hover:bg-sys-line/60 [@media(pointer:coarse)]:min-h-11">
            <span>
                <span className="block text-[13px] text-sys-strong">{label}</span>
                {hint && <span className="block text-[12px] text-sys-dim">{hint}</span>}
            </span>
            <input type="checkbox" checked={preferences[key]} onChange={() => handleToggle(key)} className={CHECKBOX} />
        </label>
    )

    // La ventana (fondo, foco y Escape) la pone quien lo abre.
    return (
        <div className="mx-auto flex h-full w-full flex-col bg-sys-panel sm:h-auto sm:rounded-lg sm:border sm:border-sys-line">
            <div className="flex items-center justify-between gap-3 border-b border-sys-line py-3 pl-5 pr-3">
                <h2 className="text-[15px] font-semibold text-sys-strong">Ajustes de notificaciones</h2>
                {onClose && <IconButton label="Cerrar" onClick={onClose}><X className="h-4 w-4" /></IconButton>}
            </div>

            {loading ? <Loading label="Cargando ajustes" className="min-h-72" /> : (
                <>
                    <div className="flex-1 space-y-6 px-5 py-4">
                        {loadError && (
                            <p role="alert" className="text-[13px] text-sys-danger">
                                No se pudieron cargar tus ajustes. Cerrá esta ventana y volvé a abrirla.
                            </p>
                        )}
                        <section>
                            <h3 className="mb-1 text-[13px] font-semibold text-sys-strong">Dónde avisarme</h3>
                            {option("email_enabled", "Correo", "Un correo por cada novedad, en el momento")}
                            {option("in_app_enabled", "Dentro del sistema", "En la campana del encabezado")}
                        </section>
                        <section>
                            <h3 className="mb-1 text-[13px] font-semibold text-sys-strong">Avisarme cuando</h3>
                            {option("notify_mentions", "Alguien me menciona")}
                            {option("notify_assignments", "Me asignan una tarea")}
                            {option("notify_approvals", "Piden mi aprobación")}
                            {option("notify_status_changes", "Mueven una tarea mía o un cliente responde")}
                        </section>
                    </div>
                    <div className="flex justify-end gap-2 border-t border-sys-line px-5 py-3">
                        {onClose && <Button variant="ghost" onClick={onClose}>Cancelar</Button>}
                        <Button variant="primary" onClick={handleSave} disabled={loadError} loading={saving}>{saving ? "Guardando" : "Guardar"}</Button>
                    </div>
                </>
            )}
        </div>
    )
}
