"use client"

import { useState, useMemo, useEffect, useRef } from "react"
import { Download, Loader2, MoreHorizontal, Pencil, Plus, Search, Trash2, Upload } from "lucide-react"
import { Button, EmptyState, Field, INPUT, Loading, Modal, Page, Segmented, SURFACE } from "@/components/sistema/ui"
import { useConfirm } from "@/components/ui/confirm-provider"
import { cn } from "@/lib/sistema/utils"
import { downloadCsv } from "@/lib/sistema/csv"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import type { Expense, ExpenseWithCategory, ExpenseInsert, ExpenseUpdate, ExpenseCategory, ExpenseSubcategory, Account, Currency, AccountingCounterparty, ExpenseAnalytics, ExpenseType } from "@/types/accounting"
import { AccountingExpenseAnalytics } from "./accounting-expense-analytics"
import { BoardPopover, PanelDivider, PanelItem } from "./board-popover"
import { MoneyInput } from "./money-input"

const getTodayDate = () => getLocalDateKey()
const RECEIPT_TYPES = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"

interface AccountingExpensesViewProps {
    expenses: ExpenseWithCategory[]
    loading: boolean
    categories: ExpenseCategory[]
    subcategories: ExpenseSubcategory[]
    accounts: Account[]
    counterparties: AccountingCounterparty[]
    analytics: ExpenseAnalytics | null
    analyticsLoading: boolean
    analyticsError: string | null
    onFetchAnalytics: (year: number, currency: Currency) => void
    onCreateCounterparty: (counterparty: { name: string; kind: AccountingCounterparty['kind'] }) => Promise<AccountingCounterparty | null>
    onCreateExpense: (expense: ExpenseInsert) => Promise<Expense | null>
    onUpdateExpense: (id: string, updates: ExpenseUpdate) => Promise<boolean>
    onDeleteExpense: (expense: ExpenseWithCategory) => Promise<boolean>
    onUploadReceipt: (file: File, expense: ExpenseWithCategory) => Promise<boolean>
    onOpenReceipt: (path: string) => void
}

