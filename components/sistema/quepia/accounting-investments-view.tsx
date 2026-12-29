"use client"

import { useState, useMemo } from "react"
import { Check, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { cn } from "@/lib/sistema/utils"
import { moneyToInput, parseMoney } from "@/lib/sistema/money"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, Segmented, Stats, Status, SURFACE, type Tone } from "../ui"
import { MoneyInput } from "./money-input"
import type { FutureInvestment, FutureInvestmentInsert, FutureInvestmentUpdate, InvestmentPriority, InvestmentCategory, Currency } from "@/types/accounting"

interface AccountingInvestmentsViewProps {
    investments: FutureInvestment[]
    loading: boolean
    onCreateInvestment: (investment: FutureInvestmentInsert) => Promise<any>
    onUpdateInvestment: (id: string, updates: FutureInvestmentUpdate) => Promise<boolean>
    onDeleteInvestment: (id: string) => Promise<boolean>
    onMarkAsPurchased: (id: string) => Promise<boolean>
    onFetchInvestments: (includePurchased: boolean) => void
}

const PRIORITY_CONFIG: Record<InvestmentPriority, { label: string; tone: Tone }> = {
    high: { label: 'Alta', tone: 'warn' },
    medium: { label: 'Media', tone: 'dim' },
    low: { label: 'Baja', tone: 'dim' },
}

const CATEGORY_CONFIG: Record<InvestmentCategory, { label: string; color: string }> = {
    equipment: { label: 'Equipamiento', color: '#3b82f6' },
    subscription: { label: 'Suscripción', color: '#8b5cf6' },
    accessory: { label: 'Accesorio', color: '#f59e0b' },
    software: { label: 'Software', color: '#10b981' },
    other: { label: 'Otro', color: '#6b7280' },
}

const TH = "h-9 px-3 text-left text-[12px] font-normal text-sys-dim"
const TD = "px-3 py-2"

