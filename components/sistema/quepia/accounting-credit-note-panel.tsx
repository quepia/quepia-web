"use client"

import { useRef, useState } from "react"
import { Button, Field, INPUT, Segmented } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { parseMoney } from "@/lib/sistema/money"
import { MoneyInput } from "./money-input"

export interface PaymentCreditNote {
    id: string
    invoice_id: string
    status: "pending" | "authorized" | "rejected" | "indeterminate" | "conflict" | "discarded"
    mode: "total" | "partial"
    amount_cents: number
    description: string
    voucher_class: string | null
    voucher_number: number | null
    sales_point: number
    cae: string | null
    last_error: string | null
}

interface CreditNotePanelProps {
    invoice: {
        id: string
        amount_cents: number
        voucher_class: string | null
        sales_point: number
        voucher_number: number | null
    }
    creditNotes: PaymentCreditNote[]
    isTest: boolean
    onIssued: () => void
}

const number = (salesPoint: number, voucherNumber: number | null) =>
    `${String(salesPoint).padStart(5, "0")}-${String(voucherNumber ?? 0).padStart(8, "0")}`

const money = (cents: number) =>
    new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(cents / 100)

// "1.500,50" → "1500.50", como lo espera la emisión; null si no es válido.
function normalizeAmount(value: string): string | null {
    const amount = parseMoney(value)
    return amount !== null && amount > 0 && Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6 ? amount.toFixed(2) : null
}

/**
 * Notas de crédito de una factura emitida: las ya autorizadas, una en curso
 * para reintentar y el formulario para emitir una nueva (total o parcial).
 */
