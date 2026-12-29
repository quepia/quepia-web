"use client"

import { useCallback, useEffect, useState } from "react"
import { Search, Plus, Pencil, Trash2, Download } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { cn } from "@/lib/sistema/utils"
import { downloadCsv } from "@/lib/sistema/csv"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { createClient } from "@/lib/sistema/supabase/client"
import {
    AccountingInvoiceDialog,
    formatVoucherNumber,
    type InvoicingStatus,
    type PaymentInvoice,
} from "./accounting-invoice-dialog"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, Segmented, Stats, Status, SURFACE, type Tone } from "../ui"
import { MoneyInput } from "./money-input"
import type { PaymentCreditNote } from "./accounting-credit-note-panel"
import type { ClientPayment, ClientPaymentWithProject, ClientPaymentInsert, ClientPaymentUpdate, PaymentStatus, Currency, Account } from "@/types/accounting"
import type { ProjectWithChildren } from "@/types/sistema"

interface AccountingPaymentsViewProps {
    payments: ClientPaymentWithProject[]
    loading: boolean
    projects: ProjectWithChildren[]
    /** Con qué estado abrir la lista, de todos los años (llega desde los totales de Cuentas). */
    initialFilter?: PaymentFilter | null
    accounts: Account[]
    onCreatePayment: (payment: ClientPaymentInsert) => Promise<ClientPayment | null>
    onUpdatePayment: (id: string, updates: ClientPaymentUpdate) => Promise<boolean>
    onDeletePayment: (id: string) => Promise<boolean>
    onRefresh: () => void
}

const MONTHS = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
]

const STATUS_CONFIG: Record<PaymentStatus, { label: string; tone: Tone }> = {
    pending: { label: 'Pendiente', tone: 'warn' },
    paid: { label: 'Pagado', tone: 'ok' },
    overdue: { label: 'Vencido', tone: 'danger' },
    cancelled: { label: 'Cancelado', tone: 'dim' },
}

/** `unpaid` = pendientes y vencidos juntos. */
export type PaymentFilter = PaymentStatus | 'unpaid'

const isUnpaid = (payment: ClientPayment) => payment.status === 'pending' || payment.status === 'overdue'

const matchesStatus = (payment: ClientPayment, filter: PaymentFilter) =>
    filter === 'unpaid' ? isUnpaid(payment) : payment.status === filter

type CurrencyTotal = Record<Currency, number> & { count: number }

export interface Receivables {
    unpaid: CurrencyTotal
    overdue: CurrencyTotal
}

/** Lo que falta cobrar, por moneda y de todos los años. Usa el estado guardado de cada pago. */
export function summarizeReceivables(payments: ClientPayment[]): Receivables {
    const total = (items: ClientPayment[]): CurrencyTotal => {
        const sum = (currency: Currency) => items
            .filter((payment) => payment.currency === currency)
            .reduce((amount, payment) => amount + (payment.amount || 0), 0)
        return { ARS: sum('ARS'), USD: sum('USD'), count: items.length }
    }
    return {
        unpaid: total(payments.filter(isUnpaid)),
        overdue: total(payments.filter((payment) => payment.status === 'overdue')),
    }
}

const TH = "h-9 px-3 text-left text-[12px] font-normal text-sys-dim"
const TD = "px-3 py-2"

const shortDate = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('es-AR', {
    day: 'numeric',
    month: 'short',
    ...(date.startsWith(String(currentPeriod().year)) ? {} : { year: 'numeric' }),
})

type ClientMode = 'project' | 'occasional'

const currentPeriod = () => {
    const [year, month] = getLocalDateKey().split('-').map(Number)
    return { year, month }
}

