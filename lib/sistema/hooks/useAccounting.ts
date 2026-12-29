'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/toast-provider';
import { describeError, UserError } from '@/lib/sistema/describe-error';
import { createClient } from '@/lib/sistema/supabase/client';
import { getLocalDateKey } from '@/lib/sistema/task-deadlines';
import type {
    Account,
    AccountInsert,
    AccountMovement,
    AccountTransfer,
    AccountTransferInsert,
    AccountUpdate,
    AccountingCounterparty,
    AccountingCounterpartyInsert,
    BalanceAdjustmentInsert,
    ClientPayment,
    ClientPaymentInsert,
    ClientPaymentUpdate,
    ClientPaymentWithProject,
    ContributionRepayment,
    ContributionRepaymentInsert,
    ContributionsTotals,
    Expense,
    ExpenseAnalytics,
    ExpenseCategory,
    ExpenseCategoryInsert,
    ExpenseCategoryUpdate,
    ExpenseDistribution,
    ExpenseInsert,
    ExpenseSubcategory,
    ExpenseSubcategoryInsert,
    ExpenseUpdate,
    ExpenseWithCategory,
    FutureInvestment,
    FutureInvestmentInsert,
    FutureInvestmentUpdate,
    HistoryFilters,
    HistorySummary,
    MonthlyChartData,
    PartnerContribution,
    PartnerContributionInsert,
    PartnerContributionUpdate,
    UnifiedMovement,
} from '@/types/accounting';

const RECEIPTS_BUCKET = 'accounting';
const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif',
};

const normalizeMoney = (value: number | string | null | undefined): number => {
    const amount = Number(value || 0);
    if (Math.abs(amount) < 0.005) return 0;
    return Math.round((amount + Number.EPSILON) * 100) / 100;
};

export const currentAccountingYear = () => Number(getLocalDateKey().slice(0, 4));

// =====================================================
// LECTURA: un conjunto de datos por consulta
// =====================================================
interface AccountingData {
    accounts: Account[];
    payments: ClientPaymentWithProject[];
    expenses: ExpenseWithCategory[];
    categories: ExpenseCategory[];
    subcategories: ExpenseSubcategory[];
    counterparties: AccountingCounterparty[];
    expenseAnalytics: ExpenseAnalytics | null;
    monthlyChart: MonthlyChartData[];
    expenseDistribution: ExpenseDistribution[];
    investments: FutureInvestment[];
    contributions: PartnerContribution[];
    contributionsTotals: ContributionsTotals | null;
    history: UnifiedMovement[];
    historySummary: HistorySummary | null;
}

export type AccountingDataset = keyof AccountingData;

const EMPTY_DATA: AccountingData = {
    accounts: [],
    payments: [],
    expenses: [],
    categories: [],
    subcategories: [],
    counterparties: [],
    expenseAnalytics: null,
    monthlyChart: [],
    expenseDistribution: [],
    investments: [],
    contributions: [],
    contributionsTotals: null,
    history: [],
    historySummary: null,
};

async function rpc<T>(name: string, params?: Record<string, unknown>): Promise<T> {
    const { data, error } = await createClient().rpc(name, params);
    if (error) throw error;
    return data as T;
}

/** Los resúmenes vienen como una tabla de una sola fila. */
async function rpcRow<T>(name: string, params?: Record<string, unknown>): Promise<T | null> {
    const result = await rpc<T | T[] | null>(name, params);
    return Array.isArray(result) ? result[0] ?? null : result;
}

async function fetchAccountRows(): Promise<Account[]> {
    const rows = await rpc<Account[] | null>('get_accounting_accounts');
    return (rows || []).map((account) => ({
        ...account,
        current_balance: normalizeMoney(account.current_balance),
        month_income: normalizeMoney(account.month_income),
        month_expenses: normalizeMoney(account.month_expenses),
        month_transfers_in: normalizeMoney(account.month_transfers_in),
        month_transfers_out: normalizeMoney(account.month_transfers_out),
        year_transfers_in: normalizeMoney(account.year_transfers_in),
        year_transfers_out: normalizeMoney(account.year_transfers_out),
        year_adjustments: normalizeMoney(account.year_adjustments),
    }));
}

