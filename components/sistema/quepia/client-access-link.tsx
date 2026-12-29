"use client"

import { useState } from "react"
import { Copy, Link as LinkIcon, Loader2, Mail, Send } from "lucide-react"
import { generateDirectAccessLink } from "@/app/actions/client-auth"
import { useToast } from "@/components/ui/toast-provider"
import type { ClientAccess } from "@/types/sistema"

const BUTTON = "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-white/10 px-2 py-1.5 text-[11px] text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-50"

/** Genera el enlace personal de un acceso y lo deja listo para mandar. No envía nada solo. */
export function ClientAccessLink({ client, taskId, taskTitle, disabled }: {
    client: Pick<ClientAccess, "id" | "nombre" | "email" | "delivery_email">
    /** Abre el portal en las entregas de esta tarea. */
    taskId?: string
    taskTitle?: string
    disabled?: boolean
}) {
    const { toast } = useToast()
    const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
    const [generating, setGenerating] = useState(false)

    const generate = async () => {
        setGenerating(true)
        const result = await generateDirectAccessLink(client.id).catch(() => ({ error: "No pudimos conectarnos. Probá de nuevo." }))
        setGenerating(false)
        if (!("success" in result) || !result.link) {
            toast({ title: "No se pudo generar el enlace", description: result.error, variant: "error" })
            return
        }
        setLink({ url: taskId ? `${result.link}?tarea=${taskId}` : result.link, expiresAt: result.expiresAt })
    }

    if (!link) {
        return (
            <button type="button" onClick={() => void generate()} disabled={disabled || generating} className={`${BUTTON} w-full`}>
                {generating ? <Loader2 className="h-3 w-3 animate-spin" /> : <LinkIcon className="h-3 w-3" />}
                {generating ? "Generando…" : "Generar enlace directo"}
            </button>
        )
    }

    const until = new Date(link.expiresAt).toLocaleDateString("es-AR", { day: "numeric", month: "long", timeZone: "America/Argentina/Cordoba" })
    const message = `Hola, ${client.nombre}. ${taskTitle ? `Ya podés revisar «${taskTitle}»` : "Este es tu acceso al proyecto"} acá:\n\n${link.url}\n\nEl enlace funciona hasta el ${until}.`
    const email = client.delivery_email || client.email

    return (
        <div className="space-y-1.5">
            <input
                readOnly
                value={link.url}
                aria-label={`Enlace de ${client.nombre}`}
                onFocus={(event) => event.currentTarget.select()}
                className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1.5 font-mono text-[11px] text-white/60 outline-none"
            />
            <div className="flex gap-1.5">
                <button
                    type="button"
                    className={BUTTON}
                    onClick={() => navigator.clipboard.writeText(link.url).then(
                        () => toast({ title: "Enlace copiado", variant: "success" }),
                        () => toast({ title: "No se pudo copiar", description: "Seleccioná el enlace y copialo a mano.", variant: "error" })
                    )}
                >
                    <Copy className="h-3 w-3" /> Copiar
                </button>
                <a className={BUTTON} href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
                    <Send className="h-3 w-3" /> WhatsApp
                </a>
                <a className={BUTTON} href={`mailto:${email || ""}?subject=${encodeURIComponent("Tu acceso a Quepia")}&body=${encodeURIComponent(message)}`}>
                    <Mail className="h-3 w-3" /> Correo
                </a>
            </div>
            <p className="text-[10px] text-white/35">Funciona hasta el {until}. Quien tenga el enlace entra como {client.nombre}.</p>
        </div>
    )
}
