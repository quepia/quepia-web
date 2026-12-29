"use client"

import { useState, useEffect, useMemo } from "react"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { cn } from "@/lib/sistema/utils"
import { moneyToInput, parseMoney } from "@/lib/sistema/money"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, ROW, Segmented, Stats, Status, SURFACE, type Tone } from "../ui"
import { MoneyInput } from "./money-input"
import type {
    PartnerContribution,
    PartnerContributionInsert,
    PartnerContributionUpdate,
    ContributionRepayment,
    ContributionRepaymentInsert,
    ContributionsTotals,
    Account,
    Currency,
    ContributionStatus,
    RepaymentType
} from "@/types/accounting"

interface AccountingContributionsViewProps {
    contributions: PartnerContribution[]
    loading: boolean
    totals: ContributionsTotals | null
    accounts: Account[]
    onCreateContribution: (contribution: PartnerContributionInsert) => Promise<any>
    onUpdateContribution: (id: string, updates: PartnerContributionUpdate) => Promise<boolean>
    onDeleteContribution: (id: string) => Promise<boolean>
    onFetchRepayments: (contributionId: string) => Promise<ContributionRepayment[] | null>
    onCreateRepayment: (repayment: ContributionRepaymentInsert) => Promise<any>
    onDeleteRepayment: (id: string) => Promise<boolean>
}

const STATUS_CONFIG: Record<ContributionStatus, { label: string; tone: Tone }> = {
    pending: { label: 'Pendiente', tone: 'warn' },
    partial: { label: 'Parcial', tone: 'warn' },
    completed: { label: 'Completado', tone: 'ok' },
}

const REPAYMENT_TYPE_LABELS: Record<RepaymentType, string> = {
    salary_deduction: 'Descuento de sueldo',
    manual_payment: 'Pago manual',
    transfer: 'Transferencia',
    other: 'Otro',
}

const TH = "h-9 px-3 text-left text-[12px] font-normal text-sys-dim"
const TD = "px-3 py-2"