const LOADERS = {
    accounts: fetchAccountRows,
    payments: async () =>
        (await rpc<ClientPaymentWithProject[] | null>('get_accounting_payments', {
            p_year: null, p_month: null, p_project_id: null, p_status: null,
        })) || [],
    expenses: async () =>
        (await rpc<ExpenseWithCategory[] | null>('get_accounting_expenses_v2', {
            p_start_date: null, p_end_date: null, p_category_id: null, p_account_id: null,
        })) || [],
    categories: async (): Promise<ExpenseCategory[]> => {
        const { data, error } = await createClient().from('accounting_expense_categories').select('*').order('name');
        if (error) throw error;
        return data || [];
    },
    subcategories: async () =>
        (await rpc<ExpenseSubcategory[] | null>('get_expense_subcategories', { p_category_id: null })) || [],
    counterparties: async (): Promise<AccountingCounterparty[]> => {
        const { data, error } = await createClient()
            .from('accounting_counterparties')
            .select('*')
            .eq('is_active', true)
            .order('name');
        if (error) throw error;
        return data || [];
    },
    expenseAnalytics: (year: number = currentAccountingYear(), currency: 'ARS' | 'USD' = 'ARS') =>
        rpc<ExpenseAnalytics>('get_expense_analytics', { p_year: year, p_currency: currency }),
    monthlyChart: async (year: number = currentAccountingYear()) =>
        (await rpc<MonthlyChartData[] | null>('get_accounting_monthly_chart', { p_year: year })) || [],
    expenseDistribution: async (year: number = currentAccountingYear()) =>
        (await rpc<ExpenseDistribution[] | null>('get_expense_distribution', { p_year: year, p_month: null })) || [],
    investments: async (includePurchased: boolean = false) =>
        (await rpc<FutureInvestment[] | null>('get_future_investments', {
            p_include_purchased: includePurchased, p_category: null, p_priority: null,
        })) || [],
    contributions: async () =>
        (await rpc<PartnerContribution[] | null>('get_partner_contributions', {
            p_status: null, p_partner_name: null,
        })) || [],
    contributionsTotals: () => rpcRow<ContributionsTotals>('get_contributions_totals'),
    history: async (filters: HistoryFilters = {}) =>
        (await rpc<UnifiedMovement[] | null>('get_unified_history', {
            p_start_date: filters.start_date || null,
            p_end_date: filters.end_date || null,
            p_account_id: filters.account_id || null,
            p_movement_type: filters.movement_type || null,
            p_limit: filters.limit || 100,
            p_offset: filters.offset || 0,
        })) || [],
    historySummary: (filters: Omit<HistoryFilters, 'limit' | 'offset' | 'movement_type'> = {}) =>
        rpcRow<HistorySummary>('get_history_summary', {
            p_start_date: filters.start_date || null,
            p_end_date: filters.end_date || null,
            p_account_id: filters.account_id || null,
        }),
};

type LoaderArgs<K extends AccountingDataset> = Parameters<(typeof LOADERS)[K]>;
type Flags = Partial<Record<AccountingDataset, boolean>>;

// Lo que cambia cuando se toca cada cosa. Solo se vuelve a pedir lo ya cargado.
const AFTER_PAYMENT: AccountingDataset[] = ['payments', 'accounts', 'monthlyChart'];
const AFTER_EXPENSE: AccountingDataset[] = ['expenses', 'accounts', 'expenseAnalytics', 'monthlyChart', 'expenseDistribution'];
const AFTER_CONTRIBUTION: AccountingDataset[] = ['contributions', 'contributionsTotals', 'accounts', 'monthlyChart'];

type Supabase = ReturnType<typeof createClient>;

async function insertRow<T>(supabase: Supabase, table: string, row: object): Promise<T> {
    const { data, error } = await supabase.from(table).insert(row).select().single();
    if (error) throw error;
    return data as T;
}

