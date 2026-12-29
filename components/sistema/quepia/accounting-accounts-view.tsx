"use client"

import { useState, useEffect } from "react"
import {
    Wallet,
    Plus,
    ArrowRightLeft,
    TrendingUp,
    TrendingDown,
    Smartphone,
    Building,
    Banknote,
    Globe,
    X,
    AlertCircle,
    ArrowDownRight
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { MoneyInput } from "./money-input"
import type { Account, AccountInsert, AccountMovement, AccountTransferInsert, BalanceAdjustmentInsert } from "@/types/accounting"

interface AccountsViewProps {
    accounts: Account[]
    loading: boolean
    unassignedBalance: number
    onCreateAccount: (account: AccountInsert) => Promise<Account | null>
    onCreateTransfer: (transfer: AccountTransferInsert) => Promise<unknown>
    onCreateBalanceAdjustment: (adjustment: BalanceAdjustmentInsert) => Promise<boolean>
    onFetchMovements: (accountId: string, limit?: number) => Promise<AccountMovement[] | null>
    onAssignUnassignedIncome: (accountId: string) => Promise<boolean>
}

const ACCOUNT_ICONS: Record<string, React.ComponentType<any>> = {
    smartphone: Smartphone,
    building: Building,
    banknote: Banknote,
    globe: Globe,
    wallet: Wallet,
}

const ACCOUNT_TYPES = [
    { value: 'digital_wallet', label: 'Billetera Digital', icon: 'smartphone' },
    { value: 'bank', label: 'Banco', icon: 'building' },
    { value: 'cash', label: 'Efectivo', icon: 'banknote' },
    { value: 'international', label: 'Internacional', icon: 'globe' },
] as const

export function AccountingAccountsView({
    accounts,
    loading,
    unassignedBalance,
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

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <div className="animate-spin h-8 w-8 border-2 border-white/20 border-t-violet-400 rounded-full" />
            </div>
        )
    }

    return (
        <div className="p-4 sm:p-6 space-y-6">
            {/* Header con totales */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-1">
                    <h2 className="text-lg font-semibold text-white">Cuentas y Reservas</h2>
                    <p className="text-sm text-white/40">Gestiona dónde está tu dinero</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => setShowTransferModal(true)}
                        className="flex items-center gap-2 px-3 sm:px-4 py-2 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] rounded-lg text-sm font-medium transition-colors"
                    >
                        <ArrowRightLeft className="h-4 w-4" />
                        Transferir
                    </button>
                    <button
                        onClick={() => setShowCreateModal(true)}
                        className="flex items-center gap-2 px-3 sm:px-4 py-2 bg-violet-500 hover:bg-violet-600 rounded-lg text-sm font-medium transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                        Nueva Cuenta
                    </button>
                </div>
            </div>

            {/* Cards de totales */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Saldo sin distribuir */}
                {Math.abs(unassignedBalance) > 1 && (
                    <div className={cn(
                        "border rounded-xl p-5 relative overflow-hidden",
                        unassignedBalance > 0
                            ? "bg-gradient-to-br from-amber-500/10 to-amber-600/5 border-amber-500/30"
                            : "bg-gradient-to-br from-red-500/10 to-red-600/5 border-red-500/30"
                    )}>
                        <div className="flex items-center gap-2 mb-2">
                            <AlertCircle className={cn(
                                "h-4 w-4",
                                unassignedBalance > 0 ? "text-amber-400" : "text-red-400"
                            )} />
                            <span className="text-white/60 text-sm">Sin distribuir</span>
                        </div>
                        <p className={cn(
                            "text-2xl font-bold mb-3",
                            unassignedBalance > 0 ? "text-amber-400" : "text-red-400"
                        )}>
                            {formatCurrency(unassignedBalance, 'ARS')}
                        </p>
                        <button
                            onClick={() => setShowAssignModal(true)}
                            className="flex items-center gap-1.5 text-sm text-amber-400 hover:text-amber-300 transition-colors"
                        >
                            <ArrowDownRight className="h-4 w-4" />
                            Asignar a cuenta
                        </button>
                    </div>
                )}
                <div className="bg-gradient-to-br from-emerald-500/10 to-emerald-600/5 border border-emerald-500/20 rounded-xl p-5">
                    <div className="flex items-center gap-2 mb-2">
                        <span className="text-white/60 text-sm">Total en ARS</span>
                    </div>
                    <p className="text-2xl font-bold text-emerald-400">{formatCurrency(totalARS, 'ARS')}</p>
                </div>
                <div className="bg-gradient-to-br from-blue-500/10 to-blue-600/5 border border-blue-500/20 rounded-xl p-5">
                    <div className="flex items-center gap-2 mb-2">
                        <span className="text-white/60 text-sm">Total en USD</span>
                    </div>
                    <p className="text-2xl font-bold text-blue-400">{formatCurrency(totalUSD, 'USD')}</p>
                </div>
            </div>

            {/* Grid de cuentas */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {accounts.map((account) => {
                    const IconComponent = ACCOUNT_ICONS[account.icon] || Wallet
                    const monthChange = getMonthChange(account)
                    const isSelected = selectedAccount?.id === account.id

                    return (
                        <div
                            key={account.id}
                            onClick={() => selectAccount(account.id)}
                            className={cn(
                                "group bg-white/[0.03] border rounded-xl p-5 cursor-pointer transition-all hover:bg-white/[0.05]",
                                isSelected ? "border-violet-500/50 bg-white/[0.05]" : "border-white/[0.06]"
                            )}
                        >
                            <div className="flex items-start justify-between mb-4">
                                <div
                                    className="p-2.5 rounded-lg"
                                    style={{ backgroundColor: `${account.color}20` }}
                                >
                                    <IconComponent
                                        className="h-5 w-5"
                                        style={{ color: account.color }}
                                    />
                                </div>
                                <div className="flex items-center gap-1">
                                    <span className="text-xs text-white/40 px-2 py-1 bg-white/[0.05] rounded">
                                        {account.currency}
                                    </span>
                                    {account.is_default && (
                                        <span className="text-xs text-violet-400 px-2 py-1 bg-violet-500/10 rounded">
                                            Principal
                                        </span>
                                    )}
                                </div>
                            </div>

                            <h3 className="font-semibold text-white mb-1">{account.name}</h3>
                            <p className="text-2xl font-bold text-white mb-3">
                                {formatCurrency(account.current_balance || 0, account.currency)}
                            </p>

                            <div className={cn(
                                "flex items-center gap-1 text-sm",
                                monthChange >= 0 ? "text-emerald-400" : "text-red-400"
                            )}>
                                {monthChange >= 0 ? (
                                    <TrendingUp className="h-4 w-4" />
                                ) : (
                                    <TrendingDown className="h-4 w-4" />
                                )}
                                <span>
                                    {monthChange >= 0 ? '+' : ''}{formatCurrency(monthChange, account.currency)}
                                </span>
                                <span className="text-white/40">este mes</span>
                            </div>
                        </div>
                    )
                })}
            </div>

            {/* Panel de movimientos */}
            {selectedAccount && (
                <div className="bg-white/[0.03] border border-white/[0.06] rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-semibold text-white">
                            Últimos movimientos de {selectedAccount.name}
                        </h3>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => setAdjustmentAccountId(selectedAccount.id)}
                                className="px-3 py-1.5 text-sm bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 rounded-lg transition-colors"
                            >
                                Arqueo
                            </button>
                            <button
                                onClick={() => setSelectedAccountId(null)}
                                aria-label="Cerrar movimientos"
                                className="p-1 hover:bg-white/[0.1] rounded"
                            >
                                <X className="h-4 w-4 text-white/40" />
                            </button>
                        </div>
                    </div>

                    {movementsLoading && !movements ? (
                        <div className="flex items-center justify-center py-8">
                            <div className="animate-spin h-6 w-6 border-2 border-white/20 border-t-violet-400 rounded-full" />
                        </div>
                    ) : !movements ? (
                        <div className="py-8 text-center text-sm text-white/50">
                            No se pudieron cargar los movimientos.
                            <button
                                type="button"
                                onClick={() => setMovementsAttempt((attempt) => attempt + 1)}
                                className="ml-2 underline underline-offset-2 hover:text-white"
                            >
                                Reintentar
                            </button>
                        </div>
                    ) : movements.length === 0 ? (
                        <div className="text-center text-white/40 py-8">
                            No hay movimientos registrados
                        </div>
                    ) : (
                        <div className="space-y-2">
                            {movements.map((mov, idx) => (
                                <div
                                    key={`${mov.movement_id}-${idx}`}
                                    className="flex items-center justify-between py-3 border-b border-white/[0.06] last:border-0"
                                >
                                    <div className="flex items-center gap-3">
                                        <div
                                            className="w-2 h-2 rounded-full"
                                            style={{ backgroundColor: mov.related_color }}
                                        />
                                        <div>
                                            <p className="text-sm text-white">{mov.description}</p>
                                            <p className="text-xs text-white/40">
                                                {new Date(`${mov.date}T12:00:00`).toLocaleDateString('es-AR', {
                                                    day: 'numeric',
                                                    month: 'short'
                                                })}
                                            </p>
                                        </div>
                                    </div>
                                    <span className={cn(
                                        "font-medium",
                                        mov.is_income ? "text-emerald-400" : "text-red-400"
                                    )}>
                                        {mov.is_income ? '+' : '-'}
                                        {formatCurrency(mov.amount, selectedAccount.currency)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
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
        </div>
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
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
            <div className="bg-[#1a1a1a] border-0 sm:border sm:border-white/[0.1] rounded-t-2xl sm:rounded-xl w-full h-[100svh] sm:h-auto sm:max-h-[90vh] overflow-y-auto sm:max-w-md p-4 sm:p-6">
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-semibold text-white">Nueva Cuenta</h2>
                    <button onClick={onClose} className="p-1 hover:bg-white/[0.1] rounded">
                        <X className="h-5 w-5 text-white/40" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm text-white/60 mb-2">Nombre</label>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                            placeholder="Ej: Mercado Pago"
                            required
                        />
                    </div>

                    <div>
                        <label className="block text-sm text-white/60 mb-2">Tipo</label>
                        <select
                            value={type}
                            onChange={(e) => setType(e.target.value as AccountInsert['type'])}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-violet-500"
                        >
                            {ACCOUNT_TYPES.map(t => (
                                <option key={t.value} value={t.value}>{t.label}</option>
                            ))}
                        </select>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm text-white/60 mb-2">Moneda</label>
                            <select
                                value={currency}
                                onChange={(e) => setCurrency(e.target.value as 'ARS' | 'USD')}
                                className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-violet-500"
                            >
                                <option value="ARS">ARS</option>
                                <option value="USD">USD</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-sm text-white/60 mb-2">Balance inicial</label>
                            <MoneyInput
                                currency={currency}
                                value={initialBalance}
                                onValueChange={setInitialBalance}
                                className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                                placeholder="0"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm text-white/60 mb-2">Color</label>
                        <div className="flex gap-2">
                            {['#6366f1', '#10b981', '#f59e0b', '#3b82f6', '#ec4899', '#00bcff'].map(c => (
                                <button
                                    key={c}
                                    type="button"
                                    onClick={() => setColor(c)}
                                    className={cn(
                                        "w-8 h-8 rounded-full transition-all",
                                        color === c && "ring-2 ring-white ring-offset-2 ring-offset-[#1a1a1a]"
                                    )}
                                    style={{ backgroundColor: c }}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="flex justify-end gap-3 pt-4">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 text-white/60 hover:text-white transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={saving || !name.trim() || (initialBalance.trim() !== '' && parseMoney(initialBalance) === null)}
                            className="px-4 py-2 bg-violet-500 hover:bg-violet-600 disabled:opacity-50 rounded-lg font-medium transition-colors"
                        >
                            {saving ? 'Guardando...' : 'Crear Cuenta'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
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
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
            <div className="bg-[#1a1a1a] border-0 sm:border sm:border-white/[0.1] rounded-t-2xl sm:rounded-xl w-full h-[100svh] sm:h-auto sm:max-h-[90vh] overflow-y-auto sm:max-w-md p-4 sm:p-6">
                <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-violet-500/20 rounded-lg">
                            <ArrowRightLeft className="h-5 w-5 text-violet-400" />
                        </div>
                        <h2 className="text-lg font-semibold text-white">Transferir entre cuentas</h2>
                    </div>
                    <button onClick={onClose} className="p-1 hover:bg-white/[0.1] rounded">
                        <X className="h-5 w-5 text-white/40" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm text-white/60 mb-2">Desde</label>
                        <select
                            value={fromAccountId}
                            onChange={(e) => setFromAccountId(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-violet-500"
                            required
                        >
                            <option value="">Seleccionar cuenta</option>
                            {accounts.map(acc => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.name} ({formatCurrency(acc.current_balance, acc.currency)})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex justify-center">
                        <div className="p-2 bg-white/[0.05] rounded-full">
                            <ArrowRightLeft className="h-4 w-4 text-white/40 rotate-90" />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm text-white/60 mb-2">Hacia</label>
                        <select
                            value={toAccountId}
                            onChange={(e) => setToAccountId(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-violet-500"
                            required
                        >
                            <option value="">Seleccionar cuenta</option>
                            {accounts.filter(a => a.id !== fromAccountId).map(acc => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.name} ({acc.currency})
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Alerta de cambio de moneda */}
                    {isCrossCurrency && (
                        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3">
                            <div className="flex items-center gap-2 text-amber-400 text-sm">
                                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                                <span>Conversión de moneda: {fromAccount?.currency} → {toAccount?.currency}</span>
                            </div>
                        </div>
                    )}

                    <div>
                        <label className="block text-sm text-white/60 mb-2">
                            Total debitado {fromAccount && `(${fromAccount.currency})`}
                        </label>
                        <MoneyInput
                            currency={fromAccount?.currency}
                            value={amount}
                            onValueChange={setAmount}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                            placeholder="0"
                            required
                        />
                    </div>

                    {/* Campo de tipo de cambio (solo para cross-currency) */}
                    {isCrossCurrency && (
                        <>
                            <div>
                                <label className="block text-sm text-white/60 mb-2">
                                    Tipo de cambio (1 USD = ? ARS)
                                </label>
                                <MoneyInput
                                    value={exchangeRate}
                                    onValueChange={setExchangeRate}
                                    className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-amber-500"
                                    placeholder="Ej: 1050"
                                    required
                                />
                            </div>

                            {/* Comisión e impuestos del broker */}
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-sm text-white/60 mb-2">
                                        Comisión
                                    </label>
                                    <MoneyInput
                                        currency={fromAccount?.currency}
                                        value={commission}
                                        onValueChange={setCommission}
                                        className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                                        placeholder="0"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm text-white/60 mb-2">
                                        Impuestos
                                    </label>
                                    <MoneyInput
                                        currency={fromAccount?.currency}
                                        value={tax}
                                        onValueChange={setTax}
                                        className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                                        placeholder="0"
                                    />
                                </div>
                            </div>

                            {/* Resumen */}
                            {amount && exchangeRate && (
                                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-3 space-y-1">
                                    {totalFees > 0 && (
                                        <p className="text-xs text-white/60">
                                            Monto - Comisiones: {formatCurrency(parseNumber(amount), fromAccount?.currency || 'ARS')} - {formatCurrency(totalFees, fromAccount?.currency || 'ARS')} = {formatCurrency(amountAfterFees, fromAccount?.currency || 'ARS')}
                                        </p>
                                    )}
                                    <p className="text-sm text-emerald-400 font-medium">
                                        Estimado a recibir: {formatCurrency(estimatedReceivedAmount, toAccount?.currency || 'USD')}
                                    </p>
                                </div>
                            )}

                            <div>
                                <label className="block text-sm text-white/60 mb-2">
                                    Monto acreditado real ({toAccount?.currency})
                                </label>
                                <MoneyInput
                                    currency={toAccount?.currency}
                                    value={destinationAmount}
                                    onValueChange={setDestinationAmount}
                                    className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-emerald-500"
                                    placeholder={estimatedReceivedAmount > 0 ? moneyToInput(Math.round(estimatedReceivedAmount * 100) / 100) : "0,00"}
                                />
                                <p className="mt-1.5 text-xs text-white/35">
                                    Si lo dejás vacío se usará el estimado. El monto real quedará guardado para conciliación y control de redondeos.
                                </p>
                            </div>
                        </>
                    )}

                    <div>
                        <label className="block text-sm text-white/60 mb-2">Fecha</label>
                        <input
                            type="date"
                            value={date}
                            onChange={(e) => setDate(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-violet-500"
                            required
                        />
                    </div>

                    <div>
                        <label className="block text-sm text-white/60 mb-2">Notas (opcional)</label>
                        <input
                            type="text"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white placeholder-white/30 focus:outline-none focus:border-violet-500"
                            placeholder={isCrossCurrency ? "Ej: Compra de dólares" : "Ej: Retiro de efectivo"}
                        />
                    </div>

                    <div className="flex justify-end gap-3 pt-4">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 text-white/60 hover:text-white transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={saving || hasUnreadableAmount || !date || !fromAccountId || !toAccountId || !amount || parseNumber(amount) <= 0 || totalFees >= parseNumber(amount) || fromAccountId === toAccountId || (isCrossCurrency && parseNumber(exchangeRate) <= 0)}
                            className="px-4 py-2 bg-violet-500 hover:bg-violet-600 disabled:opacity-50 rounded-lg font-medium transition-colors"
                        >
                            {saving ? 'Transfiriendo...' : 'Transferir'}
                        </button>
                    </div>
                </form>
            </div >
        </div >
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
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-0 sm:p-4">
            <div className="bg-[#1a1a1a] border-0 sm:border sm:border-white/[0.1] rounded-t-2xl sm:rounded-xl w-full h-[100svh] sm:h-auto sm:max-h-[90vh] overflow-y-auto sm:max-w-md p-4 sm:p-6">
                <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-amber-500/20 rounded-lg">
                            <ArrowDownRight className="h-5 w-5 text-amber-400" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-white">Asignar saldo</h2>
                            <p className="text-sm text-white/40">
                                Disponible: {formatCurrency(unassignedBalance)}
                            </p>
                        </div>
                    </div>
                    <button onClick={onClose} className="p-1 hover:bg-white/[0.1] rounded">
                        <X className="h-5 w-5 text-white/40" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm text-white/60 mb-2">Cuenta destino</label>
                        <select
                            value={selectedAccountId}
                            onChange={(e) => setSelectedAccountId(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/[0.05] border border-white/[0.1] rounded-lg text-white focus:outline-none focus:border-amber-500"
                            required
                        >
                            <option value="">Seleccionar cuenta</option>
                            {accounts.map(acc => (
                                <option key={acc.id} value={acc.id}>
                                    {acc.name} ({formatCurrency(acc.current_balance || 0)})
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3">
                        <p className="text-sm text-amber-100">
                            Se asignarán los pagos y aportes ARS pagados que todavía están sin cuenta.
                        </p>
                        <p className="mt-1 text-lg font-semibold text-amber-400">
                            {formatCurrency(unassignedBalance)}
                        </p>
                    </div>

                    <div className="flex justify-end gap-3 pt-4">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 text-white/60 hover:text-white transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={saving || !selectedAccountId}
                            className="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 rounded-lg font-medium transition-colors"
                        >
                            {saving ? 'Asignando...' : 'Asignar saldo'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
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
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-[#141414] rounded-xl border border-white/10 w-full max-w-md">
                <div className="flex items-center justify-between p-4 border-b border-white/[0.06]">
                    <h3 className="text-lg font-semibold">Arqueo de Caja</h3>
                    <button onClick={onClose} className="p-1 hover:bg-white/5 rounded">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="p-4 space-y-4">
                    <div className="p-3 bg-white/[0.02] rounded-lg border border-white/[0.06]">
                        <div className="text-white/50 text-sm">Cuenta: {account.name}</div>
                        <div className="text-lg font-medium mt-1">
                            Balance calculado: {formatCurrency(account.current_balance, account.currency)}
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm text-white/70 mb-1.5">
                            Balance real ({account.currency}) *
                        </label>
                        <MoneyInput
                            currency={account.currency}
                            value={newBalance}
                            onValueChange={setNewBalance}
                            placeholder="0,00"
                            className="w-full px-3 py-2 bg-white/[0.02] border border-white/10 rounded-lg focus:border-blue-500/50 focus:outline-none"
                            required
                        />
                    </div>

                    {realBalance !== null && (
                        <div className={cn(
                            "p-3 rounded-lg border",
                            adjustmentAmount > 0
                                ? "bg-green-500/10 border-green-500/30"
                                : adjustmentAmount < 0
                                    ? "bg-red-500/10 border-red-500/30"
                                    : "bg-white/[0.02] border-white/[0.06]"
                        )}>
                            <div className="text-sm text-white/70">Ajuste a registrar:</div>
                            <div className={cn(
                                "text-lg font-semibold",
                                adjustmentAmount > 0 ? "text-green-400" : adjustmentAmount < 0 ? "text-red-400" : ""
                            )}>
                                {adjustmentAmount > 0 ? '+' : ''}{formatCurrency(adjustmentAmount, account.currency)}
                            </div>
                            <div className="text-xs text-white/50 mt-1">
                                {adjustmentAmount > 0 ? 'Intereses o ingreso no registrado' : adjustmentAmount < 0 ? 'Discrepancia o gasto no registrado' : 'Sin cambios'}
                            </div>
                        </div>
                    )}

                    <div>
                        <label className="block text-sm text-white/70 mb-1.5">Motivo (opcional)</label>
                        <input
                            type="text"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            placeholder="Ej: Intereses del mes, ajuste por redondeo..."
                            className="w-full px-3 py-2 bg-white/[0.02] border border-white/10 rounded-lg focus:border-blue-500/50 focus:outline-none"
                        />
                    </div>

                    <div className="flex gap-3 pt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-4 py-2.5 bg-white/5 hover:bg-white/10 rounded-lg transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={realBalance === null || saving || adjustmentAmount === 0}
                            className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                        >
                            {saving ? 'Guardando...' : 'Aplicar ajuste'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    )
}
