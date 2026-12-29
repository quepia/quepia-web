"use client"

import { useState, useEffect } from "react"
import { Plus, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, ROW, Section, Segmented, Stats, SURFACE } from "../ui"
import { MoneyInput } from "./money-input"
import type { PaymentFilter, Receivables } from "./accounting-payments-view"
import type { Account, AccountInsert, AccountMovement, AccountTransferInsert, BalanceAdjustmentInsert } from "@/types/accounting"

interface AccountsViewProps {
    accounts: Account[]
    loading: boolean
    unassignedBalance: number
    /** null = los pagos todavía no se cargaron. */
    receivables: Receivables | null
    onOpenPayments: (filter: PaymentFilter) => void
    onCreateAccount: (account: AccountInsert) => Promise<Account | null>
    onCreateTransfer: (transfer: AccountTransferInsert) => Promise<unknown>
    onCreateBalanceAdjustment: (adjustment: BalanceAdjustmentInsert) => Promise<boolean>
    onFetchMovements: (accountId: string, limit?: number) => Promise<AccountMovement[] | null>
    onAssignUnassignedIncome: (accountId: string) => Promise<boolean>
}

const ACCOUNT_TYPES = [
    { value: 'digital_wallet', label: 'Billetera digital', icon: 'smartphone' },
    { value: 'bank', label: 'Banco', icon: 'building' },
    { value: 'cash', label: 'Efectivo', icon: 'banknote' },
    { value: 'international', label: 'Internacional', icon: 'globe' },
] as const

const ACCOUNT_COLORS = [
    { value: '#6366f1', label: 'Violeta' },
    { value: '#10b981', label: 'Verde' },
    { value: '#f59e0b', label: 'Ámbar' },
    { value: '#3b82f6', label: 'Azul' },
    { value: '#ec4899', label: 'Rosa' },
    { value: '#00bcff', label: 'Celeste' },
]

const TH = "h-9 px-3 text-left text-[12px] font-normal text-sys-dim"
const TD = "px-3 py-2"