// Un update o delete que no alcanza ninguna fila no devuelve error: hay que
// comprobar que la fila haya cambiado antes de decir que salió bien.
const NOT_FOUND = 'El registro ya no existe o tu usuario no tiene permiso para cambiarlo.';

async function updateRow(supabase: Supabase, table: string, id: string, updates: object): Promise<true> {
    const { data, error } = await supabase.from(table).update(updates).eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new UserError(NOT_FOUND);
    return true;
}

async function deleteRow(supabase: Supabase, table: string, id: string): Promise<true> {
    const { data, error } = await supabase.from(table).delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new UserError(NOT_FOUND);
    return true;
}

// =====================================================
// HOOK: useAccounting
// Cada pestaña pide lo que usa con `ensure`; lo cargado se conserva. Los
// guardados avisan el resultado y devuelven null/false si no se guardó.
// =====================================================
export function useAccounting() {
    const { toast } = useToast();
    const [data, setData] = useState<AccountingData>(EMPTY_DATA);
    const [ready, setReady] = useState<Flags>({});
    const [fetching, setFetching] = useState<Flags>({});
    const [loadErrors, setLoadErrors] = useState<Partial<Record<AccountingDataset, string>>>({});

    const lastArgs = useRef<Partial<Record<AccountingDataset, unknown[]>>>({});
    const requestIds = useRef<Partial<Record<AccountingDataset, number>>>({});
    const failed = useRef(new Set<AccountingDataset>());

    const load = useCallback(async <K extends AccountingDataset>(key: K, ...args: LoaderArgs<K>): Promise<void> => {
        const requestId = (requestIds.current[key] ?? 0) + 1;
        requestIds.current[key] = requestId;
        lastArgs.current[key] = args;
        failed.current.delete(key);
        setFetching((current) => ({ ...current, [key]: true }));

        try {
            const loader = LOADERS[key] as unknown as (...values: unknown[]) => Promise<AccountingData[K]>;
            const value = await loader(...args);
            if (requestIds.current[key] !== requestId) return;
            setData((current) => ({ ...current, [key]: value }));
            setReady((current) => ({ ...current, [key]: true }));
            setLoadErrors((current) => ({ ...current, [key]: undefined }));
        } catch (error) {
            if (requestIds.current[key] !== requestId) return;
            console.error(`[Contabilidad] No se pudo cargar ${key}:`, error);
            failed.current.add(key);
            setLoadErrors((current) => ({ ...current, [key]: describeError(error) }));
        }
        setFetching((current) => ({ ...current, [key]: false }));
    }, []);

    const reload = useCallback((key: AccountingDataset) => {
        const args = (lastArgs.current[key] ?? []) as LoaderArgs<typeof key>;
        return load(key, ...args);
    }, [load]);

    /** Pide solo lo que todavía no se cargó (o falló). */
    const ensure = useCallback((keys: readonly AccountingDataset[]) => {
        for (const key of keys) {
            if (!lastArgs.current[key] || failed.current.has(key)) void reload(key);
        }
    }, [reload]);

    /** Actualiza en paralelo lo que ya estaba cargado, con los mismos filtros. */
    const refresh = useCallback(async (keys: readonly AccountingDataset[]) => {
        await Promise.all(keys.filter((key) => lastArgs.current[key]).map(reload));
    }, [reload]);

    const mutate = useCallback(async <T,>(options: {
        run: (supabase: Supabase) => Promise<T>;
        success?: string;
        failure: string;
        refreshes: readonly AccountingDataset[];
    }): Promise<T | null> => {
        try {
            const result = await options.run(createClient());
            if (options.success) toast({ title: options.success, variant: 'success' });
            void refresh(options.refreshes);
            return result;
        } catch (error) {
            console.error(`[Contabilidad] ${options.failure}:`, error);
            toast({ title: options.failure, description: describeError(error), variant: 'error', duration: 8000 });
            // Si se cortó la conexión, pudo haberse guardado: la lista muestra la verdad.
            void refresh(options.refreshes);
            return null;
        }
    }, [refresh, toast]);

    const actions = useMemo(() => ({
        // ---------- Categorías ----------
        createCategory: (category: ExpenseCategoryInsert) => mutate({
            run: (db) => insertRow<ExpenseCategory>(db, 'accounting_expense_categories', category),
            success: 'Categoría creada',
            failure: 'No se pudo crear la categoría',
            refreshes: ['categories'],
        }),
        updateCategory: async (id: string, updates: ExpenseCategoryUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_expense_categories', id, updates),
            success: 'Categoría guardada',
            failure: 'No se pudo guardar la categoría',
            refreshes: ['categories', 'expenses', 'expenseAnalytics', 'expenseDistribution'],
        })),
        deleteCategory: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_expense_categories', id),
            success: 'Categoría eliminada',
            failure: 'No se pudo eliminar la categoría',
            refreshes: ['categories', 'subcategories', 'expenses', 'expenseAnalytics', 'expenseDistribution'],
        })),
        createSubcategory: (subcategory: ExpenseSubcategoryInsert) => mutate({
            run: (db) => insertRow<ExpenseSubcategory>(db, 'accounting_expense_subcategories', subcategory),
            success: 'Subcategoría creada',
            failure: 'No se pudo crear la subcategoría',
            refreshes: ['subcategories'],
        }),
        deleteSubcategory: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_expense_subcategories', id),
            success: 'Subcategoría eliminada',
            failure: 'No se pudo eliminar la subcategoría',
            refreshes: ['subcategories', 'expenses'],
        })),

        // ---------- Pagos de clientes ----------
        createPayment: (payment: ClientPaymentInsert) => mutate({
            run: (db) => insertRow<ClientPayment>(db, 'accounting_client_payments', payment),
            success: 'Pago registrado',
            failure: 'No se pudo registrar el pago',
            refreshes: AFTER_PAYMENT,
        }),
        updatePayment: async (id: string, updates: ClientPaymentUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_client_payments', id, updates),
            success: 'Pago guardado',
            failure: 'No se pudo guardar el pago',
            refreshes: AFTER_PAYMENT,
        })),
        deletePayment: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_client_payments', id),
            success: 'Pago eliminado',
            failure: 'No se pudo eliminar el pago',
            refreshes: AFTER_PAYMENT,
        })),
        assignUnassignedIncome: async (accountId: string, year: number) => Boolean(await mutate({
            run: async (db) => {
                const payments = await db
                    .from('accounting_client_payments')
                    .update({ account_id: accountId })
                    .is('account_id', null)
                    .eq('status', 'paid')
                    .eq('currency', 'ARS')
                    .eq('year', year);
                if (payments.error) throw payments.error;

                const contributions = await db
                    .from('accounting_partner_contributions')
                    .update({ account_id: accountId })
                    .is('account_id', null)
                    .eq('currency', 'ARS')
                    .gte('date', `${year}-01-01`)
                    .lte('date', `${year}-12-31`);
                if (contributions.error) {
                    throw new UserError(
                        `Los pagos quedaron asignados, pero los aportes no: ${describeError(contributions.error)} Reintentá para completar.`
                    );
                }
                return true;
            },
            success: 'Saldo asignado a la cuenta',
            failure: 'No se pudo asignar todo el saldo',
            refreshes: [...AFTER_PAYMENT, 'contributions', 'contributionsTotals'],
        })),

        // ---------- Gastos ----------
        createExpense: (expense: ExpenseInsert) => mutate({
            run: (db) => insertRow<Expense>(db, 'accounting_expenses', expense),
            success: 'Gasto registrado',
            failure: 'No se pudo registrar el gasto',
            refreshes: AFTER_EXPENSE,
        }),
        updateExpense: async (id: string, updates: ExpenseUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_expenses', id, updates),
            success: 'Gasto guardado',
            failure: 'No se pudo guardar el gasto',
            refreshes: AFTER_EXPENSE,
        })),
        deleteExpense: async (expense: Pick<Expense, 'id' | 'receipt_url'>) => Boolean(await mutate({
            run: async (db) => {
                await deleteRow(db, 'accounting_expenses', expense.id);
                if (expense.receipt_url) await db.storage.from(RECEIPTS_BUCKET).remove([expense.receipt_url]);
                return true;
            },
            success: 'Gasto eliminado',
            failure: 'No se pudo eliminar el gasto',
            refreshes: AFTER_EXPENSE,
        })),
        createCounterparty: (counterparty: AccountingCounterpartyInsert) => mutate({
            run: (db) => insertRow<AccountingCounterparty>(db, 'accounting_counterparties', counterparty),
            failure: 'No se pudo guardar el proveedor',
            refreshes: ['counterparties'],
        }),

        // ---------- Comprobantes: bucket privado, la fila guarda la ruta ----------
        uploadReceipt: async (file: File, expense: Pick<Expense, 'id' | 'receipt_url'>) => Boolean(await mutate({
            run: async (db) => {
                const extension = RECEIPT_TYPES[file.type];
                if (!extension) throw new UserError('Subí un PDF o una imagen (JPG, PNG, WebP o HEIC).');
                if (file.size > RECEIPT_MAX_BYTES) throw new UserError('El archivo supera los 10 MB.');

                const bucket = db.storage.from(RECEIPTS_BUCKET);
                const path = `gastos/${expense.id}/${crypto.randomUUID()}.${extension}`;
                const { error } = await bucket.upload(path, file, { contentType: file.type });
                if (error) throw error;

                try {
                    await updateRow(db, 'accounting_expenses', expense.id, { receipt_url: path });
                } catch (updateError) {
                    await bucket.remove([path]);
                    throw updateError;
                }
                if (expense.receipt_url) await bucket.remove([expense.receipt_url]);
                return true;
            },
            success: 'Comprobante guardado',
            failure: 'No se pudo guardar el comprobante',
            refreshes: ['expenses'],
        })),
        openReceipt: async (path: string) => {
            // La ventana se abre en el clic: después de esperar, el navegador la bloquea.
            const tab = window.open('', '_blank');
            const { data: signed, error } = await createClient().storage.from(RECEIPTS_BUCKET).createSignedUrl(path, 300);
            if (error || !signed) {
                tab?.close();
                toast({ title: 'No se pudo abrir el comprobante', description: describeError(error), variant: 'error' });
                return;
            }
            if (tab) {
                tab.opener = null;
                tab.location.href = signed.signedUrl;
            } else {
                window.location.assign(signed.signedUrl);
            }
        },

        // ---------- Cuentas ----------
        createAccount: (account: AccountInsert) => mutate({
            run: (db) => insertRow<Account>(db, 'accounting_accounts', account),
            success: 'Cuenta creada',
            failure: 'No se pudo crear la cuenta',
            refreshes: ['accounts'],
        }),
        updateAccount: async (id: string, updates: AccountUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_accounts', id, updates),
            success: 'Cuenta guardada',
            failure: 'No se pudo guardar la cuenta',
            refreshes: ['accounts'],
        })),
        createTransfer: (transfer: AccountTransferInsert) => mutate({
            run: (db) => insertRow<AccountTransfer>(db, 'accounting_transfers', transfer),
            success: 'Transferencia registrada',
            failure: 'No se pudo registrar la transferencia',
            refreshes: ['accounts', 'monthlyChart'],
        }),
        createBalanceAdjustment: async (adjustment: BalanceAdjustmentInsert) => Boolean(await mutate({
            run: async (db) => {
                // El ajuste es una diferencia: si alguien cargó un movimiento mientras
                // la ventana estaba abierta, aplicarla dejaría mal el saldo.
                const account = (await fetchAccountRows()).find((item) => item.id === adjustment.account_id);
                if (!account) throw new UserError(NOT_FOUND);
                if (account.current_balance !== normalizeMoney(adjustment.previous_balance)) {
                    throw new UserError('El saldo de la cuenta cambió mientras hacías el arqueo. Revisá la diferencia y confirmá de nuevo.');
                }
                const { error } = await db.from('accounting_balance_adjustments').insert(adjustment);
                if (error) throw error;
                return true;
            },
            success: 'Arqueo registrado',
            failure: 'No se pudo registrar el arqueo',
            refreshes: ['accounts', 'monthlyChart'],
        })),
        /** null cuando no se pudieron cargar (el motivo ya se avisó). */
        fetchAccountMovements: async (accountId: string, limit: number = 20): Promise<AccountMovement[] | null> => {
            try {
                return (await rpc<AccountMovement[] | null>('get_account_movements', {
                    p_account_id: accountId, p_limit: limit,
                })) || [];
            } catch (error) {
                toast({ title: 'No se pudieron cargar los movimientos', description: describeError(error), variant: 'error' });
                return null;
            }
        },

        // ---------- Futuras inversiones ----------
        createInvestment: (investment: FutureInvestmentInsert) => mutate({
            run: (db) => insertRow<FutureInvestment>(db, 'accounting_future_investments', investment),
            success: 'Inversión agregada',
            failure: 'No se pudo agregar la inversión',
            refreshes: ['investments'],
        }),
        updateInvestment: async (id: string, updates: FutureInvestmentUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_future_investments', id, updates),
            success: 'Inversión guardada',
            failure: 'No se pudo guardar la inversión',
            refreshes: ['investments'],
        })),
        deleteInvestment: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_future_investments', id),
            success: 'Inversión eliminada',
            failure: 'No se pudo eliminar la inversión',
            refreshes: ['investments'],
        })),
        markInvestmentAsPurchased: async (id: string) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_future_investments', id, {
                is_purchased: true,
                purchased_at: new Date().toISOString(),
            }),
            success: 'Inversión marcada como comprada',
            failure: 'No se pudo marcar como comprada',
            refreshes: ['investments'],
        })),

        // ---------- Aportes de socios ----------
        createContribution: (contribution: PartnerContributionInsert) => mutate({
            run: (db) => insertRow<PartnerContribution>(db, 'accounting_partner_contributions', contribution),
            success: 'Aporte registrado',
            failure: 'No se pudo registrar el aporte',
            refreshes: AFTER_CONTRIBUTION,
        }),
        updateContribution: async (id: string, updates: PartnerContributionUpdate) => Boolean(await mutate({
            run: (db) => updateRow(db, 'accounting_partner_contributions', id, updates),
            success: 'Aporte guardado',
            failure: 'No se pudo guardar el aporte',
            refreshes: AFTER_CONTRIBUTION,
        })),
        deleteContribution: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_partner_contributions', id),
            success: 'Aporte eliminado',
            failure: 'No se pudo eliminar el aporte',
            refreshes: AFTER_CONTRIBUTION,
        })),
        createRepayment: (repayment: ContributionRepaymentInsert) => mutate({
            run: (db) => insertRow<ContributionRepayment>(db, 'accounting_contribution_repayments', repayment),
            success: 'Devolución registrada',
            failure: 'No se pudo registrar la devolución',
            refreshes: AFTER_CONTRIBUTION,
        }),
        deleteRepayment: async (id: string) => Boolean(await mutate({
            run: (db) => deleteRow(db, 'accounting_contribution_repayments', id),
            success: 'Devolución eliminada',
            failure: 'No se pudo eliminar la devolución',
            refreshes: AFTER_CONTRIBUTION,
        })),
        /** null cuando no se pudieron cargar (el motivo ya se avisó). */
        fetchContributionRepayments: async (contributionId: string): Promise<ContributionRepayment[] | null> => {
            try {
                return (await rpc<ContributionRepayment[] | null>('get_contribution_repayments', {
                    p_contribution_id: contributionId,
                })) || [];
            } catch (error) {
                toast({ title: 'No se pudieron cargar las devoluciones', description: describeError(error), variant: 'error' });
                return null;
            }
        },
    }), [mutate, toast]);

    /** Primera carga: después se actualiza sin desmontar lo que está en pantalla. */
    const isLoading = (key: AccountingDataset) => !ready[key] && !loadErrors[key];

    return {
        ...data,
        ...actions,
        ready,
        fetching,
        loadErrors,
        isLoading,
        load,
        ensure,
        refresh,
        refreshAfterExpense: useCallback(() => refresh([...AFTER_EXPENSE, 'counterparties']), [refresh]),
    };
}
