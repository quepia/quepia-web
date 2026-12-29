"use client"

import { useMemo, useState } from "react"
import { ChevronRight, MoreHorizontal, Pencil, Plus, Receipt } from "lucide-react"
import { Button, EmptyState, Field, INPUT, Loading, Modal, Page, Section, SURFACE } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { moneyToInput, parseMoney } from "@/lib/sistema/money"
import { BoardPopover, PanelItem } from "./board-popover"
import { LoadError } from "./load-error"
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

    if (loading && !overview) return <Page><Loading /></Page>
    if (!overview) {
        return <Page><LoadError message={error ?? "No se pudieron cargar las suscripciones"} onRetry={() => void subscriptions.fetchOverview()} /></Page>
    }

    const review = overdue.length + changed.length

    return (
        <Page>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-sys-dim">
                    Lo que se debita solo y cuánta moneda hace falta para los próximos {overview.horizon_days ?? 31} días.
                </p>
                <Button variant="primary" onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Nueva suscripción</Button>
            </div>

            {error && <LoadError message={error} onRetry={() => void subscriptions.fetchOverview()} />}

            {overview.funding.length > 0 && (
                <Section first title="Moneda para los débitos">
                    <div className={cn(SURFACE, "divide-y divide-sys-line")}>
                        {overview.funding.map((plan) => (
                            <FundingRow key={`${plan.account_id ?? "none"}-${plan.currency}`} plan={plan} />
                        ))}
                    </div>
                </Section>
            )}

            {review > 0 && (
                <Section first title="Para revisar" count={review}>
                    <ul className={cn(SURFACE, "divide-y divide-sys-line text-[13px] text-sys-soft")}>
                        {overdue.map((item) => (
                            <li key={`overdue-${item.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2">
                                <span className="min-w-0 flex-1 basis-60">
                                    <span className="font-medium text-sys-strong">{item.name}</span>: <span className="text-sys-warn">el débito del {shortDate(item.next_charge_date)} no está confirmado.</span>
                                </span>
                                <Button onClick={() => setCharging(item)}>Confirmar débito</Button>
                            </li>
                        ))}
                        {changed.map((item) => (
                            <li key={`changed-${item.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2">
                                <span className="min-w-0 flex-1 basis-60">
                                    <span className="font-medium text-sys-strong">{item.name}</span>: el último débito fue{" "}
                                    {money(item.last_charge!.amount, item.currency)} y la suscripción dice {money(item.amount, item.currency)}.
                                </span>
                                <Button onClick={() => setEditing(item)}>Revisar</Button>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}

            <Section first title="Activas" count={active.length}>
                <div className={SURFACE}>
                    {active.length === 0 ? (
                        <EmptyState title="Todavía no hay suscripciones activas" description="Cargá la primera con «Nueva suscripción»." />
                    ) : (<>
                        <div aria-hidden className={cn(ROW_GRID, "hidden border-b border-sys-line py-2 text-[12px] text-sys-dim lg:grid")}>
                            <span>Suscripción</span>
                            <span>Próximo débito</span>
                            <span>Cuenta</span>
                            <span className="text-right">Monto</span>
                        </div>
                        <ul className="divide-y divide-sys-line">
                            {active.map((item) => (
                                <SubscriptionRow key={item.id} item={item} onEdit={() => setEditing(item)} onCharge={() => setCharging(item)} />
                            ))}
                        </ul>
                    </>)}
                    {(quepiaTotals.length > 0 || partnerTotals.length > 0) && (
                        <dl className="space-y-1 border-t border-sys-line py-2.5 pl-3 pr-14 text-[13px] tabular-nums">
                            {quepiaTotals.length > 0 && (
                                <div className="flex flex-wrap justify-between gap-x-4 lg:justify-end">
                                    <dt className="text-sys-dim">Total por mes</dt>
                                    <dd className="font-semibold text-sys-strong">{quepiaTotals.map((total) => money(total.monthly_total, total.currency)).join(" · ")}</dd>
                                </div>
                            )}
                            {partnerTotals.length > 0 && (
                                <div className="flex flex-wrap justify-between gap-x-4 lg:justify-end">
                                    <dt className="text-sys-dim">Pagan los socios</dt>
                                    <dd className="text-sys-soft">{partnerTotals.map((total) => money(total.monthly_total, total.currency)).join(" · ")}</dd>
                                </div>
                            )}
                        </dl>
                    )}
                </div>
            </Section>

            {inactive.length > 0 && (
                <section>
                    <Button variant="ghost" className="-ml-2 px-2" aria-expanded={showInactive} onClick={() => setShowInactive((value) => !value)}>
                        <ChevronRight className={cn("h-4 w-4 transition-transform", showInactive && "rotate-90")} aria-hidden />
                        Pausadas y canceladas <span className="tabular-nums text-sys-dim">{inactive.length}</span>
                    </Button>
                    {showInactive && (
                        <ul className={cn(SURFACE, "mt-2 divide-y divide-sys-line")}>
                            {inactive.map((item) => (
                                <SubscriptionRow key={item.id} item={item} onEdit={() => setEditing(item)} />
                            ))}
                        </ul>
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
        </Page>
    )
}

function FundingRow({ plan }: { plan: SubscriptionFundingPlan }) {
    const [open, setOpen] = useState(false)
    const needsFunding = Number(plan.to_fund) > 0
    const toBuy = plan.currency === "USD" ? Number(plan.to_fund_rounded) : Number(plan.to_fund)

    return (
        <div className="px-3 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                    <p className="text-[15px] font-semibold tabular-nums text-sys-strong">
                        {needsFunding ? <>
                            Comprar {money(toBuy, plan.currency)}
                            {plan.fund_before && <span className="ml-2 text-[13px] font-medium text-sys-warn">antes del {shortDate(plan.fund_before)}</span>}
                        </> : "Alcanza el saldo"}
                    </p>
                    <p className="mt-0.5 text-[12px] tabular-nums text-sys-dim">
                        <span className="text-sys-soft">{plan.account_name}</span> · Débitos {money(plan.due_total, plan.currency)}
                        {Number(plan.buffer) > 0 && <> + margen {money(plan.buffer, plan.currency)}</>} − saldo{" "}
                        {money(plan.current_balance, plan.currency)}
                    </p>
                </div>
                <Button variant="ghost" className="-ml-2 px-2 sm:ml-0" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
                    <ChevronRight className={cn("h-4 w-4 transition-transform", open && "rotate-90")} aria-hidden />
                    {plan.charges.length} {plan.charges.length === 1 ? "débito" : "débitos"}
                </Button>
            </div>
            {open && (
                <ul className="mt-2 space-y-1.5 border-t border-sys-line pt-2.5 text-[13px] tabular-nums">
                    {plan.charges.flatMap((charge) =>
                        charge.dates.map((date) => (
                            <li key={`${charge.subscription_id}-${date}`} className="flex gap-3 text-sys-soft">
                                <span className="w-16 shrink-0 text-sys-dim">{shortDate(date)}</span>
                                <span className="min-w-0 flex-1 truncate">{charge.name}</span>
                                <span>{money(charge.amount, plan.currency)}</span>
                            </li>
                        )),
                    )}
                </ul>
            )}
        </div>
    )
}

const STATUS_LABEL: Record<SubscriptionStatus, string> = { active: "", paused: "Pausada", cancelled: "Cancelada" }
const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 pl-3 pr-14 lg:grid-cols-[minmax(0,1fr)_190px_180px_120px]"

function SubscriptionRow({
    item,
    onEdit,
    onCharge,
}: {
    item: SubscriptionOverviewItem
    onEdit: () => void
    onCharge?: () => void
}) {
    return (
        <li className={cn(ROW_GRID, "relative items-center gap-y-0.5 py-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-hover")}>
            <div className="min-w-0">
                <button type="button" onClick={onEdit} title={item.name} className="block max-w-full truncate text-left font-medium text-sys-strong underline-offset-2 hover:underline">
                    {item.name}
                </button>
                <p className="truncate text-[12px] text-sys-dim">
                    {item.billing_cycle === "yearly" ? "Anual" : "Mensual"}
                    {item.category_name && ` · ${item.category_name}`}
                    {item.paid_by === "partner" && " · la paga un socio"}
                    {STATUS_LABEL[item.status] && ` · ${STATUS_LABEL[item.status]}`}
                </p>
            </div>
            <div className="order-3 col-span-2 text-[12px] tabular-nums lg:order-none lg:col-span-1 lg:text-[13px]">
                {item.status === "active" ? (
                    <span className={item.overdue ? "text-sys-warn" : undefined}>
                        {shortDate(item.next_charge_date)}{" "}
                        <span className={cn("text-[12px]", !item.overdue && "text-sys-dim")}>{relativeDays(item.days_until_next_charge)}</span>
                    </span>
                ) : (
                    <span className="hidden text-sys-dim lg:inline">–</span>
                )}
                <span className="text-sys-dim lg:hidden">{item.status === "active" && " · "}{item.account_name ?? "Sin cuenta"}</span>
            </div>
            <span className={cn("hidden truncate lg:block", !item.account_name && "text-sys-dim")}>{item.account_name ?? "Sin cuenta"}</span>
            <span className="text-right font-medium tabular-nums text-sys-strong">{money(item.amount, item.currency)}</span>
            <div className="absolute right-2 top-1/2 -translate-y-1/2">
                <BoardPopover
                    label={`Acciones de ${item.name}`}
                    align="right"
                    trigger={<MoreHorizontal className="h-4 w-4" />}
                    triggerClassName="w-8 justify-center px-0 [@media(pointer:coarse)]:w-10"
                >
                    {(close) => (<>
                        {onCharge && item.paid_by === "quepia" && (
                            <PanelItem title="Registrar el débito como gasto" onClick={() => { close(); onCharge() }}><Receipt className="h-3.5 w-3.5" /> Confirmar débito</PanelItem>
                        )}
                        <PanelItem aria-label={`Editar ${item.name}`} onClick={() => { close(); onEdit() }}><Pencil className="h-3.5 w-3.5" /> Editar</PanelItem>
                    </>)}
                </BoardPopover>
            </div>
        </li>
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
        <Modal
            title={item ? `Editar ${item.name}` : "Nueva suscripción"}
            size="sm"
            onClose={onClose}
            footer={<>
                {failure && <p role="alert" className="basis-full text-[13px] text-sys-danger">{failure}</p>}
                {item && (confirmDelete ? (
                    <Button variant="danger" className="mr-auto" onClick={remove} disabled={saving}>Sí, eliminar (los gastos quedan)</Button>
                ) : (
                    <Button variant="ghost" className="-ml-3 mr-auto text-sys-dim" onClick={() => setConfirmDelete(true)}>Eliminar</Button>
                ))}
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button variant="primary" onClick={submit} loading={saving}>Guardar</Button>
            </>}
        >
            <div className="space-y-4">
                <Field label="Nombre">
                    <input data-autofocus className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Claude Max" />
                </Field>
                <div className="grid grid-cols-[1fr_96px] gap-3">
                    <Field label="Monto">
                        <MoneyInput className={INPUT} currency={currency} value={amount} onValueChange={setAmount} placeholder="0,00" />
                    </Field>
                    <Field label="Moneda">
                        <select
                            className={INPUT}
                            value={currency}
                            onChange={(e) => {
                                setCurrency(e.target.value as Currency)
                                setAccountId("")
                            }}
                        >
                            <option value="USD">USD</option>
                            <option value="ARS">ARS</option>
                        </select>
                    </Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Se cobra">
                        <select className={INPUT} value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
                            <option value="monthly">Todos los meses</option>
                            <option value="yearly">Una vez por año</option>
                        </select>
                    </Field>
                    <Field label="Próximo débito">
                        <input type="date" className={INPUT} value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
                    </Field>
                </div>
                {anchorChanged && (
                    <p className="text-[12px] text-sys-dim">
                        Al cambiar la fecha, los períodos anteriores sin confirmar dejan de contarse.
                    </p>
                )}
                <Field label="Cuenta de la que sale">
                    <select className={INPUT} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                        <option value="">Sin cuenta</option>
                        {currencyAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                                {account.name}
                            </option>
                        ))}
                    </select>
                </Field>
                <Field label="Categoría">
                    <select className={INPUT} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                        <option value="">Sin categoría</option>
                        {categories.map((category) => (
                            <option key={category.id} value={category.id}>
                                {category.name}
                            </option>
                        ))}
                    </select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="La paga">
                        <select className={INPUT} value={paidBy} onChange={(e) => setPaidBy(e.target.value as SubscriptionPaidBy)}>
                            <option value="quepia">Quepia</option>
                            <option value="partner">Un socio (no entra en el plan)</option>
                        </select>
                    </Field>
                    <Field label="Estado">
                        <select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}>
                            <option value="active">Activa</option>
                            <option value="paused">Pausada</option>
                            <option value="cancelled">Cancelada</option>
                        </select>
                    </Field>
                </div>
                <Field label="Notas">
                    <textarea className={cn(INPUT, "min-h-[64px]")} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
            </div>
        </Modal>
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
        <Modal
            title={`Confirmar débito de ${item.name}`}
            size="sm"
            onClose={onClose}
            footer={<>
                {failure && <p role="alert" className="basis-full text-[13px] text-sys-danger">{failure}</p>}
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button variant="primary" onClick={submit} loading={saving}>Confirmar débito</Button>
            </>}
        >
            <div className="space-y-4">
                <p className="text-[13px] text-sys-soft">
                    Período del {shortDate(nextDate)}. Se registra como gasto de tipo suscripción y descuenta el saldo de la cuenta.
                </p>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Fecha del débito">
                        <input type="date" className={INPUT} value={chargeDate} onChange={(e) => setChargeDate(e.target.value)} />
                    </Field>
                    <Field label={`Monto debitado (${item.currency})`}>
                        <MoneyInput className={INPUT} currency={item.currency} value={amount} onValueChange={setAmount} />
                    </Field>
                </div>
                {differs && (
                    <label className="flex items-start gap-2 text-[13px] text-sys-soft">
                        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--sys-accent))]" checked={updateAmount} onChange={(e) => setUpdateAmount(e.target.checked)} />
                        <span>
                            Es el precio nuevo: actualizar la suscripción a {money(parsedAmount, item.currency)}.
                            <span className="block text-[12px] text-sys-dim">Dejalo sin marcar si fue un cobro puntual (prorrateo, impuesto).</span>
                        </span>
                    </label>
                )}
                <Field label="Cuenta">
                    <select className={INPUT} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                        <option value="">Elegí una cuenta</option>
                        {currencyAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                                {account.name}
                            </option>
                        ))}
                    </select>
                </Field>
                <Field label="Notas">
                    <input className={INPUT} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
            </div>
        </Modal>
    )
}
