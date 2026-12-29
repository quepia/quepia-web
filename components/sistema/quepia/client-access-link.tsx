"use client"

import { useState } from "react"
import { generateDirectAccessLink } from "@/app/actions/client-auth"
import { Button, INPUT } from "@/components/sistema/ui"
import { useToast } from "@/components/ui/toast-provider"
import { cn } from "@/lib/sistema/utils"
import type { ClientAccess } from "@/types/sistema"

/** Igual que `Button`, para los enlaces que abren WhatsApp o el correo. */
const LINK_BUTTON = "inline-flex h-8 flex-1 items-center justify-center rounded-md border border-sys-line px-3 text-[13px] text-sys-soft transition-colors hover:bg-sys-line/60 hover:text-sys-strong [@media(pointer:coarse)]:min-h-10"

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
            <Button onClick={() => void generate()} disabled={disabled} loading={generating} className="w-full">
                {generating ? "Generando" : "Generar enlace directo"}
            </Button>
        )
    }

    const until = new Date(link.expiresAt).toLocaleDateString("es-AR", { day: "numeric", month: "long", timeZone: "America/Argentina/Cordoba" })
    const message = `Hola, ${client.nombre}. ${taskTitle ? `Ya podés revisar «${taskTitle}»` : "Este es tu acceso al proyecto"} acá:\n\n${link.url}\n\nEl enlace funciona hasta el ${until}.`
    const email = client.delivery_email || client.email

    return (
        <div className="space-y-2">
            <input
                readOnly
                value={link.url}
                aria-label={`Enlace de ${client.nombre}`}
                onFocus={(event) => event.currentTarget.select()}
                className={cn(INPUT, "text-sys-soft")}
            />
            <div className="flex gap-1.5">
                <Button
                    className="flex-1"
                    onClick={() => navigator.clipboard.writeText(link.url).then(
                        () => toast({ title: "Enlace copiado", variant: "success" }),
                        () => toast({ title: "No se pudo copiar", description: "Seleccioná el enlace y copialo a mano.", variant: "error" })
                    )}
                >
                    Copiar
                </Button>
                <a className={LINK_BUTTON} href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                </a>
                <a className={LINK_BUTTON} href={`mailto:${email || ""}?subject=${encodeURIComponent("Tu acceso a Quepia")}&body=${encodeURIComponent(message)}`}>
                    Correo
                </a>
            </div>
            <p className="text-[12px] text-sys-dim">Funciona hasta el {until}. Quien tenga el enlace entra como {client.nombre}.</p>
        </div>
    )
}
