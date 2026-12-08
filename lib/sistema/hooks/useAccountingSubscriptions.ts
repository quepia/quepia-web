import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import type {
    ConfirmSubscriptionChargeInput,
    SubscriptionInsert,
    SubscriptionUpdate,
    SubscriptionsOverview,
} from '@/types/accounting';

interface RpcEnvelope {
    ok: boolean;
    data?: unknown;
    error?: { code: string; message: string } | null;
}

const CONFIRM_ERRORS: Record<string, string> = {
    already_confirmed: 'Ese período ya tiene el débito confirmado.',
    invalid_period: 'La fecha del período no corresponde a esta suscripción.',
    invalid_account: 'La cuenta tiene que estar activa y en la moneda de la suscripción.',
    subscription_cancelled: 'La suscripción está cancelada. Reactivala antes de confirmar débitos.',
    invalid_amount: 'El monto tiene que ser mayor a cero.',
};

function errorMessage(err: unknown, fallback: string): string {
    if (err && typeof err === 'object' && 'message' in err) {
        const message = String((err as { message: unknown }).message);
        if (message.includes('accounting_subscriptions_live_name_idx')) {
            return 'Ya hay una suscripción activa con ese nombre.';
        }
        if (message) return message;
    }
    return fallback;
}

/** Suscripciones de Quepia y plan de compra de moneda (solo administradores). */
export function useAccountingSubscriptions() {
    const [overview, setOverview] = useState<SubscriptionsOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchOverview = useCallback(async () => {
        try {
            setLoading(true);
            const supabase = createClient();
            const { data, error: rpcError } = await supabase.rpc('get_accounting_subscriptions_overview', {
                p_horizon_days: 31,
                p_buffer_usd: 5,
            });
            if (rpcError) throw rpcError;
            setOverview(data as SubscriptionsOverview);
            setError(null);
        } catch (err) {
            console.error('Error fetching subscriptions:', err);
            setError(errorMessage(err, 'No se pudieron cargar las suscripciones'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchOverview();
    }, [fetchOverview]);

    const createSubscription = async (subscription: SubscriptionInsert): Promise<string | null> => {
        const supabase = createClient();
        const { error: insertError } = await supabase.from('accounting_subscriptions').insert(subscription);
        if (insertError) {
            return errorMessage(insertError, 'No se pudo crear la suscripción');
        }
        await fetchOverview();
        return null;
    };

    const updateSubscription = async (id: string, updates: SubscriptionUpdate): Promise<string | null> => {
        const supabase = createClient();
        const { error: updateError } = await supabase.from('accounting_subscriptions').update(updates).eq('id', id);
        if (updateError) {
            return errorMessage(updateError, 'No se pudo guardar la suscripción');
        }
        await fetchOverview();
        return null;
    };

    const deleteSubscription = async (id: string): Promise<string | null> => {
        const supabase = createClient();
        const { error: deleteError } = await supabase.from('accounting_subscriptions').delete().eq('id', id);
        if (deleteError) {
            return errorMessage(deleteError, 'No se pudo eliminar la suscripción');
        }
        await fetchOverview();
        return null;
    };

    /** Crea el gasto del débito. Devuelve un mensaje de error o null si salió bien. */
    const confirmCharge = async (input: ConfirmSubscriptionChargeInput): Promise<string | null> => {
        const supabase = createClient();
        const { data, error: rpcError } = await supabase.rpc('accounting_confirm_subscription_charge', {
            p_subscription_id: input.subscriptionId,
            p_charge_date: input.chargeDate,
            p_amount: input.amount,
            p_account_id: input.accountId,
            p_period: input.period,
            p_update_amount: input.updateAmount,
            p_notes: input.notes,
        });
        if (rpcError) {
            return errorMessage(rpcError, 'No se pudo confirmar el débito');
        }
        const envelope = data as RpcEnvelope;
        if (!envelope?.ok) {
            const code = envelope?.error?.code ?? '';
            return CONFIRM_ERRORS[code] ?? envelope?.error?.message ?? 'No se pudo confirmar el débito';
        }
        await fetchOverview();
        return null;
    };

    return {
        overview,
        loading,
        error,
        fetchOverview,
        createSubscription,
        updateSubscription,
        deleteSubscription,
        confirmCharge,
    };
}
