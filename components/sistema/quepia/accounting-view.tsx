"use client"

import { useState, useMemo, useEffect, useCallback } from "react"
import { currentAccountingYear, useAccounting, type AccountingDataset } from "@/lib/sistema/hooks/useAccounting"
import { PageHeader, TabBar, Button } from "../ui"
import { AccountingPaymentsView, summarizeReceivables, type PaymentFilter } from "./accounting-payments-view"
import { AccountingExpensesView } from "./accounting-expenses-view"
import { AccountingCategoriesView } from "./accounting-categories-view"
import { AccountingAccountsView } from "./accounting-accounts-view"
import { AccountingChartsView } from "./accounting-charts-view"
import { AccountingInvestmentsView } from "./accounting-investments-view"
import { AccountingHistoryView } from "./accounting-history-view"
import { AccountingContributionsView } from "./accounting-contributions-view"
import { AccountingInvoicingSettings } from "./accounting-invoicing-settings"
import { AccountingSubscriptionsView } from "./accounting-subscriptions-view"
import type { ProjectWithChildren } from "@/types/sistema"
import type { Currency, HistoryFilters } from "@/types/accounting"

interface AccountingViewProps {
    projects: ProjectWithChildren[]
}

type TabType = 'payments' | 'expenses' | 'subscriptions' | 'accounts' | 'categories' | 'charts' | 'investments' | 'history' | 'contributions' | 'invoicing'

// Qué necesita cada pestaña. Se pide al abrirla y queda cargado para la próxima.
const TAB_DATA: Record<TabType, readonly AccountingDataset[]> = {
    accounts: ['accounts', 'payments', 'contributions'],
    payments: ['payments', 'accounts'],
    expenses: ['expenses', 'categories', 'subcategories', 'accounts', 'counterparties'],
    subscriptions: ['accounts', 'categories'],
    contributions: ['contributions', 'contributionsTotals', 'accounts'],
    investments: ['investments'],
    history: ['accounts'],
    categories: ['categories', 'subcategories'],
    charts: ['accounts', 'payments', 'contributions'],
    invoicing: [],
}

const HISTORY_DATA: readonly AccountingDataset[] = ['history', 'historySummary']
const CHART_DATA: readonly AccountingDataset[] = ['monthlyChart', 'expenseDistribution']

const TABS: { id: TabType; label: string }[] = [
    { id: 'accounts', label: 'Cuentas' },
    { id: 'payments', label: 'Pagos' },
    { id: 'expenses', label: 'Gastos' },
    { id: 'subscriptions', label: 'Suscripciones' },
    { id: 'contributions', label: 'Aportes' },
    { id: 'investments', label: 'Inversiones' },
    { id: 'history', label: 'Historial' },
    { id: 'categories', label: 'Categorías' },
    { id: 'charts', label: 'Gráficos' },
    { id: 'invoicing', label: 'Facturación' },
]

