"use client"

import { createContext, useCallback, useContext, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { cn } from "@/lib/sistema/utils"

type ConfirmTone = "default" | "danger" | "success"

interface ConfirmOptions {
    title: string
    description?: string
    confirmText?: string
    cancelText?: string
    tone?: ConfirmTone
}

interface ConfirmState extends ConfirmOptions {
    open: boolean
}

interface ConfirmContextValue {
    confirm: (options: ConfirmOptions) => Promise<boolean>
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null)

const TONE_STYLES: Record<ConfirmTone, string> = {
    default: "bg-sys-accent text-sys-on hover:opacity-90",
    danger: "bg-sys-danger text-sys-column hover:opacity-90",
    success: "bg-sys-accent text-sys-on hover:opacity-90",
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
    const isMounted = useSyncExternalStore(
        () => () => {},
        () => true,
        () => false
    )
    const [state, setState] = useState<ConfirmState>({
        open: false,
        title: "",
        description: "",
        confirmText: "Confirmar",
        cancelText: "Cancelar",
        tone: "default",
    })
    const resolverRef = useRef<((value: boolean) => void) | null>(null)

    const close = useCallback((value: boolean) => {
        setState((prev) => ({ ...prev, open: false }))
        resolverRef.current?.(value)
        resolverRef.current = null
    }, [])
    const dialogRef = useDialog<HTMLDivElement>(state.open, () => close(false))

    const confirm = useCallback((options: ConfirmOptions) => {
        return new Promise<boolean>((resolve) => {
            // Una segunda pregunta cancela la anterior en vez de dejarla colgada.
            resolverRef.current?.(false)
            resolverRef.current = resolve
            setState({
                open: true,
                title: options.title,
                description: options.description,
                confirmText: options.confirmText || "Confirmar",
                cancelText: options.cancelText || "Cancelar",
                tone: options.tone || "default",
            })
        })
    }, [])

    const value = useMemo(() => ({ confirm }), [confirm])

    return (
        <ConfirmContext.Provider value={value}>
            {children}
            {isMounted && state.open && createPortal(
                <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
                    <div
                        className="absolute inset-0 bg-black/60"
                        onClick={() => close(false)}
                    />
                    <div
                        ref={dialogRef}
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="confirm-title"
                        aria-describedby={state.description ? "confirm-description" : undefined}
                        className="relative z-10 w-full max-w-md rounded-lg border border-sys-line bg-sys-panel p-5 shadow-2xl"
                    >
                        <button
                            onClick={() => close(false)}
                            className="absolute right-3 top-3 rounded p-1 text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong"
                            aria-label="Cerrar"
                        >
                            <X className="h-4 w-4" />
                        </button>
                        <div className="mb-5 pr-8">
                            <div>
                                <h3 id="confirm-title" className="text-[15px] font-semibold text-sys-strong">{state.title}</h3>
                                {state.description && (
                                    <p id="confirm-description" className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-sys-soft">{state.description}</p>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                            <button
                                data-autofocus={state.tone === "danger" ? true : undefined}
                                onClick={() => close(false)}
                                className="h-8 rounded-md px-3 text-[13px] text-sys-soft [@media(pointer:coarse)]:h-10 transition-colors hover:bg-sys-line/60 hover:text-sys-strong"
                            >
                                {state.cancelText}
                            </button>
                            <button
                                onClick={() => close(true)}
                                data-autofocus={state.tone === "danger" ? undefined : true}
                                className={cn(
                                    "h-8 rounded-md px-3 text-[13px] font-medium transition-[background-color,opacity] [@media(pointer:coarse)]:h-10",
                                    TONE_STYLES[state.tone || "default"]
                                )}
                            >
                                {state.confirmText}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </ConfirmContext.Provider>
    )
}

export function useConfirm() {
    const context = useContext(ConfirmContext)
    if (!context) {
        throw new Error("useConfirm must be used within ConfirmProvider")
    }
    return context
}
