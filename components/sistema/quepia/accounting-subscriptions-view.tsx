"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, Check, ChevronDown, ChevronRight, Loader2, Pencil, Plus, Repeat, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { moneyToInput, parseMoney } from "@/lib/sistema/money"
import { MoneyInput } from "./money-input"
import { useAccountingSubscriptions } from "@/lib/sistema/hooks/useAccountingSubscriptions"
import type {
    Account,
    BillingCycle,
    Currency,
    ExpenseCategory,
    SubscriptionFundingPlan,
    SubscriptionOverviewItem,
    SubscriptionPaidBy,
    SubscriptionStatus,
} from "@/types/accounting"

interface AccountingSubscriptionsViewProps {
    accounts: Account[]
    categories: ExpenseCategory[]
    /** Refresca saldos y gastos después de confirmar un débito. */
    onAfterCharge: () => void
}

const inputClass =
    "w-full px-3 py-2 bg-white/[0.03] border border-white/10 rounded-lg text-sm text-white placeholder:text-white/30 outline-none focus:border-white/30 transition-colors"
const labelClass = "block text-xs font-medium text-white/50 mb-1.5"

function money(value: string | number, currency: Currency): string {
    const amount = typeof value === "number" ? value : Number(value)
    const formatted = new Intl.NumberFormat("es-AR", {
        minimumFractionDigits: currency === "ARS" ? 0 : 2,
        maximumFractionDigits: 2,
    }).format(amount)
    return `${currency === "USD" ? "USD" : "$"} ${formatted}`
}

function shortDate(iso: string | undefined | null): string {
    if (!iso) return "—"
    const [year, month, day] = iso.split("-")
    return `${day}/${month}${year ? `/${year.slice(2)}` : ""}`
}

function relativeDays(days: number | undefined): string {
    if (days === undefined) return ""
    if (days < 0) return `vencido hace ${Math.abs(days)} ${Math.abs(days) === 1 ? "día" : "días"}`
    if (days === 0) return "hoy"
    if (days === 1) return "mañana"
    return `en ${days} días`
}