export function AccountingPaymentsView({
    payments,
    loading,
    projects,
    initialFilter = null,
    accounts,
    onCreatePayment,
    onUpdatePayment,
    onDeletePayment,
    onRefresh,
}: AccountingPaymentsViewProps) {
    const { confirm } = useConfirm()
    const [searchTerm, setSearchTerm] = useState("")
    const [filterYear, setFilterYear] = useState<number | null>(() => initialFilter ? null : currentPeriod().year)
    const [filterMonth, setFilterMonth] = useState<number | null>(null)
    const [filterStatus, setFilterStatus] = useState<PaymentFilter | null>(initialFilter)
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [editingPayment, setEditingPayment] = useState<ClientPaymentWithProject | null>(null)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [invoicingStatus, setInvoicingStatus] = useState<InvoicingStatus>({ configured: false })
    const [invoicesByPayment, setInvoicesByPayment] = useState<Record<string, PaymentInvoice>>({})
    // Mientras no se sepa qué cobros ya tienen factura, no se ofrece emitir.
    const [invoicesState, setInvoicesState] = useState<'loading' | 'ready' | 'error'>('loading')
    const [invoiceTarget, setInvoiceTarget] = useState<ClientPaymentWithProject | null>(null)
    const [invoiceIssued, setInvoiceIssued] = useState(false)
    const [creditNotesByInvoice, setCreditNotesByInvoice] = useState<Record<string, PaymentCreditNote[]>>({})

    // Form state
    const [formClientMode, setFormClientMode] = useState<ClientMode>('project')
    const [formProjectId, setFormProjectId] = useState("")
    const [formClientName, setFormClientName] = useState("")
    const [formMonth, setFormMonth] = useState(() => currentPeriod().month)
    const [formYear, setFormYear] = useState(() => currentPeriod().year)
    const [formAmount, setFormAmount] = useState("")
    const [formCurrency, setFormCurrency] = useState<Currency>("ARS")
    const [formStatus, setFormStatus] = useState<PaymentStatus>("pending")
    const [formExpectedDate, setFormExpectedDate] = useState("")
    const [formPaymentDate, setFormPaymentDate] = useState("")
    const [formPaymentMethod, setFormPaymentMethod] = useState("")
    const [formInvoiceNumber, setFormInvoiceNumber] = useState("")
    const [formNotes, setFormNotes] = useState("")
    const [formAccountId, setFormAccountId] = useState("")

    // Flatten projects for select
    const flatProjects = flattenProjects(projects)
    const compatibleAccounts = accounts.filter(acc => acc.currency === formCurrency)

    useEffect(() => {
        if (!formAccountId) return
        const selectedAccount = accounts.find(acc => acc.id === formAccountId)
        if (selectedAccount && selectedAccount.currency !== formCurrency) {
            setFormAccountId("")
        }
    }, [accounts, formAccountId, formCurrency])

    useEffect(() => {
        fetch("/api/invoicing/issue")
            .then((response) => response.json())
            .then((body) => {
                if (!body?.ok) throw new Error("invoicing status")
                setInvoicingStatus(body.data)
                if (!body.data.environment) setInvoicesState('ready')
            })
            .catch(() => setInvoicesState('error'))
    }, [])

    // Último comprobante de cada cobro en el entorno configurado (el más nuevo
    // gana: una factura anulada queda detrás de la que la reemplaza). Los
    // rechazados y descartados no bloquean volver a emitir.
    const loadInvoices = useCallback(async () => {
        if (!invoicingStatus.environment || payments.length === 0) return
        const supabase = createClient()
        const { data, error } = await supabase
            .from("accounting_invoices")
            .select("id, payment_id, environment, status, amount_cents, voucher_class, voucher_number, sales_point, cae, cae_expiry, qr_url, receiver_condition, receiver_doc_number, receiver_name, last_error, created_at")
            .eq("environment", invoicingStatus.environment)
            .in("payment_id", payments.map((p) => p.id))
            .not("status", "in", "(rejected,discarded)")
            .order("created_at", { ascending: true })
        if (error) {
            setInvoicesState('error')
            return
        }
        const byPayment: Record<string, PaymentInvoice> = {}
        for (const invoice of (data ?? []) as PaymentInvoice[]) byPayment[invoice.payment_id] = invoice
        setInvoicesByPayment(byPayment)

        const invoiceIds = Object.values(byPayment).map((invoice) => invoice.id)
        if (invoiceIds.length === 0) {
            setCreditNotesByInvoice({})
            setInvoicesState('ready')
            return
        }
        const { data: notes, error: notesError } = await supabase
            .from("accounting_credit_notes")
            .select("id, invoice_id, status, mode, amount_cents, description, voucher_class, voucher_number, sales_point, cae, last_error")
            .in("invoice_id", invoiceIds)
            .not("status", "in", "(rejected,discarded)")
            .order("created_at", { ascending: true })
        if (notesError) {
            setInvoicesState('error')
            return
        }
        const byInvoice: Record<string, PaymentCreditNote[]> = {}
        for (const note of (notes ?? []) as PaymentCreditNote[]) {
            (byInvoice[note.invoice_id] ??= []).push(note)
        }
        setCreditNotesByInvoice(byInvoice)
        setInvoicesState('ready')
    }, [invoicingStatus.environment, payments])

    useEffect(() => { loadInvoices() }, [loadInvoices])

    // Filter payments
    const filteredPayments = payments.filter((p) => {
        if (searchTerm && !p.project_name?.toLowerCase().includes(searchTerm.toLowerCase())) return false
        if (filterYear && p.year !== filterYear) return false
        if (filterMonth && p.month !== filterMonth) return false
        if (filterStatus && !matchesStatus(p, filterStatus)) return false
        return true
    })

    const resetForm = () => {
        setFormClientMode('project')
        setFormProjectId("")
        setFormClientName("")
        setFormMonth(currentPeriod().month)
        setFormYear(currentPeriod().year)
        setFormAmount("")
        setFormCurrency("ARS")
        setFormStatus("pending")
        setFormExpectedDate("")
        setFormPaymentDate("")
        setFormPaymentMethod("")
        setFormInvoiceNumber("")
        setFormNotes("")
        setFormAccountId("")
        setEditingPayment(null)
    }

    const openCreateModal = () => {
        resetForm()
        setIsModalOpen(true)
    }

    const openEditModal = (payment: ClientPaymentWithProject) => {
        setEditingPayment(payment)
        setFormClientMode(payment.project_id ? 'project' : 'occasional')
        setFormProjectId(payment.project_id || "")
        setFormClientName(payment.project_id ? "" : payment.project_name)
        setFormMonth(payment.month)
        setFormYear(payment.year)
        setFormAmount(moneyToInput(payment.amount))
        setFormCurrency(payment.currency)
        setFormStatus(payment.status)
        setFormExpectedDate(payment.expected_payment_date || "")
        setFormPaymentDate(payment.payment_date || "")
        setFormPaymentMethod(payment.payment_method || "")
        setFormInvoiceNumber(payment.invoice_number || "")
        setFormNotes(payment.notes || "")
        setFormAccountId(payment.account_id || "")
        setIsModalOpen(true)
    }

    const handleSubmit = async () => {
        const clientName = formClientName.trim()
        const hasClient = formClientMode === 'project' ? Boolean(formProjectId) : Boolean(clientName)
        const amount = parseMoney(formAmount)
        if (!hasClient || amount === null || amount <= 0) return
        if (!Number.isInteger(formYear) || formYear < 2020 || formYear > 2100) return
        if (formAccountId) {
            const selectedAccount = accounts.find(acc => acc.id === formAccountId)
            if (!selectedAccount || selectedAccount.currency !== formCurrency) return
        }

        setIsSubmitting(true)
        try {
            const paymentData = {
                project_id: formClientMode === 'project' ? formProjectId : null,
                client_name: formClientMode === 'occasional' ? clientName : null,
                account_id: formAccountId || null,
                month: formMonth,
                year: formYear,
                amount,
                currency: formCurrency,
                status: formStatus,
                expected_payment_date: formExpectedDate || null,
                payment_date: formPaymentDate || null,
                payment_method: formPaymentMethod || null,
                invoice_number: formInvoiceNumber || null,
                notes: formNotes || null,
            }

            const succeeded = editingPayment
                ? await onUpdatePayment(editingPayment.id, paymentData)
                : Boolean(await onCreatePayment(paymentData))

            if (!succeeded) return

            setIsModalOpen(false)
            resetForm()
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDelete = async (payment: ClientPaymentWithProject) => {
        const accepted = await confirm({
            title: '¿Eliminar este pago?',
            description: `${payment.project_name} · ${MONTHS[payment.month - 1]} ${payment.year} · ${formatCurrency(payment.amount, payment.currency)}.${payment.status === 'paid' ? ' El saldo de la cuenta se recalcula sin este ingreso.' : ''}`,
            confirmText: 'Eliminar pago',
            tone: 'danger',
        })
        return accepted && await onDeletePayment(payment.id)
    }

    const years = [...new Set([currentPeriod().year + 1, currentPeriod().year, ...payments.map((p) => p.year)])]
        .sort((a, b) => b - a)

    const formatCurrency = formatMoney

    // Export to CSV
    const exportToCSV = () => {
        const headers = ['Cliente', 'Mes', 'Año', 'Monto', 'Moneda', 'Estado', 'Fecha Esperada', 'Fecha Pago', 'Método', 'Factura', 'Notas']
        const rows = filteredPayments.map(p => [
            p.project_name,
            MONTHS[p.month - 1],
            p.year,
            p.amount,
            p.currency,
            STATUS_CONFIG[p.status].label,
            p.expected_payment_date || '',
            p.payment_date || '',
            p.payment_method || '',
            p.invoice_number || '',
            p.notes || ''
        ])

        downloadCsv(`pagos_${filterYear ?? 'todos'}${filterMonth ? '_' + MONTHS[filterMonth - 1] : ''}.csv`, [headers, ...rows])
    }

    if (loading) return <Loading label="Cargando pagos" />

    const receivables = summarizeReceivables(payments)
    const today = getLocalDateKey()
    const isLate = (payment: ClientPayment) =>
        isUnpaid(payment) && Boolean(payment.expected_payment_date) && payment.expected_payment_date! < today
    const latePending = payments.filter((payment) => payment.status === 'pending' && isLate(payment)).length

    const toggleStatus = (filter: PaymentFilter) => {
        const active = filterStatus === filter
        setFilterStatus(active ? null : filter)
        // Una deuda de otro año también es deuda: el total y la lista tienen que coincidir.
        if (!active) {
            setSearchTerm("")
            setFilterYear(null)
            setFilterMonth(null)
        }
    }

    const hasFilters = Boolean(searchTerm || filterMonth || filterStatus) || filterYear !== currentPeriod().year
    const clearFilters = () => {
        setSearchTerm("")
        setFilterYear(currentPeriod().year)
        setFilterMonth(null)
        setFilterStatus(null)
    }

    const count = (n: number) => `${n} ${n === 1 ? 'pago' : 'pagos'}`

    return (
        <Page>
            <Stats
                items={[
                    {
                        label: 'Falta cobrar en pesos',
                        value: formatCurrency(receivables.unpaid.ARS, 'ARS'),
                        hint: receivables.unpaid.count === 0 ? 'Nada pendiente' : `${count(receivables.unpaid.count)} en total`,
                        onClick: () => toggleStatus('unpaid'),
                    },
                    {
                        label: 'Falta cobrar en dólares',
                        value: formatCurrency(receivables.unpaid.USD, 'USD'),
                        onClick: () => toggleStatus('unpaid'),
                    },
                    {
                        label: 'Vencido',
                        value: <>
                            {formatCurrency(receivables.overdue.ARS, 'ARS')}
                            {receivables.overdue.USD > 0 && <span className="block text-[13px]">y {formatCurrency(receivables.overdue.USD, 'USD')}</span>}
                        </>,
                        tone: receivables.overdue.count > 0 ? 'danger' : 'default',
                        hint: [
                            receivables.overdue.count === 0 ? 'Nada marcado como vencido' : count(receivables.overdue.count),
                            latePending > 0 && `${latePending} ${latePending === 1 ? 'pendiente pasado' : 'pendientes pasados'} de fecha`,
                        ].filter(Boolean).join(' · '),
                        onClick: () => toggleStatus('overdue'),
                    },
                ]}
            />

            <div className="mb-3 mt-6 flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sys-dim" aria-hidden />
                    <input
                        type="text"
                        aria-label="Buscar cliente"
                        placeholder="Buscar cliente"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className={cn(INPUT, "pl-8")}
                    />
                </div>

                <select
                    aria-label="Estado"
                    value={filterStatus || ""}
                    onChange={(e) => setFilterStatus(e.target.value as PaymentFilter || null)}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="">Todos los estados</option>
                    <option value="unpaid">Falta cobrar</option>
                    {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                        <option key={key} value={key}>{config.label}</option>
                    ))}
                </select>

                <select
                    aria-label="Mes"
                    value={filterMonth || ""}
                    onChange={(e) => setFilterMonth(e.target.value ? parseInt(e.target.value) : null)}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="">Todos los meses</option>
                    {MONTHS.map((month, idx) => (
                        <option key={idx} value={idx + 1}>{month}</option>
                    ))}
                </select>

                <select
                    aria-label="Año"
                    value={filterYear ?? ""}
                    onChange={(e) => setFilterYear(e.target.value ? parseInt(e.target.value) : null)}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="">Todos los años</option>
                    {years.map(year => (
                        <option key={year} value={year}>{year}</option>
                    ))}
                </select>

                <div className="flex w-full items-center justify-end gap-2 sm:ml-auto sm:w-auto">
                    <Button variant="ghost" onClick={exportToCSV}>
                        <Download className="h-4 w-4" aria-hidden /> Exportar
                    </Button>
                    <Button variant="primary" onClick={openCreateModal}>
                        <Plus className="h-4 w-4" aria-hidden /> Nuevo pago
                    </Button>
                </div>
            </div>

            <div className={cn(SURFACE, "overflow-x-auto")}>
                {filteredPayments.length === 0 ? (
                    payments.length === 0 ? (
                        <EmptyState title="Todavía no hay pagos" description="Cargá lo que cada cliente tiene que pagar por mes. Cuando entre la plata, marcalo como pagado." />
                    ) : (
                        <EmptyState
                            title="Ningún pago coincide con los filtros"
                            action={hasFilters && <Button onClick={clearFilters}>Limpiar filtros</Button>}
                        />
                    )
                ) : (
                    <table className="w-full text-[13px]">
                        <thead>
                            <tr className="border-b border-sys-line">
                                <th className={TH}>Cliente</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Período</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Estado</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Esperado</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Cobrado</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Factura</th>
                                <th className={cn(TH, "text-right")}>Monto</th>
                                <th className={cn(TH, "hidden w-20 lg:table-cell")}><span className="sr-only">Acciones</span></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-sys-line/60">
                            {filteredPayments.map((payment) => {
                                const statusConfig = STATUS_CONFIG[payment.status]
                                const late = isLate(payment)
                                const invoiceCell = (
                                    <InvoiceCell
                                        payment={payment}
                                        invoice={invoicesByPayment[payment.id] ?? null}
                                        state={invoicesState}
                                        onRetry={() => { setInvoicesState('loading'); void loadInvoices() }}
                                        onOpen={() => setInvoiceTarget(payment)}
                                    />
                                )
                                return (
                                    <tr key={payment.id} className="h-11 align-top transition-colors hover:bg-sys-hover lg:align-middle">
                                        <td className={TD}>
                                            <div className="flex items-start gap-2.5">
                                                <span
                                                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                                                    style={{ backgroundColor: payment.project_color || '#6366f1' }}
                                                    aria-hidden
                                                />
                                                <div className="min-w-0">
                                                    <button type="button" title="Editar pago" onClick={() => openEditModal(payment)} className="text-left font-medium text-sys-strong underline-offset-2 hover:underline [@media(pointer:coarse)]:py-1">
                                                        {payment.project_name}
                                                    </button>
                                                    <div className="space-y-1 text-[12px] text-sys-dim lg:hidden">
                                                        <p>
                                                            {MONTHS[payment.month - 1]} {payment.year}
                                                            {payment.payment_date
                                                                ? ` · cobrado ${shortDate(payment.payment_date)}`
                                                                : payment.expected_payment_date && <> · <span className={cn(late && "text-sys-danger")}>esperado {shortDate(payment.expected_payment_date)}</span></>}
                                                        </p>
                                                        {invoiceCell}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className={cn(TD, "hidden whitespace-nowrap lg:table-cell")}>{MONTHS[payment.month - 1]} {payment.year}</td>
                                        <td className={cn(TD, "hidden lg:table-cell")}><Status tone={statusConfig.tone}>{statusConfig.label}</Status></td>
                                        <td
                                            className={cn(TD, "hidden whitespace-nowrap tabular-nums lg:table-cell", late ? "text-sys-danger" : "text-sys-dim")}
                                            title={late ? 'Pasó la fecha esperada y sigue sin cobrarse' : undefined}
                                        >
                                            {payment.expected_payment_date ? shortDate(payment.expected_payment_date) : '–'}
                                        </td>
                                        <td className={cn(TD, "hidden whitespace-nowrap tabular-nums text-sys-dim lg:table-cell")}>
                                            {payment.payment_date ? shortDate(payment.payment_date) : '–'}
                                        </td>
                                        <td className={cn(TD, "hidden lg:table-cell")}>{invoiceCell}</td>
                                        <td className={cn(TD, "whitespace-nowrap text-right")}>
                                            <span className={cn("font-medium tabular-nums", payment.status === 'cancelled' ? "text-sys-dim line-through" : "text-sys-strong")}>
                                                {formatCurrency(payment.amount, payment.currency)}
                                            </span>
                                            <Status tone={statusConfig.tone} className="mt-0.5 block lg:hidden">{statusConfig.label}</Status>
                                        </td>
                                        <td className={cn(TD, "hidden py-1 lg:table-cell")}>
                                            <div className="flex justify-end">
                                                <IconButton label="Editar pago" onClick={() => openEditModal(payment)}><Pencil className="h-4 w-4" /></IconButton>
                                                <IconButton label="Eliminar pago" onClick={() => handleDelete(payment)} className="hover:text-sys-danger"><Trash2 className="h-4 w-4" /></IconButton>
                                            </div>
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                )}
            </div>
            {filteredPayments.length > 0 && (
                <p className="mt-2 px-3 text-[12px] tabular-nums text-sys-dim">
                    {count(filteredPayments.length)} en la lista
                </p>
            )}

            {invoiceTarget && (
                <AccountingInvoiceDialog
                    payment={invoiceTarget}
                    invoice={invoicesByPayment[invoiceTarget.id] ?? null}
                    creditNotes={creditNotesByInvoice[invoicesByPayment[invoiceTarget.id]?.id ?? ""] ?? []}
                    status={invoicingStatus}
                    onClose={() => {
                        setInvoiceTarget(null)
                        if (invoiceIssued) {
                            setInvoiceIssued(false)
                            onRefresh()
                        }
                    }}
                    onIssued={() => { setInvoiceIssued(true); loadInvoices() }}
                />
            )}

            {isModalOpen && (
                <Modal
                    title={editingPayment ? 'Editar pago' : 'Nuevo pago'}
                    onClose={() => setIsModalOpen(false)}
                    footer={<>
                        {editingPayment && (
                            <Button
                                variant="danger"
                                className="mr-auto"
                                onClick={async () => { if (await handleDelete(editingPayment)) setIsModalOpen(false) }}
                            >
                                Eliminar
                            </Button>
                        )}
                        <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                        <Button
                            variant="primary"
                            onClick={handleSubmit}
                            loading={isSubmitting}
                            disabled={(formClientMode === 'project' ? !formProjectId : !formClientName.trim()) || (parseMoney(formAmount) ?? 0) <= 0 || !Number.isInteger(formYear) || formYear < 2020 || formYear > 2100}
                        >
                            {editingPayment ? "Guardar cambios" : "Crear pago"}
                        </Button>
                    </>}
                >
                    <div className="space-y-4">
                        <div>
                            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[12px] text-sys-dim">Cliente</span>
                                <Segmented
                                    label="Tipo de cliente"
                                    items={[{ id: 'project', label: 'Habitual' }, { id: 'occasional', label: 'Ocasional' }]}
                                    value={formClientMode}
                                    onChange={setFormClientMode}
                                />
                            </div>
                            {formClientMode === 'project' ? (
                                <select data-autofocus aria-label="Cliente habitual" value={formProjectId} onChange={(e) => setFormProjectId(e.target.value)} className={INPUT}>
                                    <option value="">Elegí un cliente</option>
                                    {flatProjects.map(p => (
                                        <option key={p.id} value={p.id}>{p.nombre}</option>
                                    ))}
                                </select>
                            ) : (
                                <input
                                    type="text"
                                    aria-label="Cliente ocasional"
                                    value={formClientName}
                                    onChange={(e) => setFormClientName(e.target.value)}
                                    placeholder="Nombre del cliente"
                                    autoFocus
                                    className={INPUT}
                                />
                            )}
                        </div>

                        <div className="flex items-start gap-3">
                            <Field label="Monto" className="min-w-0 flex-1">
                                <MoneyInput currency={formCurrency} value={formAmount} onValueChange={setFormAmount} placeholder="0,00" />
                            </Field>
                            <div>
                                <span className="mb-1.5 block text-[12px] text-sys-dim">Moneda</span>
                                <Segmented label="Moneda" items={[{ id: 'ARS', label: 'ARS' }, { id: 'USD', label: 'USD' }]} value={formCurrency} onChange={setFormCurrency} />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Mes">
                                <select value={formMonth} onChange={(e) => setFormMonth(parseInt(e.target.value))} className={INPUT}>
                                    {MONTHS.map((month, idx) => (
                                        <option key={idx} value={idx + 1}>{month}</option>
                                    ))}
                                </select>
                            </Field>
                            <Field label="Año">
                                <input type="number" value={Number.isNaN(formYear) ? "" : formYear} onChange={(e) => setFormYear(parseInt(e.target.value))} className={INPUT} />
                            </Field>
                        </div>

                        <div>
                            <span className="mb-1.5 block text-[12px] text-sys-dim">Estado</span>
                            <Segmented
                                label="Estado"
                                items={(Object.keys(STATUS_CONFIG) as PaymentStatus[]).map((status) => ({ id: status, label: STATUS_CONFIG[status].label }))}
                                value={formStatus}
                                onChange={setFormStatus}
                                className="max-w-full overflow-x-auto"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Fecha esperada" className="min-w-0">
                                <input type="date" value={formExpectedDate} onChange={(e) => setFormExpectedDate(e.target.value)} className={INPUT} />
                            </Field>
                            <Field label="Fecha de pago" className="min-w-0">
                                <input type="date" value={formPaymentDate} onChange={(e) => setFormPaymentDate(e.target.value)} className={INPUT} />
                            </Field>
                        </div>

                        <Field label="Cuenta destino">
                            <select value={formAccountId} onChange={(e) => setFormAccountId(e.target.value)} className={INPUT}>
                                <option value="">Sin asignar</option>
                                {compatibleAccounts.map(acc => (
                                    <option key={acc.id} value={acc.id}>
                                        {acc.name} ({acc.currency})
                                    </option>
                                ))}
                            </select>
                        </Field>

                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Método de pago">
                                <input type="text" value={formPaymentMethod} onChange={(e) => setFormPaymentMethod(e.target.value)} placeholder="Ej: Transferencia" className={INPUT} />
                            </Field>
                            <Field label="N.º de factura">
                                <input type="text" value={formInvoiceNumber} onChange={(e) => setFormInvoiceNumber(e.target.value)} placeholder="Ej: FA-00123" className={INPUT} />
                            </Field>
                        </div>

                        <Field label="Notas">
                            <textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} rows={3} className={cn(INPUT, "resize-none")} />
                        </Field>
                    </div>
                </Modal>
            )}
        </Page>
    )
}

function InvoiceCell({
    payment,
    invoice,
    state,
    onRetry,
    onOpen,
}: {
    payment: ClientPaymentWithProject
    invoice: PaymentInvoice | null
    state: 'loading' | 'ready' | 'error'
    onRetry: () => void
    onOpen: () => void
}) {
    // El número abre el diálogo de la factura: PDF, descarga y notas de crédito.
    if (invoice?.status === "authorized" || invoice?.status === "credited") {
        const credited = invoice.status === "credited"
        return (
            <button
                onClick={onOpen}
                className="whitespace-nowrap text-left tabular-nums text-sys-soft underline-offset-2 hover:text-sys-strong hover:underline [@media(pointer:coarse)]:min-h-10"
                title={credited ? "Anulada por nota de crédito" : invoice.cae ? `CAE ${invoice.cae} · vence ${invoice.cae_expiry}` : undefined}
            >
                <span className={cn(credited && "line-through text-sys-dim")}>{formatVoucherNumber(invoice)}</span>
                {credited && <span className="ml-1.5 text-[12px] text-sys-dim no-underline">anulada</span>}
                {invoice.environment === "test" && <span className="ml-1.5 text-[12px] text-sys-dim">prueba</span>}
            </button>
        )
    }
    if (invoice?.status === "conflict") {
        return <span className="text-[12px] text-sys-danger" title={invoice.last_error ?? undefined}>Revisar en ARCA</span>
    }
    if (invoice && (invoice.status === "pending" || invoice.status === "indeterminate")) {
        return (
            <button onClick={onOpen} className="text-left text-[12px] text-sys-warn underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-10">
                Sin confirmar · reintentar
            </button>
        )
    }
    // Un número cargado a mano sigue siendo válido: no se ofrece emitir otra.
    if (payment.invoice_number) {
        return <span className="text-sys-soft tabular-nums">{payment.invoice_number}</span>
    }
    if (payment.status !== "paid" || payment.currency !== "ARS") {
        return <span className="hidden text-sys-dim lg:inline">–</span>
    }
    if (state === 'loading') return <span className="text-[12px] text-sys-dim">Consultando…</span>
    if (state === 'error') {
        return (
            <button onClick={onRetry} className="text-left text-[12px] text-sys-warn underline-offset-2 hover:underline [@media(pointer:coarse)]:min-h-10">
                No se pudo consultar · reintentar
            </button>
        )
    }
    return (
        <Button onClick={onOpen} className="h-7 px-2 text-[12px]">
            Emitir<span className="lg:hidden"> factura</span>
        </Button>
    )
}

function flattenProjects(projects: ProjectWithChildren[], result: ProjectWithChildren[] = []): ProjectWithChildren[] {
    for (const p of projects) {
        result.push(p)
        if (p.children?.length) {
            flattenProjects(p.children, result)
        }
    }
    return result
}