export function AccountingView({ projects }: AccountingViewProps) {
    const [activeTab, setActiveTab] = useState<TabType>('accounts')
    // Filtro con el que se abre Pagos al llegar desde los totales de Cuentas.
    const [paymentsFilter, setPaymentsFilter] = useState<PaymentFilter | null>(null)
    const [selectedYear, setSelectedYear] = useState(currentAccountingYear)
    const accounting = useAccounting()
    const { ensure, load } = accounting

    useEffect(() => {
        ensure(TAB_DATA[activeTab])
    }, [activeTab, ensure])

    useEffect(() => {
        if (activeTab !== 'charts') return
        void load('monthlyChart', selectedYear)
        void load('expenseDistribution', selectedYear)
    }, [activeTab, selectedYear, load])

    const fetchHistory = useCallback((filters?: HistoryFilters) => void load('history', filters), [load])
    const fetchHistorySummary = useCallback(
        (filters?: Omit<HistoryFilters, 'limit' | 'offset' | 'movement_type'>) => void load('historySummary', filters),
        [load],
    )
    const fetchAnalytics = useCallback(
        (year: number, currency: Currency) => void load('expenseAnalytics', year, currency),
        [load],
    )

    // Un dato que nunca llegó no se puede mostrar como si estuviera en cero.
    const shownData = [
        ...TAB_DATA[activeTab],
        ...(activeTab === 'history' ? HISTORY_DATA : activeTab === 'charts' ? CHART_DATA : []),
    ]
    const failedData = shownData.filter((key) => accounting.loadErrors[key])
    // En los gráficos el año cambia: un fallo tampoco puede dejar los números de otro año.
    const missingData = failedData.some((key) => !accounting.ready[key] || CHART_DATA.includes(key))
    const loadError = failedData.length > 0 ? accounting.loadErrors[failedData[0]] : null

    // Calcular saldo sin distribuir
    const unassignedBalance = useMemo(() => {
        const unassignedPayments = accounting.payments
            .filter((payment) =>
                payment.status === 'paid' &&
                payment.currency === 'ARS' &&
                !payment.account_id &&
                payment.year === selectedYear
            )
            .reduce((sum, payment) => sum + (payment.amount || 0), 0)

        const unassignedContributions = accounting.contributions
            .filter((contribution) =>
                contribution.currency === 'ARS' &&
                !contribution.account_id &&
                contribution.date.startsWith(`${selectedYear}-`)
            )
            .reduce((sum, contribution) => sum + (contribution.amount || 0), 0)

        return unassignedPayments + unassignedContributions
    }, [accounting.payments, accounting.contributions, selectedYear])

    const receivables = useMemo(() => summarizeReceivables(accounting.payments), [accounting.payments])

    const openTab = (tab: TabType) => {
        setPaymentsFilter(null)
        setActiveTab(tab)
    }

    const openPayments = (filter: PaymentFilter) => {
        setPaymentsFilter(filter)
        setActiveTab('payments')
    }

    // El título y las pestañas quedan fijos; cada vista trae su propio <Page>.
    return (
        <div className="flex h-full min-h-0 flex-1 flex-col bg-[#0a0a0a]">
            <div className="shrink-0 border-b border-sys-line">
                <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6 sm:pt-5">
                    <PageHeader title="Contabilidad" className="mb-1" />
                    <TabBar items={TABS} value={activeTab} onChange={openTab} label="Secciones de contabilidad" className="-mb-px border-b-0 pb-px" />
                </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {loadError && (
                    <div className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-4 sm:px-6">
                        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-sys-column px-3 py-2 text-[13px]">
                            <span className="min-w-0 flex-1 basis-60 text-sys-danger">
                                {missingData ? 'No se pudieron cargar los datos.' : 'No se pudo actualizar: ves los últimos datos cargados.'} {loadError}
                            </span>
                            <Button onClick={() => ensure(failedData)}>Reintentar</Button>
                        </div>
                    </div>
                )}
                {!missingData && (<>
                {activeTab === 'accounts' && (
                    <AccountingAccountsView
                        accounts={accounting.accounts}
                        loading={accounting.isLoading('accounts')}
                        unassignedBalance={unassignedBalance}
                        receivables={accounting.isLoading('payments') ? null : receivables}
                        onOpenPayments={openPayments}
                        onCreateAccount={accounting.createAccount}
                        onCreateTransfer={accounting.createTransfer}
                        onCreateBalanceAdjustment={accounting.createBalanceAdjustment}
                        onFetchMovements={accounting.fetchAccountMovements}
                        onAssignUnassignedIncome={(accountId) => accounting.assignUnassignedIncome(accountId, selectedYear)}
                    />
                )}
                {activeTab === 'payments' && (
                    <AccountingPaymentsView
                        payments={accounting.payments}
                        loading={accounting.isLoading('payments')}
                        projects={projects}
                        initialFilter={paymentsFilter}
                        accounts={accounting.accounts}
                        onCreatePayment={accounting.createPayment}
                        onUpdatePayment={accounting.updatePayment}
                        onDeletePayment={accounting.deletePayment}
                        onRefresh={() => void accounting.refresh(['payments', 'accounts'])}
                    />
                )}
                {activeTab === 'expenses' && (
                    <AccountingExpensesView
                        expenses={accounting.expenses}
                        loading={accounting.isLoading('expenses')}
                        categories={accounting.categories}
                        subcategories={accounting.subcategories}
                        accounts={accounting.accounts}
                        counterparties={accounting.counterparties}
                        analytics={accounting.expenseAnalytics}
                        analyticsLoading={Boolean(accounting.fetching.expenseAnalytics)}
                        analyticsError={accounting.loadErrors.expenseAnalytics ?? null}
                        onFetchAnalytics={fetchAnalytics}
                        onCreateCounterparty={accounting.createCounterparty}
                        onCreateExpense={accounting.createExpense}
                        onUpdateExpense={accounting.updateExpense}
                        onDeleteExpense={accounting.deleteExpense}
                        onUploadReceipt={accounting.uploadReceipt}
                        onOpenReceipt={accounting.openReceipt}
                    />
                )}
                {activeTab === 'subscriptions' && (
                    <AccountingSubscriptionsView
                        accounts={accounting.accounts}
                        categories={accounting.categories}
                        onAfterCharge={accounting.refreshAfterExpense}
                    />
                )}
                {activeTab === 'categories' && (
                    <AccountingCategoriesView
                        categories={accounting.categories}
                        loading={accounting.isLoading('categories')}
                        subcategories={accounting.subcategories}
                        onCreateCategory={accounting.createCategory}
                        onUpdateCategory={accounting.updateCategory}
                        onDeleteCategory={accounting.deleteCategory}
                        onCreateSubcategory={accounting.createSubcategory}
                        onDeleteSubcategory={accounting.deleteSubcategory}
                    />
                )}
                {activeTab === 'contributions' && (
                    <AccountingContributionsView
                        contributions={accounting.contributions}
                        loading={accounting.isLoading('contributions')}
                        totals={accounting.contributionsTotals}
                        accounts={accounting.accounts}
                        onCreateContribution={accounting.createContribution}
                        onUpdateContribution={accounting.updateContribution}
                        onDeleteContribution={accounting.deleteContribution}
                        onFetchRepayments={accounting.fetchContributionRepayments}
                        onCreateRepayment={accounting.createRepayment}
                        onDeleteRepayment={accounting.deleteRepayment}
                    />
                )}
                {activeTab === 'investments' && (
                    <AccountingInvestmentsView
                        investments={accounting.investments}
                        loading={accounting.isLoading('investments')}
                        onCreateInvestment={accounting.createInvestment}
                        onUpdateInvestment={accounting.updateInvestment}
                        onDeleteInvestment={accounting.deleteInvestment}
                        onMarkAsPurchased={accounting.markInvestmentAsPurchased}
                        onFetchInvestments={(includePurchased) => void load('investments', includePurchased)}
                    />
                )}
                {activeTab === 'history' && (
                    <AccountingHistoryView
                        history={accounting.history}
                        loading={accounting.isLoading('history')}
                        summary={accounting.historySummary}
                        accounts={accounting.accounts}
                        onFetchHistory={fetchHistory}
                        onFetchSummary={fetchHistorySummary}
                    />
                )}
                {activeTab === 'charts' && (
                    <AccountingChartsView
                        monthlyData={accounting.monthlyChart}
                        expenseDistribution={accounting.expenseDistribution}
                        accounts={accounting.accounts}
                        chartLoading={CHART_DATA.some((key) => accounting.isLoading(key) || accounting.fetching[key])}
                        selectedYear={selectedYear}
                        unassignedBalance={unassignedBalance}
                        onYearChange={setSelectedYear}
                    />
                )}
                {activeTab === 'invoicing' && <AccountingInvoicingSettings />}
                </>)}
            </div>
        </div>
    )
}