export function AccountingAccountsView({
    accounts,
    loading,
    unassignedBalance,
    receivables,
    onOpenPayments,
    onCreateAccount,
    onCreateTransfer,
    onCreateBalanceAdjustment,
    onFetchMovements,
    onAssignUnassignedIncome,
}: AccountsViewProps) {
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [showTransferModal, setShowTransferModal] = useState(false)
    const [showAssignModal, setShowAssignModal] = useState(false)
    const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null)
    const [adjustmentAccountId, setAdjustmentAccountId] = useState<string | null>(null)
    // null = todavía no se pudieron cargar
    const [movements, setMovements] = useState<AccountMovement[] | null>(null)
    const [movementsLoading, setMovementsLoading] = useState(false)
    const [movementsAttempt, setMovementsAttempt] = useState(0)

    // Siempre el dato vigente de la lista, no una copia tomada al hacer clic
    const selectedAccount = accounts.find((account) => account.id === selectedAccountId) ?? null
    const adjustmentAccount = accounts.find((account) => account.id === adjustmentAccountId) ?? null
    const selectedBalance = selectedAccount?.current_balance

    // Cargar movimientos al elegir una cuenta y cuando cambia su saldo
    useEffect(() => {
        if (!selectedAccountId) return
        let cancelled = false
        setMovementsLoading(true)
        onFetchMovements(selectedAccountId, 10).then((data) => {
            if (cancelled) return
            setMovements(data)
            setMovementsLoading(false)
        })
        return () => { cancelled = true }
    }, [selectedAccountId, selectedBalance, movementsAttempt, onFetchMovements])

    const selectAccount = (id: string) => {
        if (id !== selectedAccountId) setMovements(null)
        setSelectedAccountId(id)
    }

    const formatCurrency = formatMoney

    const getMonthChange = (account: Account) => {
        return account.month_income + account.month_transfers_in - account.month_expenses - account.month_transfers_out
    }

    // Calcular totales
    const totalARS = accounts
        .filter(a => a.currency === 'ARS')
        .reduce((sum, a) => sum + (a.current_balance || 0), 0)
    const totalUSD = accounts
        .filter(a => a.currency === 'USD')
        .reduce((sum, a) => sum + (a.current_balance || 0), 0)

    if (loading) return <Loading label="Cargando cuentas" />

    const signed = (value: number, currency: string) => `${value > 0 ? '+' : ''}${formatCurrency(value, currency)}`

    return (
        <Page>
            <Stats
                items={[
                    { label: 'Hay en pesos', value: formatCurrency(totalARS, 'ARS') },
                    { label: 'Hay en dólares', value: formatCurrency(totalUSD, 'USD') },
                    {
                        label: 'Falta cobrar',
                        value: receivables ? formatCurrency(receivables.unpaid.ARS, 'ARS') : '…',
                        hint: receivables && (receivables.unpaid.USD > 0
                            ? `y ${formatCurrency(receivables.unpaid.USD, 'USD')}`
                            : receivables.unpaid.count === 0 ? 'Nada pendiente' : `${receivables.unpaid.count} ${receivables.unpaid.count === 1 ? 'pago' : 'pagos'}`),
                        onClick: () => onOpenPayments('unpaid'),
                    },
                    {
                        label: 'Vencido',
                        value: receivables ? formatCurrency(receivables.overdue.ARS, 'ARS') : '…',
                        tone: receivables && receivables.overdue.count > 0 ? 'danger' : 'default',
                        hint: receivables && (receivables.overdue.USD > 0
                            ? `y ${formatCurrency(receivables.overdue.USD, 'USD')}`
                            : receivables.overdue.count === 0 ? 'Nada vencido' : `${receivables.overdue.count} ${receivables.overdue.count === 1 ? 'pago' : 'pagos'}`),
                        onClick: () => onOpenPayments('overdue'),
                    },
                ]}
            />

            {Math.abs(unassignedBalance) > 1 && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-sys-soft">
                    <p className="min-w-0">
                        <span className={cn("font-medium tabular-nums", unassignedBalance > 0 ? "text-sys-warn" : "text-sys-danger")}>
                            {formatCurrency(unassignedBalance, 'ARS')}
                        </span>{' '}
                        sin distribuir: no están en el saldo de ninguna cuenta.
                    </p>
                    <Button onClick={() => setShowAssignModal(true)}>Asignar a una cuenta</Button>
                </div>
            )}

            <div className="pb-6 pt-6">
                <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
                    {accounts.length > 0 && <p className="mr-auto text-[13px] text-sys-dim">Tocá una cuenta para ver sus movimientos.</p>}
                    <Button variant="ghost" onClick={() => setShowCreateModal(true)}>
                        <Plus className="h-4 w-4" aria-hidden /> Nueva cuenta
                    </Button>
                    <Button variant="primary" onClick={() => setShowTransferModal(true)}>Transferir</Button>
                </div>
                <div className={cn(SURFACE, "overflow-x-auto")}>
                    {accounts.length === 0 ? (
                        <EmptyState title="Todavía no hay cuentas" description="Creá la primera para saber dónde está la plata: un banco, una billetera o la caja." />
                    ) : (
                        <table className="w-full text-[13px]">
                            <thead>
                                <tr className="border-b border-sys-line">
                                    <th className={TH}>Cuenta</th>
                                    <th className={cn(TH, "hidden sm:table-cell")}>Tipo</th>
                                    <th className={cn(TH, "hidden text-right sm:table-cell")}>Este mes</th>
                                    <th className={cn(TH, "text-right")}>Saldo</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-sys-line/60">
                                {accounts.map((account) => {
                                    const monthChange = getMonthChange(account)
                                    const isSelected = selectedAccount?.id === account.id
                                    return (
                                        <tr
                                            key={account.id}
                                            onClick={() => selectAccount(account.id)}
                                            className={cn("h-11 cursor-pointer transition-colors hover:bg-sys-hover", isSelected && "bg-sys-card")}
                                        >
                                            <td className={TD}>
                                                <div className="flex items-center gap-2.5">
                                                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: account.color }} aria-hidden />
                                                    <div className="min-w-0">
                                                        <button type="button" aria-pressed={isSelected} title="Ver movimientos" className="text-left font-medium text-sys-strong [@media(pointer:coarse)]:py-1">
                                                            {account.name}
                                                        </button>
                                                        {account.is_default && <span className="ml-2 text-[12px] text-sys-dim">Principal</span>}
                                                        <p className="text-[12px] tabular-nums text-sys-dim sm:hidden">{signed(monthChange, account.currency)} este mes</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className={cn(TD, "hidden text-sys-dim sm:table-cell")}>
                                                {ACCOUNT_TYPES.find((type) => type.value === account.type)?.label} · {account.currency}
                                            </td>
                                            <td className={cn(TD, "hidden whitespace-nowrap text-right tabular-nums sm:table-cell", monthChange === 0 ? "text-sys-dim" : "text-sys-soft")}>
                                                {signed(monthChange, account.currency)}
                                            </td>
                                            <td className={cn(TD, "whitespace-nowrap text-right font-medium tabular-nums", (account.current_balance || 0) < 0 ? "text-sys-danger" : "text-sys-strong")}>
                                                {formatCurrency(account.current_balance || 0, account.currency)}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            {selectedAccount && (
                <Section
                    title={`Últimos movimientos de ${selectedAccount.name}`}
                    actions={<>
                        <Button onClick={() => setAdjustmentAccountId(selectedAccount.id)}>Arqueo</Button>
                        <IconButton label="Cerrar movimientos" onClick={() => setSelectedAccountId(null)}>
                            <X className="h-4 w-4" />
                        </IconButton>
                    </>}
                >
                    <div className={SURFACE}>
                        {movementsLoading && !movements ? (
                            <Loading label="Cargando movimientos" />
                        ) : !movements ? (
                            <EmptyState
                                title="No se pudieron cargar los movimientos"
                                action={<Button onClick={() => setMovementsAttempt((attempt) => attempt + 1)}>Reintentar</Button>}
                            />
                        ) : movements.length === 0 ? (
                            <EmptyState title="Esta cuenta no tiene movimientos" />
                        ) : (
                            <ul className="divide-y divide-sys-line/60">
                                {movements.map((mov, idx) => (
                                    <li key={`${mov.movement_id}-${idx}`} className={ROW}>
                                        <span className="w-14 shrink-0 tabular-nums text-sys-dim">
                                            {new Date(`${mov.date}T12:00:00`).toLocaleDateString('es-AR', {
                                                day: 'numeric',
                                                month: 'short'
                                            })}
                                        </span>
                                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: mov.related_color }} aria-hidden />
                                        <span className="min-w-0 flex-1 break-words">{mov.description}</span>
                                        <span className={cn("shrink-0 font-medium tabular-nums", mov.is_income ? "text-sys-ok" : "text-sys-strong")}>
                                            {mov.is_income ? '+' : '-'}
                                            {formatCurrency(mov.amount, selectedAccount.currency)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Section>
            )}

            {/* Modal crear cuenta */}
            {showCreateModal && (
                <CreateAccountModal
                    onClose={() => setShowCreateModal(false)}
                    onCreate={async (data) => {
                        const result = await onCreateAccount(data)
                        if (result) setShowCreateModal(false)
                    }}
                />
            )}

            {/* Modal transferencia */}
            {showTransferModal && (
                <TransferModal
                    accounts={accounts}
                    onClose={() => setShowTransferModal(false)}
                    onTransfer={async (data) => {
                        const result = await onCreateTransfer(data)
                        if (result) setShowTransferModal(false)
                    }}
                />
            )}

            {/* Modal asignar saldo */}
            {showAssignModal && (
                <AssignBalanceModal
                    accounts={accounts.filter(a => a.currency === 'ARS')}
                    unassignedBalance={unassignedBalance}
                    onClose={() => setShowAssignModal(false)}
                    onAssign={async (accountId) => {
                        const assigned = await onAssignUnassignedIncome(accountId)
                        if (assigned) setShowAssignModal(false)
                    }}
                />
            )}

            {/* Modal arqueo de caja */}
            {adjustmentAccount && (
                <BalanceAdjustmentModal
                    account={adjustmentAccount}
                    onClose={() => setAdjustmentAccountId(null)}
                    onAdjust={async (data) => {
                        const result = await onCreateBalanceAdjustment(data)
                        if (result) setAdjustmentAccountId(null)
                    }}
                />
            )}
        </Page>
    )
}

// Modal para crear cuenta
function CreateAccountModal({
    onClose,
    onCreate
}: {
    onClose: () => void
    onCreate: (data: AccountInsert) => Promise<void>
}) {
    const [name, setName] = useState('')
    const [type, setType] = useState<AccountInsert['type']>('bank')
    const [currency, setCurrency] = useState<'ARS' | 'USD'>('ARS')
    const [initialBalance, setInitialBalance] = useState('')
    const [color, setColor] = useState('#6366f1')
    const [saving, setSaving] = useState(false)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        const balance = initialBalance.trim() ? parseMoney(initialBalance) : 0
        if (balance === null) return
        setSaving(true)
        await onCreate({
            name,
            type,
            currency,
            initial_balance: balance,
            color,
            icon: ACCOUNT_TYPES.find(t => t.value === type)?.icon || 'wallet'
        })
        setSaving(false)
    }

    return (
        <Modal
            title="Nueva cuenta"
            size="sm"
            onClose={onClose}
            footer={<>
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button
                    variant="primary"
                    type="submit"
                    form="account-form"
                    loading={saving}
                    disabled={!name.trim() || (initialBalance.trim() !== '' && parseMoney(initialBalance) === null)}
                >
                    Crear cuenta
                </Button>
            </>}
        >
            <form id="account-form" onSubmit={handleSubmit} className="space-y-4">
                <Field label="Nombre">
                    <input data-autofocus type="text" value={name} onChange={(e) => setName(e.target.value)} className={INPUT} placeholder="Ej: Mercado Pago" required />
                </Field>
                <Field label="Tipo">
                    <select value={type} onChange={(e) => setType(e.target.value as AccountInsert['type'])} className={INPUT}>
                        {ACCOUNT_TYPES.map(t => (
                            <option key={t.value} value={t.value}>{t.label}</option>
                        ))}
                    </select>
                </Field>
                <div className="flex items-start gap-3">
                    <Field label="Saldo inicial" className="min-w-0 flex-1">
                        <MoneyInput currency={currency} value={initialBalance} onValueChange={setInitialBalance} placeholder="0" />
                    </Field>
                    <div>
                        <span className="mb-1.5 block text-[12px] text-sys-dim">Moneda</span>
                        <Segmented label="Moneda" items={[{ id: 'ARS', label: 'ARS' }, { id: 'USD', label: 'USD' }]} value={currency} onChange={setCurrency} />
                    </div>
                </div>
                <div>
                    <span className="mb-1.5 block text-[12px] text-sys-dim">Color</span>
                    <div role="group" aria-label="Color" className="flex gap-1">
                        {ACCOUNT_COLORS.map(({ value, label }) => (
                            <button
                                key={value}
                                type="button"
                                title={label}
                                aria-label={label}
                                aria-pressed={color === value}
                                onClick={() => setColor(value)}
                                className={cn("flex h-8 w-8 items-center justify-center rounded-md border [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10", color === value ? "border-sys-strong" : "border-transparent hover:bg-sys-line/60")}
                            >
                                <span className="h-4 w-4 rounded-full" style={{ backgroundColor: value }} />
                            </button>
                        ))}
                    </div>
                </div>
            </form>
        </Modal>
    )
}

// Modal para transferencia
function TransferModal({
    accounts,
    onClose,
    onTransfer
}: {
    accounts: Account[]
    onClose: () => void
    onTransfer: (data: AccountTransferInsert) => Promise<void>
}) {
    const [fromAccountId, setFromAccountId] = useState('')
    const [toAccountId, setToAccountId] = useState('')
    const [amount, setAmount] = useState('')
    const [exchangeRate, setExchangeRate] = useState('')
    const [destinationAmount, setDestinationAmount] = useState('')
    const [commission, setCommission] = useState('')
    const [tax, setTax] = useState('')
    const [notes, setNotes] = useState('')
    const [date, setDate] = useState(() => getLocalDateKey())
    const [saving, setSaving] = useState(false)

    const fromAccount = accounts.find(a => a.id === fromAccountId)
    const toAccount = accounts.find(a => a.id === toAccountId)

    // Detectar si es transferencia cross-currency
    const isCrossCurrency = fromAccount && toAccount && fromAccount.currency !== toAccount.currency

    const parseNumber = (value: string) => parseMoney(value) ?? 0
    const hasUnreadableAmount = [amount, exchangeRate, destinationAmount, commission, tax]
        .some((value) => value.trim() !== '' && parseMoney(value) === null)

    // Calcular monto que recibirá la cuenta destino
    // exchangeRate siempre es "1 USD = X ARS"
    const totalFees = parseNumber(commission) + parseNumber(tax)
    const amountAfterFees = Math.max(0, parseNumber(amount) - totalFees)

    const estimatedReceivedAmount = isCrossCurrency && amount && exchangeRate
        ? fromAccount?.currency === 'ARS'
            ? amountAfterFees / parseNumber(exchangeRate)  // ARS → USD: dividir
            : amountAfterFees * parseNumber(exchangeRate)  // USD → ARS: multiplicar
        : amountAfterFees

    const actualDestinationAmount = destinationAmount
        ? parseNumber(destinationAmount)
        : estimatedReceivedAmount

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return
        if (hasUnreadableAmount) return
        const parsedAmount = parseNumber(amount)
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return
        if (!Number.isFinite(totalFees) || totalFees < 0 || totalFees >= parsedAmount) return

        const parsedDestinationAmount = Math.round(actualDestinationAmount * 100) / 100
        if (!Number.isFinite(parsedDestinationAmount) || parsedDestinationAmount <= 0) return

        // The effective rate is derived from what actually left and arrived.
        // This keeps balances stable even when a broker applies a different
        // quote than the initially displayed rate.
        const effectiveRate = isCrossCurrency
            ? fromAccount?.currency === 'ARS'
                ? amountAfterFees / parsedDestinationAmount
                : parsedDestinationAmount / amountAfterFees
            : undefined

        setSaving(true)
        await onTransfer({
            from_account_id: fromAccountId,
            to_account_id: toAccountId,
            amount: parsedAmount,
            currency: fromAccount?.currency || 'ARS',
            source_amount: parsedAmount,
            source_currency: fromAccount?.currency || 'ARS',
            destination_amount: parsedDestinationAmount,
            destination_currency: toAccount?.currency || fromAccount?.currency || 'ARS',
            fee_amount: totalFees,
            fee_currency: fromAccount?.currency || 'ARS',
            exchange_rate: effectiveRate,
            commission: commission ? parseNumber(commission) : undefined,
            tax: tax ? parseNumber(tax) : undefined,
            date,
            notes: notes || undefined
        })
        setSaving(false)
    }

    const formatCurrency = (amount: number, currency: string = 'ARS') => {
        return new Intl.NumberFormat('es-AR', {
            style: 'currency',
            currency: currency,
            minimumFractionDigits: 0,
        }).format(amount)
    }

    return (
        <Modal
            title="Transferir entre cuentas"
            onClose={onClose}
            footer={<>
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button
                    variant="primary"
                    type="submit"
                    form="transfer-form"
                    loading={saving}
                    disabled={hasUnreadableAmount || !date || !fromAccountId || !toAccountId || !amount || parseNumber(amount) <= 0 || totalFees >= parseNumber(amount) || fromAccountId === toAccountId || (isCrossCurrency && parseNumber(exchangeRate) <= 0)}
                >
                    Transferir
                </Button>
            </>}
        >
            <form id="transfer-form" onSubmit={handleSubmit} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
                    <Field label="Desde" className="min-w-0">
                        <select data-autofocus value={fromAccountId} onChange={(e) => setFromAccountId(e.target.value)} className={INPUT} required>
                            <option value="">Elegí una cuenta</option>
                            {accounts.map(acc => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.name} ({formatCurrency(acc.current_balance, acc.currency)})
                                </option>
                            ))}
                        </select>
                    </Field>
                    <Field label="Hacia" className="min-w-0">
                        <select value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} className={INPUT} required>
                            <option value="">Elegí una cuenta</option>
                            {accounts.filter(a => a.id !== fromAccountId).map(acc => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.name} ({acc.currency})
                                </option>
                            ))}
                        </select>
                    </Field>
                </div>

                {isCrossCurrency && (
                    <p className="text-[13px] text-sys-warn">Conversión de moneda: {fromAccount?.currency} → {toAccount?.currency}</p>
                )}

                <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
                    <Field label={<>Total debitado {fromAccount && `(${fromAccount.currency})`}</>}>
                        <MoneyInput currency={fromAccount?.currency} value={amount} onValueChange={setAmount} placeholder="0" required />
                    </Field>
                    {isCrossCurrency ? (
                        <Field label="Tipo de cambio (1 USD = ? ARS)">
                            <MoneyInput value={exchangeRate} onValueChange={setExchangeRate} placeholder="Ej: 1050" required />
                        </Field>
                    ) : (
                        <Field label="Fecha">
                            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} required />
                        </Field>
                    )}
                </div>

                {isCrossCurrency && (
                    <>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Comisión">
                                <MoneyInput currency={fromAccount?.currency} value={commission} onValueChange={setCommission} placeholder="0" />
                            </Field>
                            <Field label="Impuestos">
                                <MoneyInput currency={fromAccount?.currency} value={tax} onValueChange={setTax} placeholder="0" />
                            </Field>
                        </div>

                        {amount && exchangeRate && (
                            <div className="border-y border-sys-line py-3 text-[13px]">
                                <p className="flex justify-between gap-3">
                                    <span className="text-sys-soft">Estimado a recibir</span>
                                    <span className="font-semibold tabular-nums text-sys-strong">{formatCurrency(estimatedReceivedAmount, toAccount?.currency || 'USD')}</span>
                                </p>
                                {totalFees > 0 && (
                                    <p className="mt-1 text-[12px] tabular-nums text-sys-dim">
                                        Monto menos comisiones: {formatCurrency(parseNumber(amount), fromAccount?.currency || 'ARS')} - {formatCurrency(totalFees, fromAccount?.currency || 'ARS')} = {formatCurrency(amountAfterFees, fromAccount?.currency || 'ARS')}
                                    </p>
                                )}
                            </div>
                        )}

                        <Field
                            label={`Monto acreditado real (${toAccount?.currency})`}
                            hint="Si lo dejás vacío se usa el estimado. El monto real queda guardado para conciliar y controlar redondeos."
                        >
                            <MoneyInput
                                currency={toAccount?.currency}
                                value={destinationAmount}
                                onValueChange={setDestinationAmount}
                                placeholder={estimatedReceivedAmount > 0 ? moneyToInput(Math.round(estimatedReceivedAmount * 100) / 100) : "0,00"}
                            />
                        </Field>

                        <Field label="Fecha">
                            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} required />
                        </Field>
                    </>
                )}

                <Field label="Notas (opcional)">
                    <input
                        type="text"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className={INPUT}
                        placeholder={isCrossCurrency ? "Ej: Compra de dólares" : "Ej: Retiro de efectivo"}
                    />
                </Field>
            </form>
        </Modal>
    )
}

