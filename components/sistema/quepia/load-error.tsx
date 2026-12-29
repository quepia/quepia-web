import { AlertCircle } from "lucide-react"
import { Button } from "@/components/sistema/ui"

/** Falla de carga con su motivo: nunca se muestra una lista vacía en su lugar. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-sys-column px-3 py-2 text-[13px] text-sys-danger">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 basis-48">{message}</span>
            <Button onClick={onRetry}>Reintentar</Button>
        </div>
    )
}