export function AccountingInvestmentsView({
    investments,
    loading,
    onCreateInvestment,
    onUpdateInvestment,
    onDeleteInvestment,
    onMarkAsPurchased,
    onFetchInvestments,
}: AccountingInvestmentsViewProps) {
    const { confirm } = useConfirm()
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [editingInvestment, setEditingInvestment] = useState<FutureInvestment | null>(null)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [showPurchased, setShowPurchased] = useState(false)
    const [filterCategory, setFilterCategory] = useState<InvestmentCategory | 'all'>('all')
    const [filterPriority, setFilterPriority] = useState<InvestmentPriority | 'all'>('all')

    // Form state
    const [formName, setFormName] = useState("")
    const [formUrl, setFormUrl] = useState("")
    const [formPrice, setFormPrice] = useState("")
    const [formCurrency, setFormCurrency] = useState<Currency>("ARS")
    const [formPriority, setFormPriority] = useState<InvestmentPriority>("medium")
    const [formCategory, setFormCategory] = useState<InvestmentCategory>("equipment")
    const [formNotes, setFormNotes] = useState("")

    const resetForm = () => {
        setFormName("")
        setFormUrl("")
        setFormPrice("")
        setFormCurrency("ARS")
        setFormPriority("medium")
        setFormCategory("equipment")
        setFormNotes("")
        setEditingInvestment(null)
    }

    const openCreateModal = () => {
        resetForm()
        setIsModalOpen(true)
    }

    const openEditModal = (investment: FutureInvestment) => {
        setEditingInvestment(investment)
        setFormName(investment.name)
        setFormUrl(investment.url || "")
        setFormPrice(moneyToInput(investment.estimated_price))
        setFormCurrency(investment.currency)
        setFormPriority(investment.priority)
        setFormCategory(investment.category)
        setFormNotes(investment.notes || "")
        setIsModalOpen(true)
    }

    const handleSubmit = async () => {
        const price = formPrice.trim() ? parseMoney(formPrice) : null
        if (!formName.trim() || (formPrice.trim() && price === null)) return

        setIsSubmitting(true)
        try {
            const investmentData: FutureInvestmentInsert = {
                name: formName.trim(),
                url: formUrl.trim() || null,
                estimated_price: price,
                currency: formCurrency,
                priority: formPriority,
                category: formCategory,
                notes: formNotes.trim() || null,
            }

            const saved = editingInvestment
                ? await onUpdateInvestment(editingInvestment.id, investmentData)
                : Boolean(await onCreateInvestment(investmentData))
            if (!saved) return

            setIsModalOpen(false)
            resetForm()
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDelete = async (investment: FutureInvestment) => {
        const accepted = await confirm({
            title: `¿Eliminar «${investment.name}»?`,
            description: 'Se quita de la lista de inversiones. No cambia ningún saldo.',
            confirmText: 'Eliminar',
            tone: 'danger',
        })
        return accepted && await onDeleteInvestment(investment.id)
    }

    const handleMarkAsPurchased = async (investment: FutureInvestment) => {
        const accepted = await confirm({
            title: `¿Marcar «${investment.name}» como comprada?`,
            description: 'Pasa a la lista de compradas. El gasto se registra aparte, en Gastos.',
            confirmText: 'Marcar como comprada',
        })
        return accepted && await onMarkAsPurchased(investment.id)
    }

    const handleToggleShowPurchased = () => {
        const newValue = !showPurchased
        setShowPurchased(newValue)
        onFetchInvestments(newValue)
    }

    // Filtered investments
    const filteredInvestments = useMemo(() => {
        return investments.filter(inv => {
            if (filterCategory !== 'all' && inv.category !== filterCategory) return false
            if (filterPriority !== 'all' && inv.priority !== filterPriority) return false
            return true
        })
    }, [investments, filterCategory, filterPriority])

    // Summary
    const summary = useMemo(() => {
        const pending = investments.filter(i => !i.is_purchased)
        return {
            totalARS: pending.filter(i => i.currency === 'ARS').reduce((sum, i) => sum + (i.estimated_price || 0), 0),
            totalUSD: pending.filter(i => i.currency === 'USD').reduce((sum, i) => sum + (i.estimated_price || 0), 0),
            countPending: pending.length,
            countByPriority: {
                high: pending.filter(i => i.priority === 'high').length,
                medium: pending.filter(i => i.priority === 'medium').length,
                low: pending.filter(i => i.priority === 'low').length,
            }
        }
    }, [investments])

    const formatMoney = (amount: number, currency: Currency) => {
        if (currency === 'USD') {
            return `US$ ${amount.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`
        }
        return `$ ${amount.toLocaleString('es-AR', { minimumFractionDigits: 0 })}`
    }

    if (loading) return <Loading label="Cargando inversiones" />

    const priorities = [
        summary.countByPriority.high > 0 && `${summary.countByPriority.high} alta`,
        summary.countByPriority.medium > 0 && `${summary.countByPriority.medium} media`,
        summary.countByPriority.low > 0 && `${summary.countByPriority.low} baja`,
    ].filter(Boolean).join(' · ')

    return (
        <Page>
            <Stats
                items={[
                    { label: 'Por comprar en pesos', value: formatMoney(summary.totalARS, 'ARS') },
                    { label: 'Por comprar en dólares', value: formatMoney(summary.totalUSD, 'USD') },
                    { label: 'Pendientes', value: summary.countPending, hint: priorities && `Prioridad: ${priorities}` },
                ]}
            />

            <div className="mb-3 mt-6 flex flex-wrap items-center gap-2">
                <select
                    aria-label="Categoría"
                    value={filterCategory}
                    onChange={(e) => setFilterCategory(e.target.value as InvestmentCategory | 'all')}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="all">Todas las categorías</option>
                    {Object.entries(CATEGORY_CONFIG).map(([key, config]) => (
                        <option key={key} value={key}>{config.label}</option>
                    ))}
                </select>
                <select
                    aria-label="Prioridad"
                    value={filterPriority}
                    onChange={(e) => setFilterPriority(e.target.value as InvestmentPriority | 'all')}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="all">Todas las prioridades</option>
                    {Object.entries(PRIORITY_CONFIG).map(([key, config]) => (
                        <option key={key} value={key}>{config.label}</option>
                    ))}
                </select>
                <label className="flex h-8 cursor-pointer items-center gap-2 px-1 text-[13px] text-sys-soft [@media(pointer:coarse)]:h-10">
                    <input
                        type="checkbox"
                        checked={showPurchased}
                        onChange={handleToggleShowPurchased}
                        className="h-4 w-4 accent-[rgb(var(--sys-accent))]"
                    />
                    Mostrar compradas
                </label>
                <Button variant="primary" onClick={openCreateModal} className="ml-auto">
                    <Plus className="h-4 w-4" aria-hidden /> Nueva inversión
                </Button>
            </div>

            <div className={cn(SURFACE, "overflow-x-auto")}>
                {filteredInvestments.length === 0 ? (
                    investments.length === 0
                        ? <EmptyState title="No hay inversiones pendientes" description="Anotá los equipos o servicios que quieren comprar, con su precio y prioridad." />
                        : <EmptyState
                            title="Ninguna inversión coincide con los filtros"
                            action={<Button onClick={() => { setFilterCategory('all'); setFilterPriority('all') }}>Limpiar filtros</Button>}
                        />
                ) : (
                    <table className="w-full text-[13px]">
                        <thead>
                            <tr className="border-b border-sys-line">
                                <th className={TH}>Inversión</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Categoría</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Prioridad</th>
                                <th className={cn(TH, "text-right")}>Precio estimado</th>
                                <th className={cn(TH, "hidden lg:table-cell")}><span className="sr-only">Acciones</span></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-sys-line/60">
                            {filteredInvestments.map((investment) => {
                                const category = CATEGORY_CONFIG[investment.category]
                                const priority = PRIORITY_CONFIG[investment.priority]
                                const status = investment.is_purchased
                                    ? <Status tone="ok">Comprada</Status>
                                    : <Status tone={priority.tone}>{priority.label}</Status>
                                return (
                                    <tr key={investment.id} className="h-11 align-top transition-colors hover:bg-sys-hover">
                                        <td className={TD}>
                                            <button
                                                type="button"
                                                title="Editar inversión"
                                                onClick={() => openEditModal(investment)}
                                                className={cn("text-left font-medium underline-offset-2 hover:underline [@media(pointer:coarse)]:py-1", investment.is_purchased ? "text-sys-dim" : "text-sys-strong")}
                                            >
                                                {investment.name}
                                            </button>
                                            {investment.notes && <p className="line-clamp-2 max-w-[65ch] text-[12px] text-sys-dim">{investment.notes}</p>}
                                            <p className="flex items-center gap-2 text-[12px] text-sys-dim lg:hidden">
                                                {category.label}
                                                {!investment.is_purchased && <span>· Prioridad {priority.label.toLowerCase()}</span>}
                                            </p>
                                            {investment.url && (
                                                <a
                                                    href={investment.url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    className="inline-flex items-center gap-1 text-[12px] text-sys-soft underline-offset-2 hover:text-sys-strong hover:underline [@media(pointer:coarse)]:min-h-10"
                                                >
                                                    Ver enlace <ExternalLink className="h-3 w-3" aria-hidden />
                                                </a>
                                            )}
                                        </td>
                                        <td className={cn(TD, "hidden lg:table-cell")}>
                                            <span className="flex items-center gap-2 whitespace-nowrap">
                                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: category.color }} aria-hidden />
                                                {category.label}
                                            </span>
                                        </td>
                                        <td className={cn(TD, "hidden lg:table-cell")}>{status}</td>
                                        <td className={cn(TD, "whitespace-nowrap text-right")}>
                                            {investment.estimated_price ? (
                                                <span className={cn("font-medium tabular-nums", investment.is_purchased ? "text-sys-dim" : "text-sys-strong")}>
                                                    {formatMoney(investment.estimated_price, investment.currency)}
                                                </span>
                                            ) : <span className="text-sys-dim">Sin precio</span>}
                                            {investment.is_purchased && <Status tone="ok" className="mt-0.5 block lg:hidden">Comprada</Status>}
                                        </td>
                                        <td className={cn(TD, "hidden py-0.5 lg:table-cell")}>
                                            <div className="flex items-center justify-end">
                                                {!investment.is_purchased && (
                                                    <IconButton label="Marcar como comprada" onClick={() => handleMarkAsPurchased(investment)}><Check className="h-4 w-4" /></IconButton>
                                                )}
                                                <IconButton label="Editar inversión" onClick={() => openEditModal(investment)}><Pencil className="h-4 w-4" /></IconButton>
                                                <IconButton label="Eliminar inversión" onClick={() => handleDelete(investment)} className="hover:text-sys-danger"><Trash2 className="h-4 w-4" /></IconButton>
                                            </div>
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {isModalOpen && (
                <Modal
                    title={editingInvestment ? 'Editar inversión' : 'Nueva inversión'}
                    onClose={() => setIsModalOpen(false)}
                    footer={<>
                        {editingInvestment && (
                            <Button
                                variant="danger"
                                className="mr-auto"
                                onClick={async () => { if (await handleDelete(editingInvestment)) setIsModalOpen(false) }}
                            >
                                Eliminar
                            </Button>
                        )}
                        {editingInvestment && !editingInvestment.is_purchased && (
                            <Button
                                className="lg:hidden"
                                onClick={async () => { if (await handleMarkAsPurchased(editingInvestment)) setIsModalOpen(false) }}
                            >
                                Marcar como comprada
                            </Button>
                        )}
                        <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                        <Button
                            variant="primary"
                            onClick={handleSubmit}
                            loading={isSubmitting}
                            disabled={!formName.trim() || (formPrice.trim() !== '' && parseMoney(formPrice) === null)}
                        >
                            {editingInvestment ? "Guardar cambios" : "Agregar inversión"}
                        </Button>
                    </>}
                >
                    <div className="space-y-4">
                        <Field label="Nombre">
                            <input data-autofocus type="text" value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Ej: DJI Mini 4 Pro" className={INPUT} />
                        </Field>
                        <div className="flex items-start gap-3">
                            <Field label="Precio estimado" className="min-w-0 flex-1">
                                <MoneyInput currency={formCurrency} value={formPrice} onValueChange={setFormPrice} placeholder="0,00" />
                            </Field>
                            <div>
                                <span className="mb-1.5 block text-[12px] text-sys-dim">Moneda</span>
                                <Segmented label="Moneda" items={[{ id: 'ARS', label: 'ARS' }, { id: 'USD', label: 'USD' }]} value={formCurrency} onChange={setFormCurrency} />
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Categoría">
                                <select value={formCategory} onChange={(e) => setFormCategory(e.target.value as InvestmentCategory)} className={INPUT}>
                                    {Object.entries(CATEGORY_CONFIG).map(([key, config]) => (
                                        <option key={key} value={key}>{config.label}</option>
                                    ))}
                                </select>
                            </Field>
                            <Field label="Prioridad">
                                <select value={formPriority} onChange={(e) => setFormPriority(e.target.value as InvestmentPriority)} className={INPUT}>
                                    {Object.entries(PRIORITY_CONFIG).map(([key, config]) => (
                                        <option key={key} value={key}>{config.label}</option>
                                    ))}
                                </select>
                            </Field>
                        </div>
                        <Field label="Enlace de compra">
                            <input type="url" value={formUrl} onChange={(e) => setFormUrl(e.target.value)} placeholder="https://..." className={INPUT} />
                        </Field>
                        <Field label="Notas">
                            <textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} placeholder="Especificaciones, para qué hace falta..." rows={3} className={cn(INPUT, "resize-none")} />
                        </Field>
                    </div>
                </Modal>
            )}
        </Page>
    )
}
