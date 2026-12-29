"use client"

import { useState, useMemo, useEffect, useCallback } from "react"
import { Calculator, CreditCard, Receipt, Tags, AlertCircle, BarChart3, Wallet, Sparkles, History, HandCoins, FileText, Repeat } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { currentAccountingYear, useAccounting, type AccountingDataset } from "@/lib/sistema/hooks/useAccounting"
import { AccountingPaymentsView } from "./accounting-payments-view"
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

export function AccountingView({ projects }: AccountingViewProps) {
    const [activeTab, setActiveTab] = useState<TabType>('accounts')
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

    const tabs = [
        { id: 'accounts' as TabType, label: 'Cuentas', icon: Wallet },
        { id: 'payments' as TabType, label: 'Pagos', icon: CreditCard },
        { id: 'expenses' as TabType, label: 'Gastos', icon: Receipt },
        { id: 'subscriptions' as TabType, label: 'Suscripciones', icon: Repeat },
        { id: 'contributions' as TabType, label: 'Aportes', icon: HandCoins },
        { id: 'investments' as TabType, label: 'Inversiones', icon: Sparkles },
        { id: 'history' as TabType, label: 'Historial', icon: History },
        { id: 'categories' as TabType, label: 'Categorías', icon: Tags },
        { id: 'charts' as TabType, label: 'Gráficos', icon: BarChart3 },
        { id: 'invoicing' as TabType, label: 'Facturación', icon: FileText },
    ]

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

    return (
        <div className="flex-1 flex flex-col h-full bg-[#0a0a0a] text-white">
            {/* Header */}
            <div className="p-4 sm:p-6 border-b border-white/[0.06]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-emerald-500/20 rounded-lg">
                            <Calculator className="h-6 w-6 text-emerald-400" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold">Contabilidad</h1>
                            <p className="text-white/40 text-sm">Gestión de cuentas, pagos y gastos</p>
                        </div>
                    </div>
                </div>

                {/* Tabs */}
                <div className="flex gap-1 bg-white/[0.03] p-1 rounded-lg w-full sm:w-fit overflow-x-auto">
                    {tabs.map((tab) => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            className={cn(
                                "flex items-center gap-2 px-3 sm:px-4 py-2 rounded-md text-sm font-medium transition-all whitespace-nowrap",
                                activeTab === tab.id
                                    ? "bg-white/[0.1] text-white"
                                    : "text-white/50 hover:text-white/80"
                            )}
                        >
                            <tab.icon className="h-4 w-4" />
                            {tab.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-auto">
                {loadError && (
                    <div role="alert" className="mx-4 sm:mx-6 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-200">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span className="flex-1">
                            {missingData ? 'No se pudieron cargar los datos.' : 'No se pudo actualizar: ves los últimos datos cargados.'} {loadError}
                        </span>
                        <button
                            type="button"
                            onClick={() => ensure(failedData)}
                            className="rounded-md border border-white/10 px-2.5 py-1 text-xs text-white/80 hover:text-white hover:border-white/20"
                        >
                            Reintentar
                        </button>
                    </div>
                )}
                {!missingData && (<>
                {activeTab === 'accounts' && (
                    <AccountingAccountsView
                        accounts={accounting.accounts}
                        loading={accounting.isLoading('accounts')}
                        unassignedBalance={unassignedBalance}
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
