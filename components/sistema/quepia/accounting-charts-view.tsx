"use client"

import { useMemo } from "react"
import { EmptyState, Loading, Page, Section, Stats } from "@/components/sistema/ui"
import { MonthlyBars, ShareList, YearStepper, type ShareItem } from "./accounting-chart-parts"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import type { MonthlyChartData, ExpenseDistribution, Account } from "@/types/accounting"

interface ChartsViewProps {
    monthlyData: MonthlyChartData[]
    expenseDistribution: ExpenseDistribution[]
    accounts: Account[]
    chartLoading: boolean
    selectedYear: number
    unassignedBalance?: number
    onYearChange: (year: number) => void
}

export function AccountingChartsView({
    monthlyData,
    expenseDistribution,
    accounts,
    chartLoading,
    selectedYear,
    unassignedBalance: unassignedBalanceProp,
    onYearChange
}: ChartsViewProps) {

    const formatFullCurrency = (amount: number, currency: string = 'ARS') => {
        return new Intl.NumberFormat('es-AR', {
            style: 'currency',
            currency: currency,
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
        }).format(amount)
    }

    // Totales del año
    const yearTotals = useMemo(() => {
        return monthlyData.reduce((acc, d) => ({
            income: acc.income + (d.total_income || 0),
            expenses: acc.expenses + (d.total_expenses || 0),
        }), { income: 0, expenses: 0 })
    }, [monthlyData])

    // Totales por moneda en cuentas
    const accountTotalARS = accounts
        .filter(a => a.currency === 'ARS')
        .reduce((sum, a) => sum + (a.current_balance || 0), 0)
    const accountTotalUSD = accounts
        .filter(a => a.currency === 'USD')
        .reduce((sum, a) => sum + (a.current_balance || 0), 0)

    // Saldo sin distribuir (ingresos - gastos - lo que está distribuido)
    // Transferencias salientes de cuentas ARS del año (incluye conversiones a USD)
    const arsYearTransfersOut = accounts
        .filter(a => a.currency === 'ARS')
        .reduce((sum, a) => sum + (a.year_transfers_out || 0), 0)

    // Transferencias entrantes a cuentas ARS del año (desde otras cuentas)
    const arsYearTransfersIn = accounts
        .filter(a => a.currency === 'ARS')
        .reduce((sum, a) => sum + (a.year_transfers_in || 0), 0)

    // Ajustes de balance del año en cuentas ARS (arqueos de caja)
    const arsYearAdjustments = accounts
        .filter(a => a.currency === 'ARS')
        .reduce((sum, a) => sum + (a.year_adjustments || 0), 0)

    // El dinero "distribuido" en ARS incluye:
    // - Balance actual en cuentas ARS
    // - Plus transferencias salientes netas del año (dinero que fue a USD)
    // - Menos ajustes de balance (ya que no son ingresos reales)
    const totalDistributed = accountTotalARS + arsYearTransfersOut - arsYearTransfersIn - arsYearAdjustments

    const computedUnassignedBalance = yearTotals.income - yearTotals.expenses - totalDistributed
    const unassignedBalance = unassignedBalanceProp ?? computedUnassignedBalance

    const [currentYear, currentMonth] = getLocalDateKey().split('-').map(Number)

    const hasUnassigned = Math.abs(unassignedBalance) > 1
    const unassignedTone = unassignedBalance > 0 ? 'warn' as const : 'danger' as const
    const byMonth = (key: 'total_income' | 'total_expenses') =>
        Array.from({ length: 12 }, (_, i) => monthlyData.find(d => d.month === i + 1)?.[key] || 0)

    const accountShares: ShareItem[] = [
        ...(hasUnassigned ? [{
            id: 'unassigned',
            label: 'Sin distribuir',
            note: 'ARS',
            value: <span className={unassignedTone === 'warn' ? 'text-sys-warn' : 'text-sys-danger'}>{formatFullCurrency(unassignedBalance)}</span>,
            percentage: Math.min(Math.abs(unassignedBalance) / (Math.abs(unassignedBalance) + accountTotalARS) * 100, 100),
        }] : []),
        ...accounts.map((account) => {
            const totalForCurrency = account.currency === 'ARS' ? accountTotalARS : accountTotalUSD
            return {
                id: account.id,
                label: account.name,
                color: account.color,
                note: account.currency,
                value: formatFullCurrency(account.current_balance, account.currency),
                percentage: totalForCurrency > 0 ? Math.min((account.current_balance / totalForCurrency) * 100, 100) : 0,
            }
        }),
    ]

    return (
        <Page>
            <div className="mb-4 flex justify-end"><YearStepper year={selectedYear} onChange={onYearChange} /></div>

            {chartLoading ? <Loading /> : (<>
                <Stats
                    className="mb-6"
                    items={[
                        { label: `Ingresos ${selectedYear}`, value: formatFullCurrency(yearTotals.income) },
                        { label: `Gastos ${selectedYear}`, value: formatFullCurrency(yearTotals.expenses) },
                        { label: 'En cuentas, ARS', value: formatFullCurrency(accountTotalARS) },
                        { label: 'En cuentas, USD', value: formatFullCurrency(accountTotalUSD, 'USD') },
                        ...(hasUnassigned ? [{
                            label: 'Sin distribuir',
                            value: formatFullCurrency(unassignedBalance),
                            tone: unassignedTone,
                            hint: 'Asignalo desde la pestaña Cuentas',
                        }] : []),
                    ]}
                />

                <Section first title="Ingresos y gastos por mes">
                    {yearTotals.income === 0 && yearTotals.expenses === 0 ? (
                        <EmptyState title={`Sin movimientos en ${selectedYear}`} description="Los pagos cobrados y los gastos aparecen acá apenas se cargan." />
                    ) : (
                        <MonthlyBars
                            series={[
                                { label: 'Ingresos', main: true, values: byMonth('total_income') },
                                { label: 'Gastos', values: byMonth('total_expenses') },
                            ]}
                            currentMonth={selectedYear === currentYear ? currentMonth : undefined}
                            format={formatFullCurrency}
                        />
                    )}
                </Section>

                <div className="grid gap-x-10 border-t border-sys-line pt-6 lg:grid-cols-2">
                    <Section first title="Gastos por categoría">
                        <ShareList
                            empty="No hay gastos registrados en este año."
                            items={expenseDistribution.map((cat) => ({
                                id: cat.category_id || cat.category_name,
                                label: cat.category_name,
                                color: cat.category_color,
                                note: `${cat.expense_count} ${cat.expense_count === 1 ? 'gasto' : 'gastos'}`,
                                value: formatFullCurrency(cat.total_amount),
                                percentage: cat.percentage,
                            }))}
                        />
                    </Section>
                    <Section first title="Saldo por cuenta" >
                        <ShareList empty="No hay cuentas registradas." items={accountShares} />
                        {accountShares.length > 0 && <p className="mt-3 text-[12px] text-sys-dim">El porcentaje es sobre el total de cada moneda.</p>}
                    </Section>
                </div>
            </>)}
        </Page>
    )
}