export function CreditNotePanel({ invoice, creditNotes, isTest, onIssued }: CreditNotePanelProps) {
    const invoiceLabel = `Factura ${invoice.voucher_class ?? "C"} ${number(invoice.sales_point, invoice.voucher_number)}`
    const authorized = creditNotes.filter((note) => note.status === "authorized")
    const open = creditNotes.find((note) => note.status === "pending" || note.status === "indeterminate")
    const credited = authorized.reduce((sum, note) => sum + note.amount_cents, 0)
    const available = invoice.amount_cents - credited

    const [showForm, setShowForm] = useState(false)
    const [mode, setMode] = useState<"total" | "partial">(credited > 0 ? "partial" : "total")
    const [amount, setAmount] = useState("")
    const [description, setDescription] = useState(`Anulación de la ${invoiceLabel}`)
    const [submitting, setSubmitting] = useState(false)
    const [result, setResult] = useState<{ ok: boolean; message: string; noteId?: string; canRepeat?: boolean } | null>(null)
    // Una clave por nota: mientras el pedido sea el mismo, reintentar no emite otra.
    const attempt = useRef<{ signature: string; key: string } | null>(null)

    const normalizedAmount = normalizeAmount(amount)
    const amountCents = normalizedAmount ? Math.round(Number(normalizedAmount) * 100) : 0
    const amountError =
        mode === "partial" && amount && (!normalizedAmount || amountCents <= 0 || amountCents > available)
            ? `Ingresá un importe entre $ 0,01 y ${money(available)}.`
            : null
    const valid = description.trim().length > 0 && (mode === "total" || (Boolean(normalizedAmount) && !amountError))

    const submit = async (retry?: PaymentCreditNote, confirmRepeat = false) => {
        if (submitting || (!retry && !valid)) return
        setSubmitting(true)
        setResult(null)
        try {
            const body = retry
                ? {
                    invoice_id: invoice.id,
                    mode: retry.mode,
                    description: retry.description,
                    ...(retry.mode === "partial" ? { amount: (retry.amount_cents / 100).toFixed(2) } : {}),
                }
                : {
                    invoice_id: invoice.id,
                    mode,
                    description: description.trim(),
                    ...(mode === "partial" ? { amount: normalizedAmount } : {}),
                }
            const signature = JSON.stringify(body)
            if (!retry && attempt.current?.signature !== signature) {
                attempt.current = { signature, key: crypto.randomUUID() }
            }
            const response = await fetch("/api/invoicing/credit-notes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...body,
                    ...(!retry && attempt.current ? { idempotency_key: attempt.current.key } : {}),
                    ...(confirmRepeat ? { confirm_repeat: true } : {}),
                }),
            })
            const json = await response.json().catch(() => null)
            setResult({
                ok: Boolean(json?.ok),
                message: json?.data?.message ?? json?.error?.message ?? "No se pudo emitir la nota de crédito.",
                noteId: json?.ok ? json?.data?.credit_note?.id : undefined,
                canRepeat: json?.error?.code === "possible_duplicate_credit_note",
            })
            if (json?.ok) {
                attempt.current = null
                setShowForm(false)
            }
            onIssued()
        } catch {
            setResult({ ok: false, message: "No se pudo contactar al servidor. Reintentá: nunca se duplica." })
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <div className="mt-4 space-y-3 border-t border-sys-line pt-4 text-[13px]">
            {authorized.length > 0 && (
                <ul className="space-y-2">
                    {authorized.map((note) => (
                        <li key={note.id} className="flex items-center justify-between gap-3">
                            <a
                                href={`/sistema/notas-de-credito/${note.id}`}
                                target="_blank"
                                rel="noopener"
                                className="text-sys-soft underline decoration-sys-dim underline-offset-2 tabular-nums hover:text-sys-strong"
                            >
                                Nota de crédito {note.voucher_class ?? "C"} {number(note.sales_point, note.voucher_number)}
                            </a>
                            <span className="text-sys-dim tabular-nums">{money(note.amount_cents)}</span>
                        </li>
                    ))}
                </ul>
            )}

            {result && (
                <div role={result.ok ? "status" : "alert"} className={result.ok ? "text-sys-ok" : "text-sys-danger"}>
                    {result.message}
                    {result.ok && result.noteId && (
                        <a
                            href={`/sistema/notas-de-credito/${result.noteId}`}
                            target="_blank"
                            rel="noopener"
                            className="ml-2 underline underline-offset-2"
                        >
                            Ver PDF
                        </a>
                    )}
                    {result.canRepeat && valid && (
                        <Button variant="danger" className="mt-2 flex" onClick={() => submit(undefined, true)} disabled={submitting}>
                            Emitir otra igual
                        </Button>
                    )}
                </div>
            )}

            {open ? (
                <div className="space-y-3 text-sys-warn">
                    <p>
                        Hay una nota de crédito de {money(open.amount_cents)} sin confirmar
                        {open.last_error ? ` (${open.last_error})` : ""}. Se reintenta con el mismo número reservado; ARCA nunca recibe dos.
                    </p>
                    <Button onClick={() => submit(open)} loading={submitting}>
                        Reintentar nota de crédito
                    </Button>
                </div>
            ) : available <= 0 ? (
                <p className="text-sys-dim">La factura está anulada por completo.</p>
            ) : !showForm ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="min-w-0 flex-1 basis-52 text-sys-dim">
                        {credited > 0 ? `Queda por acreditar ${money(available)}.` : "¿Hay que corregirla? Se anula con una nota de crédito."}
                    </p>
                    <Button onClick={() => { setShowForm(true); setResult(null) }}>Nota de crédito</Button>
                </div>
            ) : (
                <div className="space-y-3">
                    {(credited === 0 || mode === "total") && (
                        <Segmented
                            label="Alcance de la nota de crédito"
                            items={[{ id: "total", label: "Anular toda la factura" }, { id: "partial", label: "Por un importe" }]}
                            value={mode}
                            onChange={(value) => {
                                // Con parte ya acreditada solo se puede acreditar un importe.
                                if (value === "total" && credited > 0) return
                                setMode(value)
                                setDescription(`${value === "total" ? "Anulación" : "Ajuste"} de la ${invoiceLabel}`)
                            }}
                        />
                    )}

                    {mode === "partial" && (
                        <Field label={`Importe a acreditar (máximo ${money(available)})`}>
                            <MoneyInput
                                placeholder="0,00"
                                value={amount}
                                onValueChange={setAmount}
                                currency="ARS"
                                className={cn(INPUT, "tabular-nums")}
                            />
                        </Field>
                    )}

                    <Field label="Producto / Servicio">
                        <textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            maxLength={500}
                            rows={2}
                            className={cn(INPUT, "resize-none")}
                        />
                    </Field>

                    <p className={amountError ? "text-sys-danger" : "text-sys-soft"}>
                        {amountError ?? (
                            mode === "total"
                                ? `Se acredita ${money(invoice.amount_cents)} y el cobro queda libre para emitir una factura nueva.`
                                : "La nota de crédito también es un comprobante fiscal y no se puede borrar."
                        )}
                        {isTest && !amountError && " Homologación: sin validez fiscal."}
                    </p>

                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => setShowForm(false)}>Cancelar</Button>
                        <Button variant="danger" onClick={() => submit()} disabled={!valid} loading={submitting}>
                            Emitir nota de crédito
                        </Button>
                    </div>
                </div>
            )}
        </div>
    )
}
