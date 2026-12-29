"use client"

import { useState } from "react"
import { Button, Field, INPUT, Modal, Segmented } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import type { ClientPaymentWithProject } from "@/types/accounting"
import { CreditNotePanel, type PaymentCreditNote } from "./accounting-credit-note-panel"

export interface InvoicingStatus {
    configured: boolean
    environment?: "test" | "production"
    sales_point?: number
}

export interface PaymentInvoice {
    id: string
    payment_id: string
    environment: "test" | "production"
    status: "pending" | "authorized" | "rejected" | "indeterminate" | "conflict" | "discarded" | "credited"
    amount_cents: number
    voucher_class: string | null
    voucher_number: number | null
    sales_point: number
    cae: string | null
    cae_expiry: string | null
    qr_url: string | null
    receiver_condition: string
    receiver_doc_number: string | null
    receiver_name: string | null
    last_error: string | null
    created_at: string
}

const RECEIVER_CONDITIONS = [
    { value: "responsable_inscripto", label: "Responsable inscripto" },
    { value: "monotributo", label: "Monotributista" },
    { value: "exento", label: "Exento" },
    { value: "no_alcanzado", label: "No alcanzado" },
    { value: "consumidor_final", label: "Consumidor final (con documento)" },
] as const

const MONTHS = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
]

export function formatVoucherNumber(invoice: Pick<PaymentInvoice, "voucher_class" | "sales_point" | "voucher_number">) {
    return `${invoice.voucher_class ?? ""} ${String(invoice.sales_point).padStart(5, "0")}-${String(invoice.voucher_number ?? 0).padStart(8, "0")}`.trim()
}

function DateField({
    label,
    value,
    min,
    max,
    onChange,
}: {
    label: string
    value: string
    min?: string
    max?: string
    onChange: (value: string) => void
}) {
    return (
        <Field label={label}>
            <input
                type="date"
                value={value}
                min={min}
                max={max}
                onChange={(e) => onChange(e.target.value)}
                className={cn(INPUT, "tabular-nums")}
            />
        </Field>
    )
}

// Enlaces con aspecto de botón (los de ui.tsx son solo <button>).
const LINK = "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-3 text-[13px] [@media(pointer:coarse)]:min-h-10"

interface AccountingInvoiceDialogProps {
    payment: ClientPaymentWithProject
    invoice: PaymentInvoice | null
    status: InvoicingStatus
    creditNotes: PaymentCreditNote[]
    onClose: () => void
    onIssued: () => void
}

type ReceiverMode = "final" | "identified"

// Fechas YYYY-MM-DD en la zona de ARCA (Buenos Aires).
function todayInBuenosAires(): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date())
}

function addDays(isoDate: string, days: number): string {
    const date = new Date(`${isoDate}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
}

function monthBounds(year: number, month: number): [string, string] {
    const pad = (value: number) => String(value).padStart(2, "0")
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(lastDay)}`]
}

// ARCA acepta una factura de servicios fechada hasta 10 días antes o después.
const SERVICE_DATE_WINDOW_DAYS = 10

