"use client"

import { useState, useEffect } from "react"
import { Bell, Mail, Settings } from "lucide-react"
import { useToast } from "@/components/ui/toast-provider"
import { cn } from "@/lib/sistema/utils"
import { updatePreferences, getPreferences } from "@/lib/sistema/actions/preferences"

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

    if (loading) {
        return (
            <div className="bg-[#1a1a1a] border-0 sm:border sm:border-white/10 rounded-none sm:rounded-xl p-6 max-w-none sm:max-w-md w-full h-full sm:h-auto mx-auto min-h-[400px] flex items-center justify-center">
                <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-quepia-cyan"></div>
            </div>
        )
    }

    return (
        <div className="bg-[#1a1a1a] border-0 sm:border sm:border-white/10 rounded-none sm:rounded-xl p-6 max-w-none sm:max-w-md w-full h-full sm:h-auto mx-auto">
            <div className="flex items-center justify-between mb-6">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <Settings className="h-5 w-5 text-quepia-cyan" />
                    Ajustes de notificaciones
                </h2>
            </div>

            {loadError && (
                <p role="alert" className="mb-4 text-sm text-red-300">
                    No se pudieron cargar tus ajustes. Cerrá esta ventana y volvé a abrirla.
                </p>
            )}

            <div className="space-y-6">
                {/* Channels */}
                <div className="space-y-3">
                    <h3 className="text-xs font-medium text-white/40 uppercase tracking-wider">Canales</h3>
                    <div className="bg-white/[0.03] rounded-lg p-1">
                        <label className="flex items-center justify-between p-3 rounded-md hover:bg-white/[0.04] cursor-pointer transition-colors">
                            <div className="flex items-center gap-3">
                                <Mail className={cn("h-5 w-5", preferences.email_enabled ? "text-white" : "text-white/30")} />
                                <div>
                                    <p className="text-sm font-medium text-white">Correo</p>
                                    <p className="text-xs text-white/40">Un correo por cada novedad, en el momento</p>
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                checked={preferences.email_enabled}
                                onChange={() => handleToggle("email_enabled")}
                                className="w-4 h-4 rounded border-white/20 bg-white/5 text-quepia-cyan focus:ring-quepia-cyan/50"
                            />
                        </label>
                        <label className="flex items-center justify-between p-3 rounded-md hover:bg-white/[0.04] cursor-pointer transition-colors">
                            <div className="flex items-center gap-3">
                                <Bell className={cn("h-5 w-5", preferences.in_app_enabled ? "text-white" : "text-white/30")} />
                                <div>
                                    <p className="text-sm font-medium text-white">Dentro del sistema</p>
                                    <p className="text-xs text-white/40">En la campana del encabezado</p>
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                checked={preferences.in_app_enabled}
                                onChange={() => handleToggle("in_app_enabled")}
                                className="w-4 h-4 rounded border-white/20 bg-white/5 text-quepia-cyan focus:ring-quepia-cyan/50"
                            />
                        </label>
                    </div>
                </div>

                {/* Triggers */}
                <div className="space-y-3">
                    <h3 className="text-xs font-medium text-white/40 uppercase tracking-wider">Notificarme cuando...</h3>
                    <div className="space-y-1">
                        {[
                            { k: "notify_mentions", l: "Alguien me menciona" },
                            { k: "notify_assignments", l: "Me asignan una tarea" },
                            { k: "notify_approvals", l: "Solicitan mi aprobación" },
                            { k: "notify_status_changes", l: "Mueven una tarea mía o un cliente responde" },
                        ].map(item => (
                            <label key={item.k} className="flex items-center justify-between px-3 py-2 rounded hover:bg-white/[0.04] cursor-pointer group">
                                <span className="text-sm text-white/80 group-hover:text-white transition-colors">{item.l}</span>
                                <input
                                    type="checkbox"
                                    checked={(preferences as any)[item.k]}
                                    onChange={() => handleToggle(item.k as any)}
                                    className="w-4 h-4 rounded border-white/20 bg-white/5 text-quepia-cyan focus:ring-quepia-cyan/50"
                                />
                            </label>
                        ))}
                    </div>
                </div>

                <div className="pt-4 border-t border-white/10 flex justify-end gap-3">
                    {onClose && (
                        <button
                            onClick={onClose}
                            className="px-4 py-2 text-sm text-white/60 hover:text-white transition-colors"
                        >
                            Cancelar
                        </button>
                    )}
                    <button
                        onClick={handleSave}
                        disabled={saving || loadError}
                        className="rounded-lg bg-quepia-cyan px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-quepia-cyan/90 disabled:opacity-50"
                    >
                        {saving ? "Guardando..." : "Guardar"}
                    </button>
                </div>
            </div>
        </div>
    )
}