// Modal para asignar saldo sin distribuir
function AssignBalanceModal({
    accounts,
    unassignedBalance,
    onClose,
    onAssign
}: {
    accounts: Account[]
    unassignedBalance: number
    onClose: () => void
    onAssign: (accountId: string) => Promise<void>
}) {
    const [selectedAccountId, setSelectedAccountId] = useState('')
    const [saving, setSaving] = useState(false)

    const formatCurrency = (amount: number, currency: string = 'ARS') => {
        return new Intl.NumberFormat('es-AR', {
            style: 'currency',
            currency: currency,
            minimumFractionDigits: 0,
        }).format(amount)
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!selectedAccountId) return

        setSaving(true)
        await onAssign(selectedAccountId)
        setSaving(false)
    }

    return (
        <Modal
            title="Asignar saldo"
            size="sm"
            onClose={onClose}
            footer={<>
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button variant="primary" type="submit" form="assign-form" loading={saving} disabled={!selectedAccountId}>Asignar saldo</Button>
            </>}
        >
            <form id="assign-form" onSubmit={handleSubmit} className="space-y-4">
                <div>
                    <p className="text-[12px] text-sys-dim">Sin distribuir</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums text-sys-strong">{formatCurrency(unassignedBalance)}</p>
                    <p className="mt-1 text-[13px] text-sys-soft">Se asignarán los pagos y aportes ARS pagados que todavía están sin cuenta.</p>
                </div>
                <Field label="Cuenta destino">
                    <select data-autofocus value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)} className={INPUT} required>
                        <option value="">Elegí una cuenta</option>
                        {accounts.map(acc => (
                            <option key={acc.id} value={acc.id}>
                                {acc.name} ({formatCurrency(acc.current_balance || 0)})
                            </option>
                        ))}
                    </select>
                </Field>
            </form>
        </Modal>
    )
}