export function AccountingInvoiceDialog({ payment, invoice, status, creditNotes, onClose, onIssued }: AccountingInvoiceDialogProps) {
    const [reissuing, setReissuing] = useState(false)
    // Un comprobante pendiente o indeterminado se retoma con sus datos
    // originales: el receptor ya no se puede cambiar sin riesgo de duplicar.
    const resuming = invoice?.status === "pending" || invoice?.status === "indeterminate"
    const [mode, setMode] = useState<ReceiverMode>("final")
    const [condition, setCondition] = useState<string>("responsable_inscripto")
    const [docType, setDocType] = useState<"cuit" | "dni">("cuit")
    const [docNumber, setDocNumber] = useState("")
    const [name, setName] = useState(payment.project_name ?? "")
    const [description, setDescription] = useState(
        `Servicios correspondientes a ${MONTHS[payment.month - 1]} ${payment.year}`
    )
    const today = todayInBuenosAires()
    const minVoucherDate = addDays(today, -SERVICE_DATE_WINDOW_DAYS)
    const maxVoucherDate = addDays(today, SERVICE_DATE_WINDOW_DAYS)
    const [defaultFrom, defaultTo] = monthBounds(payment.year, payment.month)
    const [voucherDate, setVoucherDate] = useState(today)
    const [serviceFrom, setServiceFrom] = useState(defaultFrom)
    const [serviceTo, setServiceTo] = useState(defaultTo)
    const [dueDate, setDueDate] = useState(today)
    const [submitting, setSubmitting] = useState(false)
    const [result, setResult] = useState<{ ok: boolean; message: string; invoiceId?: string } | null>(null)

    const needsCuit = mode === "identified" && condition !== "consumidor_final"
    const effectiveDocType = needsCuit ? "cuit" : docType
    const digits = docNumber.replace(/\D/g, "")
    const docValid = mode === "final" || (effectiveDocType === "cuit" ? digits.length === 11 : digits.length >= 7 && digits.length <= 8)
    const isTest = status.environment === "test"
    const dateError =
        !voucherDate || voucherDate < minVoucherDate || voucherDate > maxVoucherDate
            ? "ARCA solo acepta una fecha de emisión de hasta 10 días antes o después de hoy."
            : !serviceFrom || !serviceTo || serviceTo < serviceFrom
                ? "El período facturado termina antes de empezar."
                : !dueDate || dueDate < voucherDate
                    ? "El vencimiento para el pago no puede ser anterior a la fecha de emisión."
                    : null
    const formValid = docValid && (resuming || !dateError)

    const submit = async () => {
        if (!status.configured || !formValid || submitting) return
        setSubmitting(true)
        setResult(null)
        try {
            const receiver = mode === "final"
                ? { condition: "consumidor_final" }
                : {
                    condition,
                    doc_type: effectiveDocType,
                    doc_number: digits,
                    ...(name.trim() ? { name: name.trim() } : {}),
                }
            const response = await fetch("/api/invoicing/issue", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    payment_id: payment.id,
                    receiver,
                    // Un intento retomado se reenvía con sus datos guardados.
                    ...(resuming ? {} : {
                        ...(description.trim() ? { description: description.trim() } : {}),
                        voucher_date: voucherDate,
                        service_from: serviceFrom,
                        service_to: serviceTo,
                        payment_due_date: dueDate,
                    }),
                }),
            })
            const body = await response.json().catch(() => null)
            const message = body?.data?.message ?? body?.error?.message ?? "No se pudo emitir la factura."
            setResult({
                ok: Boolean(body?.ok),
                message,
                invoiceId: body?.ok ? body?.data?.invoice?.id : undefined,
            })
            onIssued()
        } catch {
            setResult({ ok: false, message: "No se pudo contactar al servidor. Reintentá: nunca se duplica." })
        } finally {
            setSubmitting(false)
        }
    }

    const amount = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(payment.amount)

    // Una factura ya emitida nunca vuelve a mostrar el formulario, aunque el
    // diálogo se abra de nuevo o la lista se recargue detrás. Si se anula con
    // una nota de crédito sigue a la vista hasta que se pida una factura nueva.
    const showsIssued =
        invoice?.status === "authorized" || (invoice?.status === "credited" && !reissuing)
    const issuedId = result?.ok ? result.invoiceId : showsIssued ? invoice?.id : undefined
    const credited = invoice?.status === "credited"
    const summary = `${payment.project_name} · ${amount} · ${MONTHS[payment.month - 1]} ${payment.year}`
    if (issuedId) {
        return (
            <Modal
                size="sm"
                title={credited ? "Factura anulada" : "Factura emitida"}
                description={summary}
                onClose={onClose}
                footer={<>
                    {credited && (
                        <Button className="mr-auto" onClick={() => { setReissuing(true); setResult(null) }}>Emitir factura nueva</Button>
                    )}
                    <a href={`/api/invoicing/${issuedId}/pdf?download=1`} className={cn(LINK, "border border-sys-line text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong")}>
                        Descargar PDF
                    </a>
                    <a href={`/sistema/facturas/${issuedId}`} target="_blank" rel="noopener" className={cn(LINK, "bg-sys-accent font-medium text-sys-on hover:opacity-90")}>
                        Ver PDF
                    </a>
                </>}
            >
                <p className={cn("text-[13px]", credited ? "text-sys-soft" : "text-sys-ok")}>
                    {credited
                        ? `La factura ${invoice ? formatVoucherNumber(invoice) : ""} quedó anulada por nota de crédito. El cobro puede facturarse de nuevo.`
                        : result?.ok
                            ? result.message
                            : `Factura ${invoice ? formatVoucherNumber(invoice) : ""} autorizada. CAE ${invoice?.cae ?? ""}.`}
                </p>
                {isTest && <p className="mt-1 text-[12px] text-sys-warn">Homologación: sin validez fiscal.</p>}
                {invoice && invoice.id === issuedId && (
                    <CreditNotePanel
                        invoice={invoice}
                        creditNotes={creditNotes}
                        isTest={isTest}
                        onIssued={onIssued}
                    />
                )}
            </Modal>
        )
    }

    return (
        <Modal
            size="sm"
            title={resuming ? "Reintentar factura" : "Emitir factura C"}
            description={summary}
            onClose={onClose}
            footer={<>
                {result && (
                    <p role={result.ok ? "status" : "alert"} className={cn("basis-full text-[13px]", result.ok ? "text-sys-ok" : "text-sys-danger")}>
                        {result.message}
                    </p>
                )}
                {/* La emisión no se deshace: el aviso va pegado al botón, siempre a la vista. */}
                {!resuming && (dateError ? (
                    <p role="alert" className="basis-full text-[13px] text-sys-danger">{dateError}</p>
                ) : (
                    <p className="basis-full text-[13px] text-sys-soft">Una factura emitida no se borra: se corrige con nota de crédito.</p>
                ))}
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button variant="primary" onClick={submit} disabled={!status.configured || !formValid} loading={submitting}>
                    {resuming ? "Reintentar" : "Emitir en ARCA"}
                </Button>
            </>}
        >
            <div className="space-y-4 text-[13px] text-sys-soft">
                {!status.configured && (
                    <div className="space-y-1 [overflow-wrap:anywhere]">
                        <p className="text-sys-warn">La facturación ARCA todavía no está configurada en el servidor.</p>
                        <p>
                            Faltan <code className="text-sys-strong">ARCA_TAX_ID</code>, <code className="text-sys-strong">ARCA_ENVIRONMENT</code>, <code className="text-sys-strong">ARCA_SALES_POINT</code>, <code className="text-sys-strong">ARCA_ISSUER_CONDITION</code>, <code className="text-sys-strong">ARCA_CERTIFICATE_PEM</code> y <code className="text-sys-strong">ARCA_PRIVATE_KEY_PEM</code>. Los pasos están en docs/invoicing/ARCA_FACTURACION.md.
                        </p>
                    </div>
                )}

                {isTest && (
                    <p className="text-sys-warn">
                        Homologación de ARCA: el comprobante es de prueba y no tiene validez fiscal.
                    </p>
                )}

                {credited && (
                    <p>
                        Nueva factura para este cobro: la {invoice ? formatVoucherNumber(invoice) : "anterior"} quedó anulada por nota de crédito.
                    </p>
                )}

                {resuming ? (
                    <p>
                        Hay un intento anterior sin confirmar{invoice?.last_error ? ` (${invoice.last_error})` : ""}. Se reintenta con el mismo número reservado y los mismos datos; ARCA nunca recibe dos facturas por este cobro.
                    </p>
                ) : (
                    <>
                        <Segmented
                            label="A quién se factura"
                            className="flex [&>button]:flex-1"
                            items={[{ id: "final", label: "Consumidor final" }, { id: "identified", label: "Con datos fiscales" }]}
                            value={mode}
                            onChange={setMode}
                        />

                        {mode === "identified" && (
                            <>
                                <Field label="Condición frente al IVA">
                                    <select value={condition} onChange={(e) => setCondition(e.target.value)} className={INPUT}>
                                        {RECEIVER_CONDITIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                                    </select>
                                </Field>
                                <div className="grid grid-cols-[96px_1fr] gap-3">
                                    <Field label="Documento">
                                        <select
                                            value={effectiveDocType}
                                            disabled={needsCuit}
                                            onChange={(e) => setDocType(e.target.value as "cuit" | "dni")}
                                            className={INPUT}
                                        >
                                            <option value="cuit">CUIT</option>
                                            <option value="dni">DNI</option>
                                        </select>
                                    </Field>
                                    <Field label="Número">
                                        <input
                                            inputMode="numeric"
                                            placeholder={effectiveDocType === "cuit" ? "20-12345678-6" : "30111222"}
                                            value={docNumber}
                                            onChange={(e) => setDocNumber(e.target.value)}
                                            className={cn(INPUT, "tabular-nums")}
                                        />
                                    </Field>
                                </div>
                                <Field label="Razón social (solo para el sistema)">
                                    <input value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
                                </Field>
                            </>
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

                        <div className="grid grid-cols-2 gap-3">
                            <DateField label="Período desde" value={serviceFrom} onChange={setServiceFrom} />
                            <DateField label="Período hasta" value={serviceTo} min={serviceFrom} onChange={setServiceTo} />
                            <DateField
                                label="Fecha de emisión"
                                value={voucherDate}
                                min={minVoucherDate}
                                max={maxVoucherDate}
                                onChange={(value) => {
                                    setVoucherDate(value)
                                    if (dueDate < value) setDueDate(value)
                                }}
                            />
                            <DateField label="Vto. para el pago" value={dueDate} min={voucherDate} onChange={setDueDate} />
                        </div>
                    </>
                )}
            </div>
        </Modal>
    )
}
