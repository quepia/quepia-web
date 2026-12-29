"use client"

import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ComponentType } from "react"
import { createPortal } from "react-dom"
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"

type ToastVariant = "success" | "error" | "warning" | "info"

interface ToastOptions {
    title: string
    description?: string
    variant?: ToastVariant
    duration?: number
    /** Botón dentro del aviso: «Deshacer», «Reintentar». */
    action?: { label: string; onClick: () => void }
}

interface ToastItem extends ToastOptions {
    id: string
}

interface ToastContextValue {
    toast: (options: ToastOptions) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const VARIANT_STYLES: Record<ToastVariant, { icon: ComponentType<{ className?: string }>; className: string }> = {
    success: { icon: CheckCircle2, className: "text-sys-ok" },
    error: { icon: XCircle, className: "text-sys-danger" },
    warning: { icon: AlertTriangle, className: "text-sys-warn" },
    info: { icon: Info, className: "text-sys-dim" },
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([])
    const isMounted = useSyncExternalStore(
        () => () => {},
        () => true,
        () => false
    )

    const removeToast = useCallback((id: string) => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id))
    }, [])

    const toast = useCallback((options: ToastOptions) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
        const item: ToastItem = {
            id,
            variant: options.variant || "info",
            // Un error o un aviso con botón necesita tiempo para leerse y decidir.
            duration: options.duration ?? (options.action || options.variant === "error" ? 8000 : 3600),
            title: options.title,
            description: options.description,
            action: options.action,
        }

        setToasts((prev) => [...prev, item])

        window.setTimeout(() => {
            removeToast(id)
        }, item.duration)
    }, [removeToast])

    const value = useMemo(() => ({ toast }), [toast])

    return (
        <ToastContext.Provider value={value}>
            {children}
            {isMounted && toasts.length > 0 && createPortal(
                <div className="pointer-events-none fixed right-3 top-3 z-[120] flex w-[min(420px,calc(100vw-1.5rem))] flex-col gap-2 sm:right-4 sm:top-4">
                    {toasts.map((item) => {
                        const variant = item.variant || "info"
                        const Icon = VARIANT_STYLES[variant].icon
                        return (
                            <div
                                key={item.id}
                                className="pointer-events-auto rounded-lg border border-sys-line bg-sys-panel px-3 py-2.5 shadow-xl"
                                role={variant === "error" ? "alert" : "status"}
                            >
                                <div className="flex items-start gap-2.5">
                                    <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", VARIANT_STYLES[variant].className)} />
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[13px] font-medium leading-5 text-sys-strong">{item.title}</p>
                                        {item.description && (
                                            <p className="mt-0.5 text-[12px] text-sys-soft">{item.description}</p>
                                        )}
                                    </div>
                                    {item.action && (
                                        <button
                                            onClick={() => {
                                                item.action?.onClick()
                                                removeToast(item.id)
                                            }}
                                            className="shrink-0 rounded px-2 py-1 text-xs font-semibold text-sys-strong transition-colors hover:bg-sys-line/60"
                                        >
                                            {item.action.label}
                                        </button>
                                    )}
                                    <button
                                        onClick={() => removeToast(item.id)}
                                        className="rounded p-1 text-sys-soft transition-colors hover:bg-sys-line/60 hover:text-sys-strong"
                                        aria-label="Cerrar"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            </div>
                        )
                    })}
                </div>,
                document.body
            )}
        </ToastContext.Provider>
    )
}

export function useToast() {
    const context = useContext(ToastContext)
    if (!context) {
        throw new Error("useToast must be used within ToastProvider")
    }
    return context
}
