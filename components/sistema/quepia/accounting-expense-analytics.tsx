"use client"

import { useEffect, useState } from "react"
import { EmptyState, Loading, Section, Segmented, Stats, SURFACE } from "@/components/sistema/ui"
import { getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { MonthlyBars, ShareList, YearStepper } from "./accounting-chart-parts"
import { LoadError } from "./load-error"
import { currentAccountingYear } from "@/lib/sistema/hooks/useAccounting"
import type { Currency, ExpenseAnalytics } from "@/types/accounting"

interface AccountingExpenseAnalyticsProps {
    analytics: ExpenseAnalytics | null
    loading: boolean
    error: string | null
    onFetch: (year: number, currency: Currency) => void
}

const EXPENSE_TYPE_LABELS: Record<string, string> = {
    salary: 'Sueldos',
    project_fee: 'Trabajos por proyecto',
    advance: 'Adelantos',
    bonus: 'Bonos',
    reimbursement: 'Reintegros',
    subscription: 'Suscripciones',
    tax: 'Impuestos',
    service: 'Servicios',
    purchase: 'Compras',
    other: 'Otros',
}

export function AccountingExpenseAnalytics({
    analytics,
    loading,
    error,
    onFetch,
}: AccountingExpenseAnalyticsProps) {
    const [year, setYear] = useState(analytics?.year || currentAccountingYear())
    const [currency, setCurrency] = useState<Currency>(analytics?.currency || 'ARS')

    const changeFilters = (nextYear: number, nextCurrency: Currency) => {
        setYear(nextYear)
        setCurrency(nextCurrency)
        onFetch(nextYear, nextCurrency)
    }

    const formatCurrency = (amount: number | null | undefined) => new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
    }).format(Number(amount || 0))

    useEffect(() => {
        if (!analytics) onFetch(year, currency)
        // Solo al abrir: después piden los filtros o el botón de reintentar.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Nunca mostrar los números de un año o moneda bajo el título de otro.
    const isCurrent = analytics?.year === year && analytics?.currency === currency

    const total = Number(analytics?.total_amount || 0)

    const unclassified = analytics?.unclassified_count || 0
    const people = analytics?.salary_by_person || []
    const share = (item: { total_amount: number; expense_count: number }) => ({
        note: `${item.expense_count} ${item.expense_count === 1 ? 'gasto' : 'gastos'}`,
        value: formatCurrency(item.total_amount),
        percentage: total > 0 ? Number(item.total_amount || 0) / total * 100 : 0,
    })
    const empty = 'Sin datos para este período.'

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <Segmented
                    label="Moneda"
                    items={[{ id: 'ARS', label: 'Pesos' }, { id: 'USD', label: 'Dólares' }]}
                    value={currency}
                    onChange={(option: Currency) => changeFilters(year, option)}
                />
                <YearStepper year={year} onChange={(next) => changeFilters(next, currency)} />
            </div>

            {!isCurrent ? (error && !loading ? (
                <LoadError message={`No se pudo cargar el análisis. ${error}`} onRetry={() => onFetch(year, currency)} />
            ) : <Loading />) : !analytics?.expense_count ? (
                <EmptyState title={`Sin gastos en ${currency === 'USD' ? 'dólares' : 'pesos'} durante ${year}`} description="Probá con otro año u otra moneda." />
            ) : (<>
                <Stats
                    className="mb-6"
                    items={[
                        { label: 'Total gastado', value: formatCurrency(total) },
                        { label: 'Movimientos', value: analytics.expense_count },
                        { label: 'Con persona o proveedor', value: analytics.classified_count || 0 },
                        { label: 'Sin clasificar', value: unclassified, tone: unclassified > 0 ? 'warn' : 'default' },
                    ]}
                />

                <Section first title="Gastos por mes">
                    <MonthlyBars
                        series={[{
                            label: 'Gastos',
                            main: true,
                            values: Array.from({ length: 12 }, (_, i) => Number(analytics.monthly.find(entry => Number(entry.month) === i + 1)?.total_amount || 0)),
                        }]}
                        currentMonth={year === currentAccountingYear() ? Number(getLocalDateKey().slice(5, 7)) : undefined}
                        format={formatCurrency}
                    />
                </Section>

                <Section title="Sueldos y pagos por persona">
                    {people.length === 0 ? (
                        <p className="py-2 text-[13px] text-sys-dim">No hay pagos de sueldos para este período.</p>
                    ) : (
                        <div className={`${SURFACE} overflow-x-auto`}>
                            <table className="w-full whitespace-nowrap text-[13px]">
                                <thead className="border-b border-sys-line text-[12px] text-sys-dim">
                                    <tr>
                                        <th className="sticky left-0 bg-sys-column px-3 py-2 text-left font-normal">Persona</th>
                                        {['Total', 'Sueldo', 'Proyectos', 'Adelantos', 'Pagos'].map(label => (
                                            <th key={label} className="px-3 py-2 text-right font-normal">{label}</th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-sys-line tabular-nums text-sys-soft">
                                    {people.map(person => (
                                        <tr key={person.id || person.label}>
                                            <th scope="row" className="sticky left-0 max-w-40 truncate bg-sys-column px-3 py-2.5 text-left font-medium text-sys-strong sm:max-w-none">{person.label}</th>
                                            <td className="px-3 py-2.5 text-right font-medium text-sys-strong">{formatCurrency(person.total_amount)}</td>
                                            {[person.salary_amount, person.project_fee_amount, person.advance_amount].map((amount, i) => (
                                                <td key={i} className="px-3 py-2.5 text-right">{Number(amount || 0) ? formatCurrency(amount) : <span className="text-sys-dim">–</span>}</td>
                                            ))}
                                            <td className="px-3 py-2.5 text-right">{person.payment_count}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Section>

                <div className="grid gap-x-10 border-t border-sys-line pt-6 lg:grid-cols-2">
                    <Section first title="Por categoría">
                        <ShareList empty={empty} items={(analytics.by_category || []).map(item => ({ id: item.id || item.label || 'category', label: item.label || 'Sin categoría', ...share(item) }))} />
                    </Section>
                    <Section first title="Por persona o proveedor">
                        <ShareList empty={empty} items={(analytics.by_counterparty || []).map(item => ({ id: item.id || item.label || 'counterparty', label: item.label || 'Sin asignar', ...share(item) }))} />
                    </Section>
                    <Section first title="Por concepto">
                        <ShareList empty={empty} items={(analytics.by_type || []).map(item => ({ id: item.id || 'other', label: EXPENSE_TYPE_LABELS[item.id || 'other'] || item.id || 'Otros', ...share(item) }))} />
                    </Section>
                </div>
            </>)}
        </div>
    )
}
