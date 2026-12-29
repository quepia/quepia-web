"use client"

import { useState, useEffect, useMemo } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button, EmptyState, INPUT, Loading, Page, Stats, SURFACE } from "@/components/sistema/ui"
import { formatMoney } from "@/lib/sistema/money"
import { cn } from "@/lib/sistema/utils"
import type { UnifiedMovement, HistoryFilters, HistorySummary, Account, UnifiedMovementType } from "@/types/accounting"

interface AccountingHistoryViewProps {
    history: UnifiedMovement[]
    loading: boolean
    summary: HistorySummary | null
    accounts: Account[]
    onFetchHistory: (filters?: HistoryFilters) => void
    onFetchSummary: (filters?: Omit<HistoryFilters, 'limit' | 'offset' | 'movement_type'>) => void
}

const MOVEMENT_LABEL: Record<UnifiedMovementType, string> = {
    payment: 'Pago',
    expense: 'Gasto',
    transfer_in: 'Transferencia entrada',
    transfer_out: 'Transferencia salida',
    adjustment: 'Ajuste',
    contribution: 'Aporte',
    repayment: 'Devolución',
}

const ITEMS_PER_PAGE = 50

export function AccountingHistoryView({
    history,
    loading,
    summary,
    accounts,
    onFetchHistory,
    onFetchSummary,
}: AccountingHistoryViewProps) {
    // Filters
    const [filterType, setFilterType] = useState<UnifiedMovementType | 'transfer' | 'all'>('all')
    const [filterAccount, setFilterAccount] = useState<string>('all')
    const [filterStartDate, setFilterStartDate] = useState<string>('')
    const [filterEndDate, setFilterEndDate] = useState<string>('')
    const [currentPage, setCurrentPage] = useState(0)

    // Build filters object
    const buildFilters = (): HistoryFilters => ({
        start_date: filterStartDate || undefined,
        end_date: filterEndDate || undefined,
        account_id: filterAccount !== 'all' ? filterAccount : undefined,
        movement_type: filterType !== 'all' ? filterType as UnifiedMovementType : undefined,
        limit: ITEMS_PER_PAGE,
        offset: currentPage * ITEMS_PER_PAGE,
    })

    // Fetch data when filters change
    useEffect(() => {
        onFetchHistory(buildFilters())
        onFetchSummary({
            start_date: filterStartDate || undefined,
            end_date: filterEndDate || undefined,
            account_id: filterAccount !== 'all' ? filterAccount : undefined,
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filterType, filterAccount, filterStartDate, filterEndDate, currentPage])

    const handleClearFilters = () => {
        setFilterType('all')
        setFilterAccount('all')
        setFilterStartDate('')
        setFilterEndDate('')
        setCurrentPage(0)
    }

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr + 'T00:00:00')
        return date.toLocaleDateString('es-AR', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        })
    }

    // Group movements by date
    const groupedHistory = useMemo(() => {
        const groups: Record<string, UnifiedMovement[]> = {}
        history.forEach(movement => {
            const date = movement.date
            if (!groups[date]) {
                groups[date] = []
            }
            groups[date].push(movement)
        })
        return Object.entries(groups).sort((a, b) => b[0].localeCompare(a[0]))
    }, [history])

    const hasActiveFilters = filterType !== 'all' || filterAccount !== 'all' || filterStartDate || filterEndDate

    const count = (value: number | undefined, one: string, many: string) => `${value ?? 0} ${value === 1 ? one : many}`

    return (
        <Page>
            <Stats
                className="mb-5"
                items={[
                    { label: 'Ingresos ARS', value: formatMoney(summary?.total_income_ars, 'ARS') },
                    { label: 'Gastos ARS', value: formatMoney(summary?.total_expenses_ars, 'ARS') },
                    { label: 'Ingresos USD', value: formatMoney(summary?.total_income_usd, 'USD') },
                    { label: 'Gastos USD', value: formatMoney(summary?.total_expenses_usd, 'USD') },
                ]}
            />

            <div className="mb-2 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <select
                    aria-label="Tipo de movimiento"
                    value={filterType}
                    onChange={(e) => {
                        setFilterType(e.target.value as typeof filterType)
                        setCurrentPage(0)
                    }}
                    className={cn(INPUT, "sm:h-8 sm:w-auto")}
                >
                    <option value="all">Todos los tipos</option>
                    <option value="payment">Pagos</option>
                    <option value="expense">Gastos</option>
                    <option value="transfer">Transferencias</option>
                    <option value="contribution">Aportes</option>
                    <option value="repayment">Devoluciones</option>
                    <option value="adjustment">Ajustes</option>
                </select>
                <select
                    aria-label="Cuenta"
                    value={filterAccount}
                    onChange={(e) => {
                        setFilterAccount(e.target.value)
                        setCurrentPage(0)
                    }}
                    className={cn(INPUT, "sm:h-8 sm:w-auto")}
                >
                    <option value="all">Todas las cuentas</option>
                    {accounts.map(account => (
                        <option key={account.id} value={account.id}>{account.name}</option>
                    ))}
                </select>
                <label className="text-[12px] text-sys-dim sm:flex sm:items-center sm:gap-2 sm:pl-2">
                    Desde
                    <input
                        type="date"
                        value={filterStartDate}
                        onChange={(e) => {
                            setFilterStartDate(e.target.value)
                            setCurrentPage(0)
                        }}
                        className={cn(INPUT, "mt-1 sm:mt-0 sm:h-8 sm:w-auto")}
                    />
                </label>
                <label className="text-[12px] text-sys-dim sm:flex sm:items-center sm:gap-2">
                    Hasta
                    <input
                        type="date"
                        value={filterEndDate}
                        onChange={(e) => {
                            setFilterEndDate(e.target.value)
                            setCurrentPage(0)
                        }}
                        className={cn(INPUT, "mt-1 sm:mt-0 sm:h-8 sm:w-auto")}
                    />
                </label>
                {hasActiveFilters && <Button variant="ghost" onClick={handleClearFilters}>Limpiar filtros</Button>}
            </div>

            <p className="mb-4 text-[12px] tabular-nums text-sys-dim">
                {count(summary?.movement_count, 'movimiento', 'movimientos')}, {count(summary?.total_transfers, 'transferencia', 'transferencias')} y {count(summary?.total_adjustments, 'ajuste', 'ajustes')}
            </p>

            {loading && history.length === 0 ? <Loading /> : groupedHistory.length === 0 ? (
                <div className={SURFACE}>
                    <EmptyState
                        title={hasActiveFilters ? 'No hay movimientos con esos filtros' : 'Todavía no hay movimientos'}
                        description={hasActiveFilters ? undefined : 'Los pagos, gastos, transferencias y aportes que se carguen quedan registrados acá.'}
                        action={hasActiveFilters ? <Button onClick={handleClearFilters}>Limpiar filtros</Button> : undefined}
                    />
                </div>
            ) : (
                <div aria-busy={loading} className={cn("space-y-4 transition-opacity", loading && "opacity-50")}>
                    {groupedHistory.map(([date, movements]) => (
                        <section key={date}>
                            <h3 className="mb-1.5 px-3 text-[12px] font-medium text-sys-dim">{formatDate(date)}</h3>
                            <ul className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")}>
                                {movements.map((movement) => (
                                    <li
                                        key={`${movement.movement_type}-${movement.id}`}
                                        className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 px-3 py-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-hover lg:grid-cols-[minmax(0,1fr)_160px_190px_150px]"
                                    >
                                        <div className="min-w-0">
                                            <p className="truncate text-sys-strong" title={movement.description}>{movement.description}</p>
                                            <p className="truncate text-[12px] text-sys-dim">{movement.related_entity}{movement.notes && ` · ${movement.notes}`}</p>
                                        </div>
                                        <span className="order-last col-span-2 truncate text-[12px] text-sys-dim lg:order-none lg:col-span-1 lg:text-[13px] lg:text-sys-soft">
                                            {MOVEMENT_LABEL[movement.movement_type] || MOVEMENT_LABEL.expense}
                                            {movement.account_name && <span className="lg:hidden"> · {movement.account_name}</span>}
                                        </span>
                                        <span className="hidden min-w-0 items-center gap-2 lg:flex">
                                            {movement.account_name && (<>
                                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: movement.account_color || '#6b7280' }} aria-hidden />
                                                <span className="truncate">{movement.account_name}</span>
                                            </>)}
                                        </span>
                                        <span className={cn("text-right font-medium tabular-nums", movement.is_income ? "text-sys-ok" : "text-sys-strong")}>
                                            {movement.is_income ? '+' : '−'} {formatMoney(movement.amount, movement.currency)}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}

            {(history.length > 0 || currentPage > 0) && (
                <nav aria-label="Páginas del historial" className="mt-4 flex items-center justify-between">
                    <Button variant="ghost" onClick={() => setCurrentPage(p => Math.max(0, p - 1))} disabled={currentPage === 0}>
                        <ChevronLeft className="h-4 w-4" /> Anterior
                    </Button>
                    <span className="text-[12px] tabular-nums text-sys-dim">Página {currentPage + 1}</span>
                    <Button variant="ghost" onClick={() => setCurrentPage(p => p + 1)} disabled={history.length < ITEMS_PER_PAGE}>
                        Siguiente <ChevronRight className="h-4 w-4" />
                    </Button>
                </nav>
            )}
        </Page>
    )
}