export function AccountingContributionsView({
    contributions,
    loading,
    totals,
    accounts,
    onCreateContribution,
    onUpdateContribution,
    onDeleteContribution,
    onFetchRepayments,
    onCreateRepayment,
    onDeleteRepayment,
}: AccountingContributionsViewProps) {
    const { confirm } = useConfirm()
    // Modal states
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [editingContribution, setEditingContribution] = useState<PartnerContribution | null>(null)
    const [isSubmitting, setIsSubmitting] = useState(false)

    // Repayment modal states
    const [selectedContributionId, setSelectedContributionId] = useState<string | null>(null)
    // null = no se pudieron cargar
    const [repayments, setRepayments] = useState<ContributionRepayment[] | null>([])
    const [repaymentsLoading, setRepaymentsLoading] = useState(false)
    const [showRepaymentForm, setShowRepaymentForm] = useState(false)

    // Filters
    const [filterStatus, setFilterStatus] = useState<ContributionStatus | 'all'>('all')
    const [filterPartner, setFilterPartner] = useState('')

    // Contribution form state
    const [formPartnerName, setFormPartnerName] = useState("")
    const [formAmount, setFormAmount] = useState("")
    const [formCurrency, setFormCurrency] = useState<Currency>("ARS")
    const [formDate, setFormDate] = useState(getLocalDateKey())
    const [formAccountId, setFormAccountId] = useState("")
    const [formNotes, setFormNotes] = useState("")

    // Repayment form state
    const [repaymentAmount, setRepaymentAmount] = useState("")
    const [repaymentDate, setRepaymentDate] = useState(getLocalDateKey())
    const [repaymentType, setRepaymentType] = useState<RepaymentType>("salary_deduction")
    const [repaymentAccountId, setRepaymentAccountId] = useState("")
    const [repaymentNotes, setRepaymentNotes] = useState("")

    // El detalle abierto toma siempre el pendiente vigente de la lista
    const selectedContribution = contributions.find((item) => item.id === selectedContributionId) ?? null

    const filteredContributions = useMemo(() => {
        const partner = filterPartner.trim().toLocaleLowerCase('es')
        return contributions.filter((item) =>
            (filterStatus === 'all' || item.status === filterStatus) &&
            (!partner || item.partner_name.toLocaleLowerCase('es').includes(partner))
        )
    }, [contributions, filterStatus, filterPartner])

    useEffect(() => {
        if (!formAccountId) return
        const selectedAccount = accounts.find(account => account.id === formAccountId)
        if (selectedAccount && selectedAccount.currency !== formCurrency) {
            setFormAccountId("")
        }
    }, [accounts, formAccountId, formCurrency])

    const resetContributionForm = () => {
        setFormPartnerName("")
        setFormAmount("")
        setFormCurrency("ARS")
        setFormDate(getLocalDateKey())
        setFormAccountId("")
        setFormNotes("")
        setEditingContribution(null)
    }

    const resetRepaymentForm = () => {
        setRepaymentAmount("")
        setRepaymentDate(getLocalDateKey())
        setRepaymentType("salary_deduction")
        setRepaymentAccountId("")
        setRepaymentNotes("")
        setShowRepaymentForm(false)
    }

    const openCreateModal = () => {
        resetContributionForm()
        setIsModalOpen(true)
    }

    const openEditModal = (contribution: PartnerContribution) => {
        setEditingContribution(contribution)
        setFormPartnerName(contribution.partner_name)
        setFormAmount(moneyToInput(contribution.amount))
        setFormCurrency(contribution.currency)
        setFormDate(contribution.date)
        setFormAccountId(contribution.account_id || "")
        setFormNotes(contribution.notes || "")
        setIsModalOpen(true)
    }

    const loadRepayments = async (contributionId: string) => {
        setRepaymentsLoading(true)
        setRepayments(await onFetchRepayments(contributionId))
        setRepaymentsLoading(false)
    }

    const openRepaymentModal = (contribution: PartnerContribution) => {
        setSelectedContributionId(contribution.id)
        void loadRepayments(contribution.id)
    }

    const handleSubmitContribution = async () => {
        const amount = parseMoney(formAmount)
        if (!formPartnerName.trim() || !formDate || amount === null || amount <= 0) return

        setIsSubmitting(true)
        try {
            const contributionData: PartnerContributionInsert = {
                partner_name: formPartnerName.trim(),
                amount,
                currency: formCurrency,
                date: formDate,
                account_id: formAccountId || null,
                notes: formNotes.trim() || null,
            }

            const saved = editingContribution
                ? await onUpdateContribution(editingContribution.id, contributionData)
                : Boolean(await onCreateContribution(contributionData))
            if (!saved) return

            setIsModalOpen(false)
            resetContributionForm()
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDeleteContribution = async (contribution: PartnerContribution) => {
        const repaid = contribution.repayment_count > 0
            ? ` También se borran sus ${contribution.repayment_count} devoluciones.`
            : ''
        const accepted = await confirm({
            title: '¿Eliminar este aporte?',
            description: `${contribution.partner_name} · ${formatMoney(contribution.amount, contribution.currency)}.${repaid} Los saldos se recalculan.`,
            confirmText: 'Eliminar aporte',
            tone: 'danger',
        })
        return accepted && await onDeleteContribution(contribution.id)
    }

    const handleSubmitRepayment = async () => {
        if (!selectedContribution || !repaymentDate) return
        const amount = parseMoney(repaymentAmount)
        if (amount === null || amount <= 0 || amount > selectedContribution.amount_pending) return

        setIsSubmitting(true)
        try {
            const saved = await onCreateRepayment({
                contribution_id: selectedContribution.id,
                amount,
                date: repaymentDate,
                repayment_type: repaymentType,
                account_id: repaymentAccountId || null,
                notes: repaymentNotes.trim() || null,
            })

            if (!saved) return

            resetRepaymentForm()
            await loadRepayments(selectedContribution.id)
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDeleteRepayment = async (repayment: ContributionRepayment) => {
        if (!selectedContribution) return
        const accepted = await confirm({
            title: '¿Eliminar esta devolución?',
            description: `${formatMoney(repayment.amount, selectedContribution.currency)} del ${formatDate(repayment.date)}. El pendiente y los saldos se recalculan.`,
            confirmText: 'Eliminar devolución',
            tone: 'danger',
        })
        if (accepted && await onDeleteRepayment(repayment.id)) await loadRepayments(selectedContribution.id)
    }

    const formatMoney = (amount: number | null | undefined, currency: Currency) => {
        const safeAmount = amount ?? 0
        if (currency === 'USD') {
            return `US$ ${safeAmount.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`
        }
        return `$ ${safeAmount.toLocaleString('es-AR', { minimumFractionDigits: 0 })}`
    }

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr + 'T00:00:00')
        return date.toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: 'numeric' })
    }

    // Get unique partner names for suggestions
    const uniquePartners = [...new Set(contributions.map(c => c.partner_name))]

    if (loading) return <Loading label="Cargando aportes" />

    const closeRepayments = () => {
        setSelectedContributionId(null)
        resetRepaymentForm()
    }

    const progressOf = (contribution: PartnerContribution) => contribution.amount > 0
        ? (contribution.amount_repaid / contribution.amount) * 100
        : 0

    return (
        <Page>
            <Stats
                items={[
                    {
                        label: 'Falta devolver en pesos',
                        value: totals ? formatMoney(totals.total_pending_ars, 'ARS') : '–',
                        hint: totals && `${totals.pending_contributions} ${totals.pending_contributions === 1 ? 'aporte abierto' : 'aportes abiertos'}`,
                    },
                    { label: 'Falta devolver en dólares', value: totals ? formatMoney(totals.total_pending_usd, 'USD') : '–' },
                    { label: 'Ya devuelto en pesos', value: totals ? formatMoney(totals.total_repaid_ars, 'ARS') : '–' },
                    {
                        label: 'Aportes',
                        value: totals?.total_contributions ?? '–',
                        hint: totals && `de ${totals.unique_partners} ${totals.unique_partners === 1 ? 'socio' : 'socios'}`,
                    },
                ]}
            />

            <div className="mb-3 mt-6 flex flex-wrap items-center gap-2">
                <input
                    type="text"
                    aria-label="Buscar socio"
                    value={filterPartner}
                    onChange={(e) => setFilterPartner(e.target.value)}
                    placeholder="Buscar socio"
                    className={cn(INPUT, "w-auto min-w-0 flex-1 sm:w-56 sm:flex-none")}
                />
                <select
                    aria-label="Estado"
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value as ContributionStatus | 'all')}
                    className={cn(INPUT, "w-auto min-w-0 flex-1 px-2 sm:flex-none")}
                >
                    <option value="all">Todos los estados</option>
                    <option value="pending">Pendiente</option>
                    <option value="partial">Parcial</option>
                    <option value="completed">Completado</option>
                </select>
                <Button variant="primary" onClick={openCreateModal} className="ml-auto">
                    <Plus className="h-4 w-4" aria-hidden /> Nuevo aporte
                </Button>
            </div>

            <div className={cn(SURFACE, "overflow-x-auto")}>
                {filteredContributions.length === 0 ? (
                    contributions.length === 0
                        ? <EmptyState title="Todavía no hay aportes" description="Registrá la plata que pone cada socio para llevar la cuenta de lo que hay que devolverle." />
                        : <EmptyState
                            title="Ningún aporte coincide con el filtro"
                            action={<Button onClick={() => { setFilterPartner(''); setFilterStatus('all') }}>Limpiar filtros</Button>}
                        />
                ) : (
                    <table className="w-full text-[13px]">
                        <thead>
                            <tr className="border-b border-sys-line">
                                <th className={TH}>Socio</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Fecha</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Cuenta</th>
                                <th className={cn(TH, "hidden lg:table-cell")}>Estado</th>
                                <th className={cn(TH, "hidden text-right lg:table-cell")}>Aportó</th>
                                <th className={cn(TH, "hidden text-right lg:table-cell")}>Devuelto</th>
                                <th className={cn(TH, "text-right")}>Falta devolver</th>
                                <th className={cn(TH, "hidden lg:table-cell")}><span className="sr-only">Acciones</span></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-sys-line/60">
                            {filteredContributions.map((contribution) => {
                                const statusConfig = STATUS_CONFIG[contribution.status]
                                return (
                                    <tr key={contribution.id} className="h-11 align-top transition-colors hover:bg-sys-hover lg:align-middle">
                                        <td className={TD}>
                                            <button
                                                type="button"
                                                title="Ver devoluciones"
                                                onClick={() => openRepaymentModal(contribution)}
                                                className="text-left font-medium text-sys-strong underline-offset-2 hover:underline [@media(pointer:coarse)]:py-1"
                                            >
                                                {contribution.partner_name}
                                            </button>
                                            <p className="text-[12px] tabular-nums text-sys-dim lg:hidden">
                                                {formatDate(contribution.date)}{contribution.account_name && ` · ${contribution.account_name}`}
                                                <span className="block">Aportó {formatMoney(contribution.amount, contribution.currency)}</span>
                                            </p>
                                        </td>
                                        <td className={cn(TD, "hidden whitespace-nowrap tabular-nums text-sys-dim lg:table-cell")}>{formatDate(contribution.date)}</td>
                                        <td className={cn(TD, "hidden lg:table-cell")}>
                                            {contribution.account_name ? (
                                                <span className="flex items-center gap-2">
                                                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: contribution.account_color || '#6b7280' }} aria-hidden />
                                                    {contribution.account_name}
                                                </span>
                                            ) : <span className="text-sys-dim">Sin asignar</span>}
                                        </td>
                                        <td className={cn(TD, "hidden lg:table-cell")}><Status tone={statusConfig.tone}>{statusConfig.label}</Status></td>
                                        <td className={cn(TD, "hidden whitespace-nowrap text-right tabular-nums lg:table-cell")}>{formatMoney(contribution.amount, contribution.currency)}</td>
                                        <td className={cn(TD, "hidden whitespace-nowrap text-right tabular-nums lg:table-cell")}>
                                            {formatMoney(contribution.amount_repaid, contribution.currency)}
                                            <span className="ml-1.5 inline-block w-9 text-[12px] text-sys-dim">{progressOf(contribution).toFixed(0)}%</span>
                                        </td>
                                        <td className={cn(TD, "whitespace-nowrap text-right")}>
                                            <span className={cn("font-medium tabular-nums", contribution.amount_pending > 0 ? "text-sys-strong" : "text-sys-dim")}>
                                                {formatMoney(contribution.amount_pending, contribution.currency)}
                                            </span>
                                            <span className="mt-0.5 block text-[12px] tabular-nums text-sys-dim lg:hidden">{progressOf(contribution).toFixed(0)}% devuelto</span>
                                        </td>
                                        <td className={cn(TD, "hidden py-1 lg:table-cell")}>
                                            <div className="flex items-center justify-end">
                                                <Button variant="ghost" className="px-2" onClick={() => openRepaymentModal(contribution)}>
                                                    Devoluciones
                                                    {contribution.repayment_count > 0 && <span className="tabular-nums text-sys-dim">{contribution.repayment_count}</span>}
                                                </Button>
                                                <IconButton label="Editar aporte" onClick={() => openEditModal(contribution)}><Pencil className="h-4 w-4" /></IconButton>
                                                <IconButton label="Eliminar aporte" onClick={() => handleDeleteContribution(contribution)} className="hover:text-sys-danger"><Trash2 className="h-4 w-4" /></IconButton>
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
                    title={editingContribution ? 'Editar aporte' : 'Nuevo aporte'}
                    onClose={() => setIsModalOpen(false)}
                    footer={<>
                        <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                        <Button
                            variant="primary"
                            onClick={handleSubmitContribution}
                            loading={isSubmitting}
                            disabled={!formPartnerName.trim() || !formDate || (parseMoney(formAmount) ?? 0) <= 0}
                        >
                            {editingContribution ? "Guardar cambios" : "Registrar aporte"}
                        </Button>
                    </>}
                >
                    <div className="space-y-4">
                        <Field label="Socio">
                            <input
                                data-autofocus
                                type="text"
                                value={formPartnerName}
                                onChange={(e) => setFormPartnerName(e.target.value)}
                                placeholder="Nombre del socio"
                                list="partner-suggestions"
                                className={INPUT}
                            />
                            <datalist id="partner-suggestions">
                                {uniquePartners.map(name => (
                                    <option key={name} value={name} />
                                ))}
                            </datalist>
                        </Field>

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
                            <Field label="Fecha" className="min-w-0">
                                <input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} className={INPUT} />
                            </Field>
                            <Field label="Cuenta destino" className="min-w-0">
                                <select value={formAccountId} onChange={(e) => setFormAccountId(e.target.value)} className={INPUT}>
                                    <option value="">Sin asignar</option>
                                    {accounts.filter(a => a.currency === formCurrency).map(account => (
                                        <option key={account.id} value={account.id}>{account.name}</option>
                                    ))}
                                </select>
                            </Field>
                        </div>

                        <Field label="Notas (opcional)">
                            <textarea value={formNotes} onChange={(e) => setFormNotes(e.target.value)} rows={2} className={cn(INPUT, "resize-none")} />
                        </Field>
                    </div>
                </Modal>
            )}

            {selectedContribution && !isModalOpen && (
                <Modal
                    title={`Devoluciones a ${selectedContribution.partner_name}`}
                    onClose={closeRepayments}
                    footer={showRepaymentForm ? undefined : <>
                        <Button
                            variant="danger"
                            onClick={async () => { if (await handleDeleteContribution(selectedContribution)) closeRepayments() }}
                        >
                            Eliminar aporte
                        </Button>
                        <Button className="mr-auto" onClick={() => { closeRepayments(); openEditModal(selectedContribution) }}>Editar aporte</Button>
                        {selectedContribution.status !== 'completed' && (
                            <Button variant="primary" onClick={() => setShowRepaymentForm(true)}>
                                <Plus className="h-4 w-4" aria-hidden /> Agregar devolución
                            </Button>
                        )}
                    </>}
                >
                    <div className="flex items-end justify-between gap-4">
                        <div>
                            <p className="text-[12px] text-sys-dim">Falta devolver</p>
                            <p className="mt-0.5 text-lg font-semibold tabular-nums text-sys-strong">
                                {formatMoney(selectedContribution.amount_pending, selectedContribution.currency)}
                            </p>
                        </div>
                        <p className="text-right text-[12px] tabular-nums text-sys-dim">
                            Devuelto {formatMoney(selectedContribution.amount_repaid, selectedContribution.currency)} de {formatMoney(selectedContribution.amount, selectedContribution.currency)}
                        </p>
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded-full bg-sys-line">
                        <div className="h-full rounded-full bg-sys-ok" style={{ width: `${Math.min(progressOf(selectedContribution), 100)}%` }} />
                    </div>
                    {selectedContribution.notes && <p className="mt-3 text-[13px] text-sys-soft">{selectedContribution.notes}</p>}

                    {showRepaymentForm && (
                        <div className="mt-5 border-t border-sys-line pt-4">
                            <h3 className="mb-3 text-[13px] font-semibold text-sys-strong">Nueva devolución</h3>
                            <div className="grid grid-cols-2 gap-3">
                                <Field label="Monto" className="min-w-0">
                                    <MoneyInput
                                        autoFocus
                                        currency={selectedContribution.currency}
                                        value={repaymentAmount}
                                        onValueChange={setRepaymentAmount}
                                        placeholder={`Máximo ${moneyToInput(selectedContribution.amount_pending)}`}
                                    />
                                    {(parseMoney(repaymentAmount) ?? 0) > selectedContribution.amount_pending && (
                                        <span className="mt-1 block text-[12px] text-sys-danger">Supera lo que falta devolver.</span>
                                    )}
                                </Field>
                                <Field label="Fecha" className="min-w-0">
                                    <input type="date" value={repaymentDate} onChange={(e) => setRepaymentDate(e.target.value)} className={INPUT} />
                                </Field>
                                <Field label="Tipo" className="min-w-0">
                                    <select value={repaymentType} onChange={(e) => setRepaymentType(e.target.value as RepaymentType)} className={INPUT}>
                                        {Object.entries(REPAYMENT_TYPE_LABELS).map(([key, label]) => (
                                            <option key={key} value={key}>{label}</option>
                                        ))}
                                    </select>
                                </Field>
                                <Field label="Cuenta origen" className="min-w-0">
                                    <select value={repaymentAccountId} onChange={(e) => setRepaymentAccountId(e.target.value)} className={INPUT}>
                                        <option value="">Sin asignar</option>
                                        {accounts.filter(a => a.currency === selectedContribution.currency).map(account => (
                                            <option key={account.id} value={account.id}>{account.name}</option>
                                        ))}
                                    </select>
                                </Field>
                                <Field label="Notas (opcional)" className="col-span-2">
                                    <input type="text" value={repaymentNotes} onChange={(e) => setRepaymentNotes(e.target.value)} className={INPUT} />
                                </Field>
                            </div>
                            <div className="mt-4 flex justify-end gap-2">
                                <Button variant="ghost" onClick={resetRepaymentForm}>Cancelar</Button>
                                <Button
                                    variant="primary"
                                    onClick={handleSubmitRepayment}
                                    loading={isSubmitting}
                                    disabled={!repaymentDate || (parseMoney(repaymentAmount) ?? 0) <= 0 || (parseMoney(repaymentAmount) ?? 0) > selectedContribution.amount_pending}
                                >
                                    Registrar
                                </Button>
                            </div>
                        </div>
                    )}

                    <div className="mt-5 border-t border-sys-line">
                        {repaymentsLoading ? (
                            <Loading label="Cargando devoluciones" />
                        ) : !repayments ? (
                            <EmptyState
                                title="No se pudieron cargar las devoluciones"
                                action={<Button onClick={() => void loadRepayments(selectedContribution.id)}>Reintentar</Button>}
                            />
                        ) : repayments.length === 0 ? (
                            <EmptyState title="Todavía no se devolvió nada" />
                        ) : (
                            <ul className="divide-y divide-sys-line/60">
                                {repayments.map((repayment) => (
                                    <li key={repayment.id} className={cn(ROW, "px-0 hover:bg-transparent")}>
                                        <div className="min-w-0 flex-1">
                                            <p>{REPAYMENT_TYPE_LABELS[repayment.repayment_type]}</p>
                                            <p className="text-[12px] text-sys-dim">
                                                {formatDate(repayment.date)}{repayment.account_name && ` · ${repayment.account_name}`}
                                            </p>
                                        </div>
                                        <span className="shrink-0 font-medium tabular-nums text-sys-strong">
                                            {formatMoney(repayment.amount, selectedContribution.currency)}
                                        </span>
                                        <IconButton label="Eliminar devolución" onClick={() => handleDeleteRepayment(repayment)} className="hover:text-sys-danger">
                                            <Trash2 className="h-4 w-4" />
                                        </IconButton>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Modal>
            )}
        </Page>
    )
}