export function AccountingSubscriptionsView({ accounts, categories, onAfterCharge }: AccountingSubscriptionsViewProps) {
    const subscriptions = useAccountingSubscriptions()
    const { overview, loading, error } = subscriptions
    const [editing, setEditing] = useState<SubscriptionOverviewItem | "new" | null>(null)
    const [charging, setCharging] = useState<SubscriptionOverviewItem | null>(null)
    const [showInactive, setShowInactive] = useState(false)

    const items = useMemo(() => overview?.items ?? [], [overview])
    const active = items.filter((item) => item.status === "active")
    const inactive = items.filter((item) => item.status !== "active")
    const overdue = active.filter((item) => item.overdue && item.paid_by === "quepia")
    const changed = active.filter((item) => item.amount_changed && item.last_charge)

    const quepiaTotals = (overview?.monthly_totals ?? []).filter((total) => total.paid_by === "quepia")
    const partnerTotals = (overview?.monthly_totals ?? []).filter((total) => total.paid_by === "partner")

    if (loading && !overview) {
        return (
            <div className="flex items-center justify-center py-24 text-white/40">
                <Loader2 className="h-5 w-5 animate-spin" />
            </div>
        )
    }

    return (
        <div className="p-4 sm:p-6 max-w-5xl space-y-6">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-lg font-semibold text-white">Suscripciones</h2>
                    <p className="text-sm text-white/40">
                        Lo que se debita solo y cuánta moneda hace falta para los próximos {overview?.horizon_days ?? 31} días.
                    </p>
                </div>
                <button
                    onClick={() => setEditing("new")}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-white hover:bg-white/[0.1] transition-colors"
                >
                    <Plus className="h-4 w-4" />
                    Nueva
                </button>
            </div>

            {error && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</div>
            )}

            {/* Plan de compra */}
            {overview && overview.funding.length > 0 && (
                <section className="grid gap-3 sm:grid-cols-2">
                    {overview.funding.map((plan) => (
                        <FundingCard key={`${plan.account_id ?? "none"}-${plan.currency}`} plan={plan} />
                    ))}
                </section>
            )}

            {/* Avisos */}
            {(overdue.length > 0 || changed.length > 0) && (
                <section className="rounded-lg border border-white/[0.08] divide-y divide-white/[0.06]">
                    {overdue.map((item) => (
                        <div key={`overdue-${item.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                            <span className="flex-1 text-white/80">
                                <span className="text-white">{item.name}</span>: el débito del {shortDate(item.next_charge_date)} no está confirmado.
                            </span>
                            <button
                                onClick={() => setCharging(item)}
                                className="rounded-md border border-amber-400/30 px-2 py-1 text-xs text-amber-300 hover:bg-amber-400/10"
                            >
                                Confirmar débito
                            </button>
                        </div>
                    ))}
                    {changed.map((item) => (
                        <div key={`changed-${item.id}`} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                            <AlertTriangle className="h-4 w-4 shrink-0 text-white/40" />
                            <span className="flex-1 text-white/70">
                                <span className="text-white">{item.name}</span>: el último débito fue{" "}
                                {money(item.last_charge!.amount, item.currency)} y la suscripción dice {money(item.amount, item.currency)}.
                            </span>
                            <button
                                onClick={() => setEditing(item)}
                                className="rounded-md border border-white/10 px-2 py-1 text-xs text-white/70 hover:bg-white/[0.06]"
                            >
                                Revisar
                            </button>
                        </div>
                    ))}
                </section>
            )}

            {/* Lista */}
            <section className="rounded-lg border border-white/[0.08]">
                <div className="hidden sm:grid grid-cols-[1fr_110px_150px_140px_150px] gap-3 px-3 py-2 text-[11px] uppercase tracking-wide text-white/30 border-b border-white/[0.06]">
                    <span>Suscripción</span>
                    <span className="text-right">Monto</span>
                    <span>Próximo débito</span>
                    <span>Cuenta</span>
                    <span />
                </div>
                {active.length === 0 && (
                    <p className="px-3 py-8 text-center text-sm text-white/40">
                        Todavía no hay suscripciones. Cargá la primera con «Nueva».
                    </p>
                )}
                <div className="divide-y divide-white/[0.06]">
                    {active.map((item) => (
                        <SubscriptionRow key={item.id} item={item} onEdit={() => setEditing(item)} onCharge={() => setCharging(item)} />
                    ))}
                </div>
                {(quepiaTotals.length > 0 || partnerTotals.length > 0) && (
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-white/[0.06] px-3 py-2.5 text-sm">
                        {quepiaTotals.length > 0 && (
                            <span className="text-white/50">
                                Por mes:{" "}
                                <span className="text-white">
                                    {quepiaTotals.map((total) => money(total.monthly_total, total.currency)).join(" · ")}
                                </span>
                            </span>
                        )}
                        {partnerTotals.length > 0 && (
                            <span className="text-white/40">
                                Pagan los socios: {partnerTotals.map((total) => money(total.monthly_total, total.currency)).join(" · ")}
                            </span>
                        )}
                    </div>
                )}
            </section>

            {inactive.length > 0 && (
                <section>
                    <button
                        onClick={() => setShowInactive((value) => !value)}
                        className="flex items-center gap-1 text-sm text-white/40 hover:text-white/70"
                    >
                        {showInactive ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        Pausadas y canceladas ({inactive.length})
                    </button>
                    {showInactive && (
                        <div className="mt-2 rounded-lg border border-white/[0.08] divide-y divide-white/[0.06]">
                            {inactive.map((item) => (
                                <SubscriptionRow key={item.id} item={item} onEdit={() => setEditing(item)} />
                            ))}
                        </div>
                    )}
                </section>
            )}

            {editing && (
                <SubscriptionDialog
                    item={editing === "new" ? null : editing}
                    accounts={accounts}
                    categories={categories}
                    asOf={overview?.as_of}
                    onClose={() => setEditing(null)}
                    onCreate={subscriptions.createSubscription}
                    onUpdate={subscriptions.updateSubscription}
                    onDelete={subscriptions.deleteSubscription}
                />
            )}

            {charging && (
                <ConfirmChargeDialog
                    item={charging}
                    accounts={accounts}
                    asOf={overview?.as_of}
                    onClose={() => setCharging(null)}
                    onConfirm={async (input) => {
                        const failure = await subscriptions.confirmCharge(input)
                        if (!failure) onAfterCharge()
                        return failure
                    }}
                />
            )}
        </div>
    )
}

function FundingCard({ plan }: { plan: SubscriptionFundingPlan }) {
    const [open, setOpen] = useState(false)
    const needsFunding = Number(plan.to_fund) > 0
    const toBuy = plan.currency === "USD" ? Number(plan.to_fund_rounded) : Number(plan.to_fund)

    return (
        <div className={cn("rounded-lg border p-4", needsFunding ? "border-amber-400/30" : "border-white/[0.08]")}>
            <p className="text-xs text-white/40">{plan.account_name}</p>
            {needsFunding ? (
                <p className="mt-1 text-xl font-semibold text-white">
                    Comprar {money(toBuy, plan.currency)}
                    {plan.fund_before && (
                        <span className="ml-2 text-sm font-normal text-amber-300">antes del {shortDate(plan.fund_before)}</span>
                    )}
                </p>
            ) : (
                <p className="mt-1 text-xl font-semibold text-white">
                    Alcanza el saldo
                    <Check className="ml-2 inline h-4 w-4 text-white/40" />
                </p>
            )}
            <p className="mt-1 text-xs text-white/40">
                Débitos {money(plan.due_total, plan.currency)}
                {Number(plan.buffer) > 0 && <> + margen {money(plan.buffer, plan.currency)}</>} − saldo{" "}
                {money(plan.current_balance, plan.currency)}
            </p>
            <button
                onClick={() => setOpen((value) => !value)}
                className="mt-3 flex items-center gap-1 text-xs text-white/40 hover:text-white/70"
            >
                {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                {plan.charges.length} {plan.charges.length === 1 ? "débito" : "débitos"}
            </button>
            {open && (
                <ul className="mt-2 space-y-1 text-xs">
                    {plan.charges.flatMap((charge) =>
                        charge.dates.map((date) => (
                            <li key={`${charge.subscription_id}-${date}`} className="flex justify-between gap-3 text-white/60">
                                <span>
                                    <span className="tabular-nums text-white/40">{shortDate(date)}</span> {charge.name}
                                </span>
                                <span className="tabular-nums">{money(charge.amount, plan.currency)}</span>
                            </li>
                        )),
                    )}
                </ul>
            )}
        </div>
    )
}

function SubscriptionRow({
    item,
    onEdit,
    onCharge,
}: {
    item: SubscriptionOverviewItem
    onEdit: () => void
    onCharge?: () => void
}) {
    const statusLabel: Record<SubscriptionStatus, string> = { active: "", paused: "Pausada", cancelled: "Cancelada" }

    return (
        <div className="group grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_110px_150px_140px_150px] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm hover:bg-white/[0.02]">
            <div className="min-w-0">
                <p className="truncate text-white">{item.name}</p>
                <p className="truncate text-xs text-white/35">
                    {item.billing_cycle === "yearly" ? "Anual" : "Mensual"}
                    {item.category_name && ` · ${item.category_name}`}
                    {item.paid_by === "partner" && " · la paga un socio"}
                    {statusLabel[item.status] && ` · ${statusLabel[item.status]}`}
                </p>
            </div>
            <span className="text-right tabular-nums text-white">{money(item.amount, item.currency)}</span>
            <div className="col-span-2 sm:col-span-1">
                {item.status === "active" ? (
                    <>
                        <span className={cn("tabular-nums", item.overdue ? "text-amber-300" : "text-white/80")}>
                            {shortDate(item.next_charge_date)}
                        </span>{" "}
                        <span className={cn("text-xs", item.overdue ? "text-amber-300/80" : "text-white/35")}>
                            {relativeDays(item.days_until_next_charge)}
                        </span>
                    </>
                ) : (
                    <span className="text-white/30">—</span>
                )}
            </div>
            <span className="hidden sm:block truncate text-white/50">{item.account_name ?? "Sin cuenta"}</span>
            <div className="col-span-2 sm:col-span-1 flex justify-end gap-1 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                {onCharge && item.paid_by === "quepia" && (
                    <button
                        onClick={onCharge}
                        className="rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/[0.08] hover:text-white"
                        title="Registrar el débito como gasto"
                    >
                        <Repeat className="mr-1 inline h-3.5 w-3.5" />
                        Confirmar
                    </button>
                )}
                <button
                    onClick={onEdit}
                    className="rounded-md px-2 py-1 text-xs text-white/70 hover:bg-white/[0.08] hover:text-white"
                    aria-label={`Editar ${item.name}`}
                >
                    <Pencil className="h-3.5 w-3.5" />
                </button>
            </div>
        </div>
    )
}

function DialogShell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
            <div className="absolute inset-0 bg-black/70" onClick={onClose} />
            <div className="relative w-full sm:max-w-md max-h-[100svh] overflow-y-auto rounded-t-xl sm:rounded-xl border border-white/10 bg-[#141414] p-5">
                <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-base font-semibold text-white">{title}</h3>
                    <button onClick={onClose} className="rounded-md p-1 text-white/40 hover:bg-white/[0.06] hover:text-white" aria-label="Cerrar">
                        <X className="h-4 w-4" />
                    </button>
                </div>
                {children}
            </div>
        </div>
    )
}

function SubscriptionDialog({
    item,
    accounts,
    categories,
    asOf,
    onClose,
    onCreate,
    onUpdate,
    onDelete,
}: {
    item: SubscriptionOverviewItem | null
    accounts: Account[]
    categories: ExpenseCategory[]
    asOf?: string
    onClose: () => void
    onCreate: ReturnType<typeof useAccountingSubscriptions>["createSubscription"]
    onUpdate: ReturnType<typeof useAccountingSubscriptions>["updateSubscription"]
    onDelete: ReturnType<typeof useAccountingSubscriptions>["deleteSubscription"]
}) {
    const softwareId = categories.find((category) => category.name.toLowerCase() === "software")?.id ?? ""
    const [name, setName] = useState(item?.name ?? "")
    const [amount, setAmount] = useState(moneyToInput(item?.amount))
    const [currency, setCurrency] = useState<Currency>(item?.currency ?? "USD")
    const [cycle, setCycle] = useState<BillingCycle>(item?.billing_cycle ?? "monthly")
    const [nextDate, setNextDate] = useState(item?.next_charge_date ?? item?.anchor_date ?? asOf ?? "")
    const [accountId, setAccountId] = useState(item?.account_id ?? "")
    const [categoryId, setCategoryId] = useState(item?.category_id ?? (item ? "" : softwareId))
    const [status, setStatus] = useState<SubscriptionStatus>(item?.status ?? "active")
    const [paidBy, setPaidBy] = useState<SubscriptionPaidBy>(item?.paid_by ?? "quepia")
    const [notes, setNotes] = useState(item?.notes ?? "")
    const [saving, setSaving] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)
    const [confirmDelete, setConfirmDelete] = useState(false)

    const currencyAccounts = accounts.filter((account) => account.currency === currency && account.is_active)
    const originalNext = item?.next_charge_date ?? item?.anchor_date
    const anchorChanged = Boolean(item) && nextDate !== originalNext

    const submit = async () => {
        const parsedAmount = parseMoney(amount) ?? 0
        if (!name.trim() || !(parsedAmount > 0) || !nextDate) {
            setFailure("Completá nombre, monto y próximo débito.")
            return
        }
        setSaving(true)
        setFailure(null)
        const payload = {
            name: name.trim(),
            amount: Math.round(parsedAmount * 100) / 100,
            currency,
            billing_cycle: cycle,
            account_id: accountId || null,
            category_id: categoryId || null,
            status,
            paid_by: paidBy,
            notes: notes.trim() || null,
        }
        const result = item
            ? await onUpdate(item.id, anchorChanged ? { ...payload, anchor_date: nextDate } : payload)
            : await onCreate({ ...payload, anchor_date: nextDate })
        setSaving(false)
        if (result) setFailure(result)
        else onClose()
    }

    const remove = async () => {
        if (!item) return
        setSaving(true)
        const result = await onDelete(item.id)
        setSaving(false)
        if (result) setFailure(result)
        else onClose()
    }

    return (
        <DialogShell title={item ? `Editar ${item.name}` : "Nueva suscripción"} onClose={onClose}>
            <div className="space-y-3">
                <div>
                    <label className={labelClass}>Nombre</label>
                    <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Claude Max" />
                </div>
                <div className="grid grid-cols-[1fr_96px] gap-3">
                    <div>
                        <label className={labelClass}>Monto</label>
                        <MoneyInput className={inputClass} currency={currency} value={amount} onValueChange={setAmount} placeholder="0,00" />
                    </div>
                    <div>
                        <label className={labelClass}>Moneda</label>
                        <select
                            className={inputClass}
                            value={currency}
                            onChange={(e) => {
                                setCurrency(e.target.value as Currency)
                                setAccountId("")
                            }}
                        >
                            <option value="USD">USD</option>
                            <option value="ARS">ARS</option>
                        </select>
                    </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className={labelClass}>Se cobra</label>
                        <select className={inputClass} value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
                            <option value="monthly">Todos los meses</option>
                            <option value="yearly">Una vez por año</option>
                        </select>
                    </div>
                    <div>
                        <label className={labelClass}>Próximo débito</label>
                        <input type="date" className={inputClass} value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
                    </div>
                </div>
                {anchorChanged && (
                    <p className="text-xs text-white/40">
                        Al cambiar la fecha, los períodos anteriores sin confirmar dejan de contarse.
                    </p>
                )}
                <div>
                    <label className={labelClass}>Cuenta de la que sale</label>
                    <select className={inputClass} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                        <option value="">Sin cuenta</option>
                        {currencyAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                                {account.name}
                            </option>
                        ))}
                    </select>
                </div>
                <div>
                    <label className={labelClass}>Categoría</label>
                    <select className={inputClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">Sin categoría</option>
                        {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                                {category.name}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className={labelClass}>La paga</label>
                        <select className={inputClass} value={paidBy} onChange={(e) => setPaidBy(e.target.value as SubscriptionPaidBy)}>
                            <option value="quepia">Quepia</option>
                            <option value="partner">Un socio (no entra en el plan)</option>
                        </select>
                    </div>
                    <div>
                        <label className={labelClass}>Estado</label>
                        <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}>
                            <option value="active">Activa</option>
                            <option value="paused">Pausada</option>
                            <option value="cancelled">Cancelada</option>
                        </select>
                    </div>
                </div>
                <div>
                    <label className={labelClass}>Notas</label>
                    <textarea className={cn(inputClass, "min-h-[64px]")} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>

                {failure && <p className="text-sm text-red-300">{failure}</p>}

                <div className="flex items-center justify-between gap-2 pt-2">
                    {item ? (
                        confirmDelete ? (
                            <button onClick={remove} disabled={saving} className="text-xs text-red-300 hover:text-red-200">
                                Sí, eliminar (los gastos quedan)
                            </button>
                        ) : (
                            <button onClick={() => setConfirmDelete(true)} className="text-xs text-white/40 hover:text-white/70">
                                Eliminar
                            </button>
                        )
                    ) : (
                        <span />
                    )}
                    <div className="flex gap-2">
                        <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-white/60 hover:bg-white/[0.06]">
                            Cancelar
                        </button>
                        <button
                            onClick={submit}
                            disabled={saving}
                            className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-medium text-black hover:bg-white/90 disabled:opacity-50"
                        >
                            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            Guardar
                        </button>
                    </div>
                </div>
            </div>
        </DialogShell>
    )
}

function ConfirmChargeDialog({
    item,
    accounts,
    asOf,
    onClose,
    onConfirm,
}: {
    item: SubscriptionOverviewItem
    accounts: Account[]
    asOf?: string
    onClose: () => void
    onConfirm: ReturnType<typeof useAccountingSubscriptions>["confirmCharge"]
}) {
    const nextDate = item.next_charge_date
    const defaultDate = nextDate && asOf && nextDate > asOf ? asOf : nextDate ?? asOf ?? ""
    const [chargeDate, setChargeDate] = useState(defaultDate)
    const [amount, setAmount] = useState(moneyToInput(item.amount))
    const [accountId, setAccountId] = useState(item.account_id ?? "")
    const [updateAmount, setUpdateAmount] = useState(false)
    const [notes, setNotes] = useState("")
    const [saving, setSaving] = useState(false)
    const [failure, setFailure] = useState<string | null>(null)

    const parsedAmount = parseMoney(amount) ?? 0
    const differs = parsedAmount > 0 && Math.abs(parsedAmount - Number(item.amount)) >= 0.005
    const currencyAccounts = accounts.filter((account) => account.currency === item.currency && account.is_active)

    const submit = async () => {
        if (!chargeDate || !(parsedAmount > 0) || !accountId) {
            setFailure("Completá fecha, monto y cuenta.")
            return
        }
        setSaving(true)
        setFailure(null)
        const result = await onConfirm({
            subscriptionId: item.id,
            chargeDate,
            amount: Math.round(parsedAmount * 100) / 100,
            accountId,
            period: nextDate ?? null,
            updateAmount: differs && updateAmount,
            notes: notes.trim() || null,
        })
        setSaving(false)
        if (result) setFailure(result)
        else onClose()
    }

    return (
        <DialogShell title={`Confirmar débito de ${item.name}`} onClose={onClose}>
            <div className="space-y-3">
                <p className="text-sm text-white/50">
                    Período del {shortDate(nextDate)}. Se registra como gasto de tipo suscripción y descuenta el saldo de la cuenta.
                </p>
                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label className={labelClass}>Fecha del débito</label>
                        <input type="date" className={inputClass} value={chargeDate} onChange={(e) => setChargeDate(e.target.value)} />
                    </div>
                    <div>
                        <label className={labelClass}>Monto debitado ({item.currency})</label>
                        <MoneyInput className={inputClass} currency={item.currency} value={amount} onValueChange={setAmount} />
                    </div>
                </div>
                {differs && (
                    <label className="flex items-start gap-2 text-sm text-white/70">
                        <input type="checkbox" className="mt-1" checked={updateAmount} onChange={(e) => setUpdateAmount(e.target.checked)} />
                        <span>
                            Es el precio nuevo: actualizar la suscripción a {money(parsedAmount, item.currency)}.
                            <span className="block text-xs text-white/40">Dejalo sin marcar si fue un cobro puntual (prorrateo, impuesto).</span>
                        </span>
                    </label>
                )}
                <div>
                    <label className={labelClass}>Cuenta</label>
                    <select className={inputClass} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                        <option value="">Elegí una cuenta</option>
                        {currencyAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                                {account.name}
                            </option>
                        ))}
                    </select>
                </div>
                <div>
                    <label className={labelClass}>Notas</label>
                    <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </div>

                {failure && <p className="text-sm text-red-300">{failure}</p>}

                <div className="flex justify-end gap-2 pt-2">
                    <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-white/60 hover:bg-white/[0.06]">
                        Cancelar
                    </button>
                    <button
                        onClick={submit}
                        disabled={saving}
                        className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-medium text-black hover:bg-white/90 disabled:opacity-50"
                    >
                        {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Confirmar débito
                    </button>
                </div>
            </div>
        </DialogShell>
    )
}