// Modal para arqueo de caja
function BalanceAdjustmentModal({
    account,
    onClose,
    onAdjust
}: {
    account: Account
    onClose: () => void
    onAdjust: (data: BalanceAdjustmentInsert) => Promise<void>
}) {
    const [newBalance, setNewBalance] = useState('')
    const [reason, setReason] = useState('')
    const [saving, setSaving] = useState(false)

    const formatCurrency = (amount: number, currency: string = 'ARS') => {
        const prefix = currency === 'USD' ? 'US$ ' : '$ '
        return prefix + amount.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    }

    const realBalance = parseMoney(newBalance)
    const adjustmentAmount = realBalance === null
        ? 0
        : Math.round((realBalance - account.current_balance) * 100) / 100

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (realBalance === null || adjustmentAmount === 0) return

        setSaving(true)
        try {
            // Si no se guarda, la ventana queda abierta con lo escrito.
            await onAdjust({
                account_id: account.id,
                date: getLocalDateKey(),
                previous_balance: account.current_balance,
                new_balance: realBalance,
                adjustment_amount: adjustmentAmount,
                reason: reason || undefined
            })
        } finally {
            setSaving(false)
        }
    }

    return (
        <Modal
            title="Arqueo de caja"
            description={account.name}
            size="sm"
            onClose={onClose}
            footer={<>
                <Button variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button variant="primary" type="submit" form="adjustment-form" loading={saving} disabled={realBalance === null || adjustmentAmount === 0}>Aplicar ajuste</Button>
            </>}
        >
            <form id="adjustment-form" onSubmit={handleSubmit} className="space-y-4">
                <p className="flex justify-between gap-3 text-[13px]">
                    <span className="text-sys-soft">Saldo calculado</span>
                    <span className="font-medium tabular-nums text-sys-strong">{formatCurrency(account.current_balance, account.currency)}</span>
                </p>

                <Field label={`Saldo real (${account.currency})`}>
                    <MoneyInput data-autofocus currency={account.currency} value={newBalance} onValueChange={setNewBalance} placeholder="0,00" required />
                </Field>

                {realBalance !== null && (
                    <div className="border-y border-sys-line py-3 text-[13px]">
                        <p className="flex justify-between gap-3">
                            <span className="text-sys-soft">Ajuste a registrar</span>
                            <span className={cn(
                                "font-semibold tabular-nums",
                                adjustmentAmount > 0 ? "text-sys-ok" : adjustmentAmount < 0 ? "text-sys-danger" : "text-sys-strong"
                            )}>
                                {adjustmentAmount > 0 ? '+' : ''}{formatCurrency(adjustmentAmount, account.currency)}
                            </span>
                        </p>
                        <p className="mt-1 text-[12px] text-sys-dim">
                            {adjustmentAmount > 0 ? 'Intereses o ingreso no registrado' : adjustmentAmount < 0 ? 'Discrepancia o gasto no registrado' : 'Sin cambios'}
                        </p>
                    </div>
                )}

                <Field label="Motivo (opcional)">
                    <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej: Intereses del mes, ajuste por redondeo..." className={INPUT} />
                </Field>
            </form>
        </Modal>
    )
}
