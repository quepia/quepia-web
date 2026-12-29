'use server'

import { createAdminClient } from '@/lib/sistema/supabase/admin'
import { notifyClientAssetStatus, notifyClientFeedback } from '@/lib/sistema/actions/notifications'

/** `stale`: lo que el cliente tenía a la vista ya no es lo vigente y hay que releerlo. */
export interface ClientPortalResult {
    success: boolean
    error?: string
    stale?: boolean
    id?: string
}

type RpcResult = { success?: boolean; changed?: boolean; error?: string; stale?: boolean; id?: string } | null

const UNEXPECTED = 'No pudimos guardar el cambio. Probá de nuevo en un momento.'

function toResult(data: RpcResult, error: { message: string } | null, context: string): ClientPortalResult {
    if (error) {
        console.error(`[ClientPortal] ${context}:`, error.message)
        return { success: false, error: UNEXPECTED }
    }
    if (!data?.success) return { success: false, error: data?.error || UNEXPECTED, stale: data?.stale }
    return { success: true, id: data.id }
}

export async function decideClientAsset(params: {
    token: string
    assetId: string
    versionId: string
    status: 'approved_final' | 'changes_requested'
    expectedStatus: string
}): Promise<ClientPortalResult> {
    const { data, error } = await createAdminClient().rpc('client_decide_asset', {
        p_token: params.token,
        p_asset_id: params.assetId,
        p_version_id: params.versionId,
        p_status: params.status,
        p_expected_status: params.expectedStatus,
    })
    const result = toResult(data as RpcResult, error, 'decidir')
    // Se avisa solo si hubo una transición. Si el aviso falla, la decisión ya quedó guardada.
    if (result.success && (data as RpcResult)?.changed) {
        await notifyClientAssetStatus(params.token, params.assetId, params.status)
    }
    return result
}

export async function rateClientAsset(params: {
    token: string
    assetId: string
    versionId: string
    rating: number
}): Promise<ClientPortalResult> {
    const { data, error } = await createAdminClient().rpc('client_rate_asset', {
        p_token: params.token,
        p_asset_id: params.assetId,
        p_version_id: params.versionId,
        p_rating: params.rating,
    })
    return toResult(data as RpcResult, error, 'calificar')
}

export async function addClientAnnotation(params: {
    token: string
    versionId: string
    content: string
    x: number
    y: number
    feedbackType: string
    authorName: string
}): Promise<ClientPortalResult> {
    const { data, error } = await createAdminClient().rpc('public_add_asset_annotation', {
        token: params.token,
        asset_version_id: params.versionId,
        content: params.content,
        x_percent: params.x,
        y_percent: params.y,
        feedback_type: params.feedbackType,
        author_name: params.authorName,
    })
    const result = toResult(data as RpcResult, error, 'comentar')
    if (result.success) {
        await notifyClientFeedback(params.token, params.versionId, params.content, params.authorName)
    }
    return result
}
