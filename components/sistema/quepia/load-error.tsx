import { AlertCircle } from "lucide-react"

/** Falla de carga con su motivo: nunca se muestra una lista vacía en su lugar. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="flex-1">{message}</span>
            <button
                type="button"
                onClick={onRetry}
                className="rounded-md border border-white/10 px-2.5 py-1 text-xs text-white/80 hover:border-white/20 hover:text-white"
            >
                Reintentar
            </button>
        </div>
    )
}
