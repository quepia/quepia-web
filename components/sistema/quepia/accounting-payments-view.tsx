"use client"

import { useCallback, useEffect, useState } from "react"
import { Search, Plus, Edit2, Trash2, Download, X, Check, Clock, AlertCircle, Loader2, type LucideIcon } from "lucide-react"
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
import { MoneyInput } from "./money-input"
import type { PaymentCreditNote } from "./accounting-credit-note-panel"
import type { ClientPayment, ClientPaymentWithProject, ClientPaymentInsert, ClientPaymentUpdate, PaymentStatus, Currency, Account } from "@/types/accounting"
import type { ProjectWithChildren } from "@/types/sistema"

interface AccountingPaymentsViewProps {
    payments: ClientPaymentWithProject[]
    loading: boolean
    projects: ProjectWithChildren[]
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

const STATUS_CONFIG: Record<PaymentStatus, { label: string; color: string; icon: LucideIcon }> = {
    pending: { label: 'Pendiente', color: 'text-yellow-400 bg-yellow-400/10 border-yellow-400/20', icon: Clock },
    paid: { label: 'Pagado', color: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20', icon: Check },
    overdue: { label: 'Vencido', color: 'text-red-400 bg-red-400/10 border-red-400/20', icon: AlertCircle },
    cancelled: { label: 'Cancelado', color: 'text-white/40 bg-white/5 border-white/10', icon: X },
}

type ClientMode = 'project' | 'occasional'

const currentPeriod = () => {
    const [year, month] = getLocalDateKey().split('-').map(Number)
    return { year, month }
}

export function AccountingPaymentsView({
    payments,
    loading,
    projects,
    accounts,
    onCreatePayment,
    onUpdatePayment,
    onDeletePayment,
    onRefresh,
}: AccountingPaymentsViewProps) {
    const { confirm } = useConfirm()
    const [searchTerm, setSearchTerm] = useState("")
    const [filterYear, setFilterYear] = useState<number>(() => currentPeriod().year)
    const [filterMonth, setFilterMonth] = useState<number | null>(null)
    const [filterStatus, setFilterStatus] = useState<PaymentStatus | null>(null)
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
        if (filterStatus && p.status !== filterStatus) return false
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
        if (accepted) await onDeletePayment(payment.id)
    }

    const years = [...new Set([currentPeriod().year + 1, currentPeriod().year, filterYear, ...payments.map((p) => p.year)])]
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

        downloadCsv(`pagos_${filterYear}${filterMonth ? '_' + MONTHS[filterMonth - 1] : ''}.csv`, [headers, ...rows])
    }

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <div className="animate-spin h-8 w-8 border-2 border-white/20 border-t-emerald-400 rounded-full" />
            </div>
        )
    }

    return (
        <div className="p-4 sm:p-6">
            {/* Filters */}
            <div className="flex flex-wrap items-center gap-3 mb-6">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                    <input
                        type="text"
                        placeholder="Buscar cliente..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full pl-9 pr-4 py-2 bg-white/[0.05] border border-white/[0.1] rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500/50 transition-colors"
                    />
                </div>

                <select
                    value={filterYear}
                    onChange={(e) => setFilterYear(parseInt(e.target.value))}
                    className="px-3 py-2 bg-white/[0.05] border border-white/[0.1] rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500/50"
                >
                    {years.map(year => (
                        <option key={year} value={year} className="bg-[#1a1a1a]">{year}</option>
                    ))}
                </select>

                <select
                    value={filterMonth || ""}
                    onChange={(e) => setFilterMonth(e.target.value ? parseInt(e.target.value) : null)}
                    className="px-3 py-2 bg-white/[0.05] border border-white/[0.1] rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500/50"
                >
                    <option value="" className="bg-[#1a1a1a]">Todos los meses</option>
                    {MONTHS.map((month, idx) => (
                        <option key={idx} value={idx + 1} className="bg-[#1a1a1a]">{month}</option>
                    ))}
                </select>

                <select
                    value={filterStatus || ""}
                    onChange={(e) => setFilterStatus(e.target.value as PaymentStatus || null)}
                    className="px-3 py-2 bg-white/[0.05] border border-white/[0.1] rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500/50"
                >
                    <option value="" className="bg-[#1a1a1a]">Todos los estados</option>
                    {Object.entries(STATUS_CONFIG).map(([key, config]) => (
                        <option key={key} value={key} className="bg-[#1a1a1a]">{config.label}</option>
                    ))}
                </select>

                <div className="flex-1" />

                <button
                    onClick={exportToCSV}
                    className="flex items-center gap-2 px-3 py-2 text-white/60 hover:text-white border border-white/[0.1] hover:border-white/20 rounded-lg text-sm transition-colors"
                >
                    <Download className="h-4 w-4" />
                    Exportar
                </button>

                <button
                    onClick={openCreateModal}
                    className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-sm font-medium transition-colors"
                >
                    <Plus className="h-4 w-4" />
                    Nuevo Pago
                </button>
            </div>

            {/* Table */}
            <div className="rounded-xl border border-white/[0.06] overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                    <thead className="bg-white/[0.02] border-b border-white/[0.06]">
                        <tr>
                            <th className="px-6 py-4 font-medium text-white/40">Cliente</th>
                            <th className="px-6 py-4 font-medium text-white/40">Período</th>
                            <th className="px-6 py-4 font-medium text-white/40">Monto</th>
                            <th className="px-6 py-4 font-medium text-white/40">Estado</th>
                            <th className="px-6 py-4 font-medium text-white/40">Fecha Esperada</th>
                            <th className="px-6 py-4 font-medium text-white/40">Fecha Pago</th>
                            <th className="px-6 py-4 font-medium text-white/40">Factura</th>
                            <th className="px-6 py-4 font-medium text-white/40 text-right">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                        {filteredPayments.length === 0 ? (
                            <tr>
                                <td colSpan={8} className="px-6 py-12 text-center text-white/40">
                                    No hay pagos registrados
                                </td>
                            </tr>
                        ) : (
                            filteredPayments.map((payment) => {
                                const statusConfig = STATUS_CONFIG[payment.status]
                                const StatusIcon = statusConfig.icon
                                return (
                                    <tr key={payment.id} className="hover:bg-white/[0.02] transition-colors">
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-3">
                                                <div
                                                    className="w-3 h-3 rounded-full"
                                                    style={{ backgroundColor: payment.project_color || '#6366f1' }}
                                                />
                                                <span className="font-medium text-white/90">{payment.project_name}</span>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-white/60">
                                            {MONTHS[payment.month - 1]} {payment.year}
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className={cn(
                                                "font-medium",
                                                payment.currency === 'USD' ? 'text-blue-400' : 'text-emerald-400'
                                            )}>
                                                {formatCurrency(payment.amount, payment.currency)}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className={cn(
                                                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border",
                                                statusConfig.color
                                            )}>
                                                <StatusIcon className="h-3 w-3" />
                                                {statusConfig.label}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4 text-white/40 tabular-nums">
                                            {payment.expected_payment_date || '-'}
                                        </td>
                                        <td className="px-6 py-4 text-white/40 tabular-nums">
                                            {payment.payment_date || '-'}
                                        </td>
                                        <td className="px-6 py-4">
                                            <InvoiceCell
                                                payment={payment}
                                                invoice={invoicesByPayment[payment.id] ?? null}
                                                state={invoicesState}
                                                onRetry={() => { setInvoicesState('loading'); void loadInvoices() }}
                                                onOpen={() => setInvoiceTarget(payment)}
                                            />
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <div className="flex items-center justify-end gap-1">
                                                <button
                                                    onClick={() => openEditModal(payment)}
                                                    className="p-2 text-white/40 hover:text-white hover:bg-white/[0.05] rounded-lg transition-colors"
                                                >
                                                    <Edit2 className="h-4 w-4" />
                                                </button>
                                                <button
                                                        onClick={() => handleDelete(payment)}
                                                    aria-label="Eliminar pago"
                                                        className="p-2 text-white/40 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                            </div>
                                        </td>
                                    </tr>
                                )
                            })
                        )}
                    </tbody>
                </table>
            </div>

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

            {/* Modal */}
            {isModalOpen && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
                    <div
                        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                        onClick={() => setIsModalOpen(false)}
                    />
                    <div className="relative bg-[#1a1a1a] w-full h-[100svh] sm:h-auto sm:max-w-lg p-4 sm:p-6 border-0 sm:border sm:border-white/10 rounded-t-2xl sm:rounded-xl shadow-2xl sm:max-h-[90vh] overflow-y-auto">
                        <h2 className="text-xl font-bold text-white mb-6">
                            {editingPayment ? 'Editar Pago' : 'Nuevo Pago'}
                        </h2>

                        <div className="space-y-4">
                            {/* Cliente */}
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">Cliente *</label>
                                <div className="grid grid-cols-2 gap-2 mb-3">
                                    <button
                                        type="button"
                                        onClick={() => setFormClientMode('project')}
                                        className={cn(
                                            "px-3 py-2 rounded-lg text-sm font-medium border transition-colors",
                                            formClientMode === 'project'
                                                ? "bg-emerald-500/20 border-emerald-500 text-emerald-400"
                                                : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                                        )}
                                    >
                                        Cliente habitual
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormClientMode('occasional')}
                                        className={cn(
                                            "px-3 py-2 rounded-lg text-sm font-medium border transition-colors",
                                            formClientMode === 'occasional'
                                                ? "bg-emerald-500/20 border-emerald-500 text-emerald-400"
                                                : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                                        )}
                                    >
                                        Cliente ocasional
                                    </button>
                                </div>
                                {formClientMode === 'project' ? (
                                    <select
                                        value={formProjectId}
                                        onChange={(e) => setFormProjectId(e.target.value)}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500 transition-colors"
                                    >
                                        <option value="" className="bg-[#1a1a1a]">Seleccionar cliente...</option>
                                        {flatProjects.map(p => (
                                            <option key={p.id} value={p.id} className="bg-[#1a1a1a]">{p.nombre}</option>
                                        ))}
                                    </select>
                                ) : (
                                    <input
                                        type="text"
                                        value={formClientName}
                                        onChange={(e) => setFormClientName(e.target.value)}
                                        placeholder="Nombre del cliente ocasional"
                                        autoFocus
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-emerald-500 transition-colors"
                                    />
                                )}
                            </div>

                            {/* Período */}
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Mes *</label>
                                    <select
                                        value={formMonth}
                                        onChange={(e) => setFormMonth(parseInt(e.target.value))}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500"
                                    >
                                        {MONTHS.map((month, idx) => (
                                            <option key={idx} value={idx + 1} className="bg-[#1a1a1a]">{month}</option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Año *</label>
                                    <input
                                        type="number"
                                        value={Number.isNaN(formYear) ? "" : formYear}
                                        onChange={(e) => setFormYear(parseInt(e.target.value))}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500"
                                    />
                                </div>
                            </div>

                            {/* Monto y Moneda */}
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Monto *</label>
                                    <MoneyInput
                                        currency={formCurrency}
                                        value={formAmount}
                                        onValueChange={setFormAmount}
                                        placeholder="0,00"
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Moneda</label>
                                    <div className="flex gap-2">
                                        {(['ARS', 'USD'] as Currency[]).map((curr) => (
                                            <button
                                                key={curr}
                                                type="button"
                                                onClick={() => setFormCurrency(curr)}
                                                className={cn(
                                                    "flex-1 px-3 py-3 rounded-lg text-sm font-medium border transition-colors",
                                                    formCurrency === curr
                                                        ? curr === 'USD' ? "bg-blue-500/20 border-blue-500 text-blue-400" : "bg-emerald-500/20 border-emerald-500 text-emerald-400"
                                                        : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                                                )}
                                            >
                                                {curr}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* Estado */}
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">Estado</label>
                                <div className="grid grid-cols-4 gap-2">
                                    {(Object.keys(STATUS_CONFIG) as PaymentStatus[]).map((status) => (
                                        <button
                                            key={status}
                                            type="button"
                                            onClick={() => setFormStatus(status)}
                                            className={cn(
                                                "px-3 py-2 rounded-lg text-xs font-medium border transition-colors",
                                                formStatus === status
                                                    ? STATUS_CONFIG[status].color
                                                    : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                                            )}
                                        >
                                            {STATUS_CONFIG[status].label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Fechas */}
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Fecha Esperada</label>
                                    <input
                                        type="date"
                                        value={formExpectedDate}
                                        onChange={(e) => setFormExpectedDate(e.target.value)}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Fecha de Pago</label>
                                    <input
                                        type="date"
                                        value={formPaymentDate}
                                        onChange={(e) => setFormPaymentDate(e.target.value)}
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500"
                                    />
                                </div>
                            </div>

                            {/* Método e Invoice */}
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Método de Pago</label>
                                    <input
                                        type="text"
                                        value={formPaymentMethod}
                                        onChange={(e) => setFormPaymentMethod(e.target.value)}
                                        placeholder="Ej: Transferencia"
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-emerald-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-white/80 mb-2">Nº Factura</label>
                                    <input
                                        type="text"
                                        value={formInvoiceNumber}
                                        onChange={(e) => setFormInvoiceNumber(e.target.value)}
                                        placeholder="Ej: FA-00123"
                                        className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-emerald-500"
                                    />
                                </div>
                            </div>

                            {/* Cuenta destino */}
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">Cuenta destino</label>
                                <select
                                    value={formAccountId}
                                    onChange={(e) => setFormAccountId(e.target.value)}
                                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white outline-none focus:border-emerald-500 transition-colors"
                                >
                                    <option value="" className="bg-[#1a1a1a]">Sin asignar</option>
                                    {compatibleAccounts.map(acc => (
                                        <option key={acc.id} value={acc.id} className="bg-[#1a1a1a]">
                                            {acc.name} ({acc.currency})
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Notas */}
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">Notas</label>
                                <textarea
                                    value={formNotes}
                                    onChange={(e) => setFormNotes(e.target.value)}
                                    placeholder="Notas adicionales..."
                                    rows={3}
                                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-emerald-500 resize-none"
                                />
                            </div>

                            {/* Submit */}
                            <button
                                onClick={handleSubmit}
                                disabled={(formClientMode === 'project' ? !formProjectId : !formClientName.trim()) || (parseMoney(formAmount) ?? 0) <= 0 || !Number.isInteger(formYear) || formYear < 2020 || formYear > 2100 || isSubmitting}
                                className="w-full mt-2 px-4 py-3 bg-emerald-500 text-white font-medium rounded-lg hover:bg-emerald-600 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                            >
                                {isSubmitting ? (
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                ) : (
                                    editingPayment ? "Guardar Cambios" : "Crear Pago"
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

// Helper to flatten project tree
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
                className="text-left text-white/60 hover:text-white underline-offset-2 hover:underline tabular-nums"
                title={credited ? "Anulada por nota de crédito" : invoice.cae ? `CAE ${invoice.cae} · vence ${invoice.cae_expiry}` : undefined}
            >
                <span className={cn(credited && "line-through text-white/40")}>{formatVoucherNumber(invoice)}</span>
                {credited && <span className="ml-1.5 text-xs text-white/40 no-underline">anulada</span>}
                {invoice.environment === "test" && <span className="ml-1.5 text-xs text-white/30">prueba</span>}
            </button>
        )
    }
    if (invoice?.status === "conflict") {
        return <span className="text-xs text-red-400" title={invoice.last_error ?? undefined}>Revisar en ARCA</span>
    }
    if (invoice && (invoice.status === "pending" || invoice.status === "indeterminate")) {
        return (
            <button onClick={onOpen} className="text-xs text-amber-400 hover:text-amber-300">
                Sin confirmar · reintentar
            </button>
        )
    }
    // Un número cargado a mano sigue siendo válido: no se ofrece emitir otra.
    if (payment.invoice_number) {
        return <span className="text-white/60 tabular-nums">{payment.invoice_number}</span>
    }
    if (payment.status !== "paid" || payment.currency !== "ARS") {
        return <span className="text-white/20">-</span>
    }
    if (state === 'loading') return <span className="text-xs text-white/30">Consultando…</span>
    if (state === 'error') {
        return (
            <button onClick={onRetry} className="text-left text-xs text-amber-400 hover:text-amber-300">
                No se pudo consultar · reintentar
            </button>
        )
    }
    return (
        <button
            onClick={onOpen}
            className="text-xs text-white/50 hover:text-white border border-white/10 hover:border-white/20 rounded-md px-2 py-1 transition-colors"
        >
            Emitir
        </button>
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