export function AccountingExpensesView({
    expenses,
    loading,
    categories,
    subcategories,
    accounts,
    counterparties,
    analytics,
    analyticsLoading,
    analyticsError,
    onFetchAnalytics,
    onCreateCounterparty,
    onCreateExpense,
    onUpdateExpense,
    onDeleteExpense,
    onUploadReceipt,
    onOpenReceipt,
}: AccountingExpensesViewProps) {
    const { confirm } = useConfirm()
    const [searchTerm, setSearchTerm] = useState("")
    const [filterCategory, setFilterCategory] = useState<string | null>(null)
    const [filterStartDate, setFilterStartDate] = useState("")
    const [filterEndDate, setFilterEndDate] = useState("")
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [editingExpense, setEditingExpense] = useState<ExpenseWithCategory | null>(null)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [uploadingId, setUploadingId] = useState<string | null>(null)
    const [viewMode, setViewMode] = useState<'records' | 'analysis'>('records')
    // Un solo selector de archivos para toda la lista: guarda a qué gasto va.
    const fileInputRef = useRef<HTMLInputElement>(null)
    const uploadTarget = useRef<ExpenseWithCategory | null>(null)
    // Form state
    const [formDate, setFormDate] = useState(getTodayDate)
    const [formCategoryId, setFormCategoryId] = useState("")
    const [formDescription, setFormDescription] = useState("")
    const [formAmount, setFormAmount] = useState("")
    const [formCurrency, setFormCurrency] = useState<Currency>("ARS")
    const [formProvider, setFormProvider] = useState("")
    const [formNotes, setFormNotes] = useState("")
    const [formSubcategoryId, setFormSubcategoryId] = useState("")
    const [formAccountId, setFormAccountId] = useState("")
    const [formCounterpartyId, setFormCounterpartyId] = useState("")
    const [formExpenseType, setFormExpenseType] = useState<ExpenseType | "">("")
    const [formPeriodStart, setFormPeriodStart] = useState("")

    // Filtered subcategories based on selected category
    const filteredSubcategories = useMemo(() => {
        return subcategories.filter(s => s.category_id === formCategoryId)
    }, [subcategories, formCategoryId])

    useEffect(() => {
        if (!formAccountId) return
        const selectedAccount = accounts.find(acc => acc.id === formAccountId)
        if (selectedAccount && selectedAccount.currency !== formCurrency) {
            setFormAccountId("")
        }
    }, [accounts, formAccountId, formCurrency])

    // Filter expenses
    const filteredExpenses = expenses.filter((e) => {
        if (searchTerm) {
            const search = searchTerm.toLowerCase()
            if (!e.description.toLowerCase().includes(search) &&
                !e.provider?.toLowerCase().includes(search) &&
                !e.category_name?.toLowerCase().includes(search)) {
                return false
            }
        }
        if (filterCategory && e.category_id !== filterCategory) return false
        if (filterStartDate && e.date < filterStartDate) return false
        if (filterEndDate && e.date > filterEndDate) return false
        return true
    })

    const resetForm = () => {
        setFormDate(getTodayDate())
        setFormCategoryId("")
        setFormDescription("")
        setFormAmount("")
        setFormCurrency("ARS")
        setFormProvider("")
        setFormNotes("")
        setFormSubcategoryId("")
        setFormAccountId("")
        setFormCounterpartyId("")
        setFormExpenseType("")
        setFormPeriodStart("")
        setEditingExpense(null)
    }

    const openCreateModal = () => {
        resetForm()
        setIsModalOpen(true)
    }

    const openEditModal = (expense: ExpenseWithCategory) => {
        setEditingExpense(expense)
        setFormDate(expense.date)
        setFormCategoryId(expense.category_id || "")
        setFormSubcategoryId(expense.subcategory_id || "")
        setFormAccountId(expense.account_id || "")
        setFormCounterpartyId(expense.counterparty_id || "")
        setFormExpenseType(expense.expense_type || "")
        setFormPeriodStart(expense.period_start || "")
        setFormDescription(expense.description)
        setFormAmount(moneyToInput(expense.amount))
        setFormCurrency(expense.currency)
        setFormProvider(expense.provider || "")
        setFormNotes(expense.notes || "")
        setIsModalOpen(true)
    }

    const handleSubmit = async () => {
        if (!formDescription.trim() || !formDate || !formAccountId) return
        const amount = parseMoney(formAmount)
        const selectedAccount = accounts.find(acc => acc.id === formAccountId)
        if (amount === null || amount <= 0 || !selectedAccount || selectedAccount.currency !== formCurrency) return

        setIsSubmitting(true)
        try {
            let counterpartyId = formCounterpartyId
            const providerName = formProvider.trim()

            if (!counterpartyId && providerName) {
                const existingCounterparty = counterparties.find(
                    item => item.name.trim().toLocaleLowerCase('es-AR') === providerName.toLocaleLowerCase('es-AR')
                )
                counterpartyId = existingCounterparty?.id || ''

                if (!counterpartyId) {
                    const createdCounterparty = await onCreateCounterparty({
                        name: providerName,
                        kind: formExpenseType === 'salary' || formExpenseType === 'advance'
                            ? 'team_member'
                            : formExpenseType === 'project_fee'
                                ? 'freelancer'
                                : 'vendor',
                    })
                    if (!createdCounterparty) return
                    counterpartyId = createdCounterparty.id
                }
            }

            const expenseData = {
                date: formDate,
                category_id: formCategoryId || null,
                subcategory_id: formSubcategoryId || null,
                account_id: formAccountId,
                counterparty_id: counterpartyId || null,
                description: formDescription,
                amount,
                currency: formCurrency,
                expense_type: formExpenseType || null,
                period_start: formPeriodStart || (
                    formExpenseType === 'salary' || formExpenseType === 'project_fee' || formExpenseType === 'advance'
                        ? `${formDate.slice(0, 7)}-01`
                        : null
                ),
                classification_source: counterpartyId || formExpenseType ? 'manual' : null,
                classification_confidence: counterpartyId || formExpenseType ? 1 : null,
                provider: formProvider || null,
                notes: formNotes || null,
            }

            const saved = editingExpense
                ? await onUpdateExpense(editingExpense.id, expenseData)
                : Boolean(await onCreateExpense(expenseData))

            // Si no se guardó, la ventana queda abierta con lo cargado.
            if (!saved) return

            setIsModalOpen(false)
            resetForm()
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDelete = async (expense: ExpenseWithCategory) => {
        const accepted = await confirm({
            title: '¿Eliminar este gasto?',
            description: `${expense.description} · ${formatCurrency(expense.amount, expense.currency)}. El saldo de la cuenta se recalcula sin este gasto${expense.receipt_url ? ' y se borra su comprobante' : ''}.`,
            confirmText: 'Eliminar gasto',
            tone: 'danger',
        })
        if (accepted) await onDeleteExpense(expense)
    }

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, expense: ExpenseWithCategory) => {
        const file = e.target.files?.[0]
        // Limpiar el campo permite volver a elegir el mismo archivo si falló.
        e.target.value = ''
        if (!file) return

        setUploadingId(expense.id)
        try {
            await onUploadReceipt(file, expense)
        } finally {
            setUploadingId(null)
        }
    }

    const formatCurrency = formatMoney

    // Export to CSV
    const exportToCSV = () => {
        const headers = ['Fecha', 'Categoría', 'Descripción', 'Monto', 'Moneda', 'Proveedor', 'Notas']
        const rows = filteredExpenses.map(e => [
            e.date,
            e.category_name || 'Sin categoría',
            e.description,
            e.amount,
            e.currency,
            e.provider || '',
            e.notes || ''
        ])

        downloadCsv(`gastos_${getTodayDate()}.csv`, [headers, ...rows])
    }

    const pickReceipt = (expense: ExpenseWithCategory) => {
        uploadTarget.current = expense
        fileInputRef.current?.click()
    }

    const hasFilters = Boolean(searchTerm || filterCategory || filterStartDate || filterEndDate)
    const clearFilters = () => {
        setSearchTerm("")
        setFilterCategory(null)
        setFilterStartDate("")
        setFilterEndDate("")
    }

    if (loading) return <Page><Loading /></Page>

    const today = getTodayDate()
    const cell = "px-3 py-0 lg:py-2"

    return (
        <Page>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <Segmented
                    label="Vista de gastos"
                    items={[{ id: 'records', label: 'Movimientos' }, { id: 'analysis', label: 'Análisis' }]}
                    value={viewMode}
                    onChange={setViewMode}
                />
                <Button variant="primary" onClick={openCreateModal}><Plus className="h-4 w-4" /> Nuevo gasto</Button>
            </div>

            {viewMode === 'analysis' ? (
                <AccountingExpenseAnalytics
                    analytics={analytics}
                    loading={analyticsLoading}
                    error={analyticsError}
                    onFetch={onFetchAnalytics}
                />
            ) : (
                <>
                    <div className="mb-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                        <div className="relative sm:w-56">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sys-dim" aria-hidden />
                            <input
                                type="search"
                                aria-label="Buscar gasto"
                                placeholder="Buscar gasto"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className={cn(INPUT, "pl-8 sm:h-8")}
                            />
                        </div>
                        <select
                            aria-label="Categoría"
                            value={filterCategory || ""}
                            onChange={(e) => setFilterCategory(e.target.value || null)}
                            className={cn(INPUT, "sm:h-8 sm:w-auto")}
                        >
                            <option value="">Todas las categorías</option>
                            {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                        </select>
                        <label className="text-[12px] text-sys-dim sm:flex sm:items-center sm:gap-2 sm:pl-2">
                            Desde
                            <input type="date" value={filterStartDate} onChange={(e) => setFilterStartDate(e.target.value)} className={cn(INPUT, "mt-1 sm:mt-0 sm:h-8 sm:w-auto")} />
                        </label>
                        <label className="text-[12px] text-sys-dim sm:flex sm:items-center sm:gap-2">
                            Hasta
                            <input type="date" value={filterEndDate} onChange={(e) => setFilterEndDate(e.target.value)} className={cn(INPUT, "mt-1 sm:mt-0 sm:h-8 sm:w-auto")} />
                        </label>
                    </div>
                    <div className="mb-2 flex min-h-8 items-center gap-2 text-[12px] text-sys-dim">
                        <span className="tabular-nums">{filteredExpenses.length} {filteredExpenses.length === 1 ? 'gasto' : 'gastos'}</span>
                        {hasFilters && <Button variant="ghost" className="px-2 text-[12px]" onClick={clearFilters}>Limpiar filtros</Button>}
                        <Button variant="ghost" className="ml-auto" onClick={exportToCSV} title="Descarga los gastos que ves en la lista">
                            <Download className="h-4 w-4" /> Exportar CSV
                        </Button>
                    </div>

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept={RECEIPT_TYPES}
                        aria-label="Comprobante del gasto"
                        className="hidden"
                        onChange={(e) => { if (uploadTarget.current) void handleFileUpload(e, uploadTarget.current) }}
                    />

                    <div className={cn(SURFACE, "pb-1")}>
                        {filteredExpenses.length === 0 ? (
                            <EmptyState
                                title={hasFilters ? 'Ningún gasto coincide con los filtros' : 'Todavía no hay gastos'}
                                description={hasFilters ? undefined : 'Cargá el primero con «Nuevo gasto».'}
                                action={hasFilters ? <Button onClick={clearFilters}>Limpiar filtros</Button> : undefined}
                            />
                        ) : (
                            <table className="block w-full text-left text-[13px] text-sys-soft lg:table lg:table-fixed">
                                <thead className="hidden border-b border-sys-line text-[12px] text-sys-dim lg:table-header-group">
                                    <tr>
                                        <th className="w-[104px] px-3 py-2 font-normal">Fecha</th>
                                        <th className="px-3 py-2 font-normal">Descripción</th>
                                        <th className="w-[17%] px-3 py-2 font-normal">Categoría</th>
                                        <th className="w-[18%] px-3 py-2 font-normal">Persona o proveedor</th>
                                        <th className="w-[112px] px-3 py-2 font-normal">Comprobante</th>
                                        <th className="w-[140px] px-3 py-2 text-right font-normal">Monto</th>
                                        <th className="w-12"><span className="sr-only">Acciones</span></th>
                                    </tr>
                                </thead>
                                <tbody className="block divide-y divide-sys-line lg:table-row-group">
                                    {filteredExpenses.map((expense) => {
                                        const isFuture = expense.date > today
                                        const party = expense.counterparty_name || expense.provider
                                        return (
                                            <tr key={expense.id} className="relative grid grid-cols-[minmax(0,1fr)_auto] py-2.5 pr-11 transition-colors hover:bg-sys-hover lg:table-row lg:p-0">
                                                <td className={cn(cell, "order-3 whitespace-nowrap text-[12px] tabular-nums text-sys-dim lg:text-[13px] lg:text-sys-soft")}>
                                                    {new Date(expense.date + 'T12:00:00').toLocaleDateString('es-AR')}
                                                    {isFuture && <span className="ml-2 text-[12px] text-sys-dim lg:ml-0 lg:block">Futuro</span>}
                                                </td>
                                                <td className={cn(cell, "order-1 min-w-0")}>
                                                    <button
                                                        type="button"
                                                        onClick={() => openEditModal(expense)}
                                                        title={expense.description}
                                                        className="block max-w-full truncate text-left font-medium text-sys-strong underline-offset-2 hover:underline"
                                                    >
                                                        {expense.description}
                                                    </button>
                                                </td>
                                                <td className={cn(cell, "order-5 col-span-2 min-w-0 text-[12px] lg:text-[13px]")}>
                                                    <span className="flex items-center gap-2">
                                                        {expense.category_name && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: expense.category_color || undefined }} aria-hidden />}
                                                        <span className={cn("truncate", !expense.category_name && "text-sys-dim")}>{expense.category_name || 'Sin categoría'}</span>
                                                        {party && <span className="truncate text-sys-dim lg:hidden">· {party}</span>}
                                                    </span>
                                                </td>
                                                <td className={cn(cell, "hidden lg:table-cell")}>
                                                    <span className="block truncate" title={party || undefined}>{party || <span className="text-sys-dim">–</span>}</span>
                                                </td>
                                                <td className={cn(cell, "order-4 text-right text-[12px] lg:text-left lg:text-[13px]")}>
                                                    {uploadingId === expense.id ? (
                                                        <span role="status" className="inline-flex items-center gap-1.5 text-sys-dim"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Subiendo</span>
                                                    ) : expense.receipt_url ? (
                                                        <button type="button" onClick={() => onOpenReceipt(expense.receipt_url!)} className="text-sys-soft underline decoration-sys-dim underline-offset-2 hover:text-sys-strong [@media(pointer:coarse)]:min-h-8">
                                                            Ver<span className="lg:hidden"> comprobante</span>
                                                        </button>
                                                    ) : (
                                                        <button type="button" onClick={() => pickReceipt(expense)} className="text-sys-dim hover:text-sys-strong [@media(pointer:coarse)]:min-h-8">
                                                            Subir<span className="lg:hidden"> comprobante</span>
                                                        </button>
                                                    )}
                                                </td>
                                                <td className={cn(cell, "order-2 whitespace-nowrap text-right font-medium tabular-nums text-sys-strong")}>
                                                    {formatCurrency(expense.amount, expense.currency)}
                                                </td>
                                                <td className="absolute right-1 top-1 p-0 lg:static lg:pr-2">
                                                    <BoardPopover
                                                        label={`Acciones de ${expense.description}`}
                                                        align="right"
                                                        trigger={<MoreHorizontal className="h-4 w-4" />}
                                                        triggerClassName="w-8 justify-center px-0 [@media(pointer:coarse)]:w-10"
                                                    >
                                                        {(close) => (<>
                                                            <PanelItem onClick={() => { close(); openEditModal(expense) }}><Pencil className="h-3.5 w-3.5" /> Editar gasto</PanelItem>
                                                            <PanelItem disabled={uploadingId === expense.id} onClick={() => { close(); pickReceipt(expense) }}>
                                                                <Upload className="h-3.5 w-3.5" /> {expense.receipt_url ? 'Cambiar comprobante' : 'Subir comprobante'}
                                                            </PanelItem>
                                                            <PanelDivider />
                                                            <PanelItem danger onClick={() => { close(); void handleDelete(expense) }}><Trash2 className="h-3.5 w-3.5" /> Eliminar gasto</PanelItem>
                                                        </>)}
                                                    </BoardPopover>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </>
            )}

            <Modal
                open={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingExpense ? 'Editar gasto' : 'Nuevo gasto'}
                footer={<>
                    <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                    <Button
                        variant="primary"
                        onClick={handleSubmit}
                        disabled={!formDescription.trim() || !formDate || !formAccountId || (parseMoney(formAmount) ?? 0) <= 0}
                        loading={isSubmitting}
                    >
                        {editingExpense ? 'Guardar cambios' : 'Crear gasto'}
                    </Button>
                </>}
            >
                <div className="space-y-4">
                    <Field label="Descripción">
                        <input data-autofocus type="text" value={formDescription} onChange={(e) => setFormDescription(e.target.value)} placeholder="Ej: Suscripción mensual de Figma" className={INPUT} />
                    </Field>
                    <div className="grid grid-cols-[1fr_96px] gap-3">
                        <Field label="Monto">
                            <MoneyInput currency={formCurrency} value={formAmount} onValueChange={setFormAmount} placeholder="0,00" className={cn(INPUT, "tabular-nums")} />
                        </Field>
                        <Field label="Moneda">
                            <select value={formCurrency} onChange={(e) => setFormCurrency(e.target.value as Currency)} className={INPUT}>
                                <option value="ARS">ARS</option>
                                <option value="USD">USD</option>
                            </select>
                        </Field>
                    </div>
                    <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
                        <Field label="Cuenta de pago">
                            <select value={formAccountId} onChange={(e) => setFormAccountId(e.target.value)} className={INPUT} required>
                                <option value="">Elegí una cuenta</option>
                                {accounts.filter(acc => acc.currency === formCurrency).map(acc => (
                                    <option key={acc.id} value={acc.id}>{acc.name} ({acc.currency})</option>
                                ))}
                            </select>
                        </Field>
                        <Field label="Fecha">
                            <input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} className={INPUT} />
                        </Field>
                        <Field label="Categoría">
                            <select
                                value={formCategoryId}
                                onChange={(e) => {
                                    setFormCategoryId(e.target.value)
                                    setFormSubcategoryId("") // Reset subcategory when category changes
                                }}
                                className={INPUT}
                            >
                                <option value="">Sin categoría</option>
                                {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                            </select>
                        </Field>
                        {filteredSubcategories.length > 0 && (
                            <Field label="Subcategoría">
                                <select value={formSubcategoryId} onChange={(e) => setFormSubcategoryId(e.target.value)} className={INPUT}>
                                    <option value="">Sin subcategoría</option>
                                    {filteredSubcategories.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                                </select>
                            </Field>
                        )}
                    </div>

                    <div className="space-y-4 border-t border-sys-line pt-4">
                        <p className="text-[12px] text-sys-dim">Opcional: sirve para el análisis de gastos.</p>
                        <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
                            <Field label="Persona o proveedor">
                                <select value={formCounterpartyId} onChange={(e) => setFormCounterpartyId(e.target.value)} className={INPUT}>
                                    <option value="">Sin asignar</option>
                                    {counterparties.map(counterparty => <option key={counterparty.id} value={counterparty.id}>{counterparty.name}</option>)}
                                </select>
                            </Field>
                            <Field label="Si no está en la lista">
                                <input type="text" value={formProvider} onChange={(e) => setFormProvider(e.target.value)} placeholder="Nombre del proveedor" className={INPUT} />
                            </Field>
                            <Field label="Concepto">
                                <select value={formExpenseType} onChange={(e) => setFormExpenseType(e.target.value as ExpenseType | "")} className={INPUT}>
                                    <option value="">Sin clasificar</option>
                                    <option value="salary">Sueldo</option>
                                    <option value="project_fee">Trabajo por proyecto</option>
                                    <option value="advance">Adelanto</option>
                                    <option value="bonus">Bono</option>
                                    <option value="reimbursement">Reintegro</option>
                                    <option value="subscription">Suscripción</option>
                                    <option value="tax">Impuesto</option>
                                    <option value="service">Servicio</option>
                                    <option value="purchase">Compra</option>
                                    <option value="other">Otro</option>
                                </select>
                            </Field>
                            <Field label="Mes al que corresponde">
                                <input
                                    type="month"
                                    value={formPeriodStart ? formPeriodStart.slice(0, 7) : ""}
                                    onChange={(e) => setFormPeriodStart(e.target.value ? `${e.target.value}-01` : "")}
                                    className={INPUT}
                                />
                            </Field>
                        </div>
                        <Field label="Notas">
                            <textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} rows={2} className={cn(INPUT, "resize-none")} />
                        </Field>
                    </div>
                </div>
            </Modal>
        </Page>
    )
}
