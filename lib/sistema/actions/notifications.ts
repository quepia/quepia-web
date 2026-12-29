'use server'

import { createAdminClient } from '@/lib/sistema/supabase/admin'
import { notifyUser } from '@/lib/sistema/notifications'
import { sendEmail } from '@/lib/sistema/email-service'
import { planDeliveries, versionsFullyDelivered, type DeliveryRecord } from '@/lib/sistema/delivery-plan'
import { createClientDirectLink, getClientBaseUrl } from '@/lib/sistema/auth/client-session'
import { resolveClientAssetToken } from '@/lib/sistema/auth/client-token'
import { requireProjectAccess, requireSistemaUser, requireSystem, requireTaskAssets, requireUserOrSystem } from '@/lib/sistema/auth/require-user'
import {
    sendTelegramAssetDelivery,
    sendTelegramTaskSummary,
    sendTelegramTextNotice,
    type TelegramSentMessageRecord,
} from '@/lib/sistema/telegram-service'
import { backupNotifiedAssetsToDrive } from '@/lib/sistema/google-drive-backup'
import type { ClientNotificationSchedule } from '@/types/sistema'

type NotificationType = 'mention' | 'assignment' | 'approval_request' | 'status_change' | 'comment' | 'system'

interface SendNotificationParams {
    userId: string
    actorId?: string
    type: NotificationType
    title: string
    content?: string
    link?: string
    data?: Record<string, unknown>
}

interface NotifyTaskAssignmentParams {
    userId: string
    taskId: string
    taskTitle: string
    projectId?: string | null
    projectName?: string | null
    actorId?: string
    source?: 'app' | 'telegram' | 'system'
}

interface ExternalTaskCommentParams {
    taskId?: string | null
    assetId?: string | null
    assetVersionId?: string | null
    authorName: string
    content: string
    source: 'asset_feedback' | 'asset_status' | 'telegram_feedback'
    isClient?: boolean
}

interface PersistTelegramMessageLinksParams {
    projectId: string
    taskId: string
    actorUserId: string
    headline?: string
    messages: TelegramSentMessageRecord[]
}

async function mirrorExternalCommentIntoTask(
    supabase: ReturnType<typeof createAdminClient>,
    params: ExternalTaskCommentParams
): Promise<string | null> {
    if (!params.taskId) return null

    const { data, error } = await supabase
        .from('sistema_comments')
        .insert({
            task_id: params.taskId,
            user_id: null,
            author_name: params.authorName,
            is_client: params.isClient ?? true,
            source: params.source,
            asset_id: params.assetId || null,
            asset_version_id: params.assetVersionId || null,
            contenido: params.content,
        })
        .select('id')
        .single()

    if (error) {
        console.error('Error mirroring external comment into task:', error)
        return null
    }

    return data?.id || null
}

async function getProjectNotificationRecipients(
    supabase: ReturnType<typeof createAdminClient>,
    projectId: string
) {
    const { data: members } = await supabase
        .from('sistema_project_members')
        .select('user_id')
        .eq('project_id', projectId)

    const { data: admins } = await supabase
        .from('sistema_users')
        .select('id')
        .eq('role', 'admin')

    return Array.from(
        new Set([
            ...(members?.map((member) => member.user_id) || []),
            ...(admins?.map((admin) => admin.id) || []),
        ].filter((value): value is string => Boolean(value)))
    )
}

async function persistTelegramMessageLinks(
    supabase: ReturnType<typeof createAdminClient>,
    params: PersistTelegramMessageLinksParams
) {
    const uniqueMessages = Array.from(
        new Map(
            (params.messages || []).map((message) => [
                `${message.chatId}:${message.messageId}`,
                message,
            ])
        ).values()
    )

    if (uniqueMessages.length === 0) {
        return { success: true as const }
    }

    const { error } = await supabase
        .from('sistema_telegram_message_links')
        .upsert(
            uniqueMessages.map((message) => ({
                chat_id: message.chatId,
                message_id: message.messageId,
                telegram_method: message.method,
                message_scope: message.scope,
                project_id: params.projectId,
                task_id: params.taskId,
                asset_id: message.assetId || null,
                asset_version_id: message.assetVersionId || null,
                actor_user_id: params.actorUserId,
                headline: params.headline || null,
            })),
            { onConflict: 'chat_id,message_id' }
        )

    if (error) {
        console.error('Error persisting Telegram message links:', error)
        return { success: false as const, error: error.message }
    }

    return { success: true as const }
}

export async function sendNotification(params: SendNotificationParams) {
    try {
        const { server: supabase, userId: actorId } = await requireSistemaUser()

        // Retrieve the user to verify existence (and optionally their settings, though notifyUser handles checks)
        const { data: user, error } = await supabase
            .from('sistema_users')
            .select('id')
            .eq('id', params.userId)
            .single()

        if (error || !user) {
            console.error('User not found for notification:', params.userId)
            return { success: false, error: 'User not found' }
        }

        // Call the internal notification logic
        await notifyUser({
            userId: params.userId,
            actorId,
            type: params.type,
            title: params.title,
            content: params.content,
            link: params.link,
            data: params.data,
        })

        return { success: true }
    } catch (error) {
        console.error('Error sending notification:', error)
        return { success: false, error: 'Internal server error' }
    }
}

export async function notifyTaskAssignment(params: NotifyTaskAssignmentParams) {
    try {
        const session = await requireUserOrSystem()
        if (session) params = { ...params, actorId: session.userId }

        if (!params.userId || !params.taskId || !params.taskTitle) {
            return { success: false, error: 'Missing required task assignment fields' }
        }

        if (params.actorId && params.actorId === params.userId) {
            return { success: true, skipped: true }
        }

        const projectLabel = params.projectName ? ` en el proyecto ${params.projectName}` : ''
        const sourceLabel = params.source === 'telegram'
            ? ' La tarea fue asignada desde Telegram.'
            : ''

        await notifyUser({
            userId: params.userId,
            actorId: params.actorId,
            type: 'assignment',
            title: `Nueva tarea asignada: ${params.taskTitle}`,
            content: `Te asignaron la tarea "${params.taskTitle}"${projectLabel}.${sourceLabel}`,
            link: `/sistema?taskId=${params.taskId}`,
            data: {
                taskId: params.taskId,
                projectId: params.projectId || null,
                source: params.source || 'app',
            }
        })

        return { success: true }
    } catch (error) {
        console.error('Error notifying task assignment:', error)
        return { success: false, error: 'Internal server error' }
    }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- el autor sale de la sesión; el parámetro queda por compatibilidad
export async function notifyTaskComment(taskId: string, content: string, _authorId?: string) {
    try {
        const { server: supabase, userId: authorId } = await requireSistemaUser()

        // Get task details and project members
        const { data: task } = await supabase
            .from('sistema_tasks')
            .select(`
        *,
        project:sistema_projects(nombre, id),
        assignee:sistema_users(id)
      `)
            .eq('id', taskId)
            .single()

        if (!task) return { success: false, error: 'Task not found' }

        // Notify assignee if distinct from author
        if (task.assignee?.id && task.assignee.id !== authorId) {
            await notifyUser({
                userId: task.assignee.id,
                actorId: authorId,
                type: 'comment',
                title: `Nuevo comentario en: ${task.titulo}`,
                content: content,
                link: `/sistema?taskId=${taskId}`,
                data: { taskId, projectId: task.project_id }
            })
        }

        return { success: true }
    } catch (error) {
        console.error('Error notifying task comment:', error)
        return { success: false, error: 'Internal server error' }
    }
}

export async function notifyClientFeedback(token: string, assetVersionId: string, content: string, authorName: string) {
    try {
        const supabase = createAdminClient()

        const clientAccess = await resolveClientAssetToken(token)

        if (!clientAccess) return { success: false, error: 'Invalid token' }

        // 2. Get Asset info
        const { data: version } = await supabase
            .from('sistema_asset_versions')
            .select(`
            *,
            asset:sistema_assets!inner(nombre, id, task_id, project_id)
        `)
            .eq('id', assetVersionId)
            .eq('asset.project_id', clientAccess.project_id)
            .maybeSingle()

        if (!version || version.asset?.project_id !== clientAccess.project_id) {
            return { success: false, error: 'Asset not found' }
        }

        const taskCommentContent = `Feedback en "${version.asset?.nombre || 'Asset'}": ${content}`
        await mirrorExternalCommentIntoTask(supabase, {
            taskId: version.asset?.task_id,
            assetId: version.asset?.id,
            assetVersionId,
            authorName,
            content: taskCommentContent,
            source: 'asset_feedback',
        })

        const uniqueRecipients = await getProjectNotificationRecipients(supabase, clientAccess.project_id)

        // Send notifications
        await Promise.all(uniqueRecipients.map(userId =>
            notifyUser({
                userId,
                type: 'comment',
                title: `Feedback del Cliente: ${authorName}`,
                content: `Nuevo comentario en "${version.asset?.nombre || 'Asset'}": ${content}`,
                link: version.asset?.task_id ? `/sistema?taskId=${version.asset.task_id}` : `/sistema`,
                data: {
                    projectId: clientAccess.project_id,
                    assetId: version.asset?.id,
                    assetVersionId,
                    taskId: version.asset?.task_id,
                }
            })
        ))

        return { success: true }
    } catch (error) {
        console.error('Error notifying client feedback:', error)
        return { success: false, error: 'Internal server error' }
    }
}

export async function notifyTelegramReplyFeedback(params: {
    chatId: string
    replyToMessageId: string
    authorName: string
    content: string
}) {
    try {
        requireSystem()
        const trimmedContent = params.content.trim()
        if (!trimmedContent) {
            return { success: false, ignored: true, error: 'Empty Telegram reply content.' }
        }

        const supabase = createAdminClient()

        const { data: telegramMessage, error: telegramMessageError } = await supabase
            .from('sistema_telegram_message_links')
            .select('id, project_id, task_id, asset_id, asset_version_id, message_scope')
            .eq('chat_id', params.chatId)
            .eq('message_id', params.replyToMessageId)
            .single()

        if (telegramMessageError || !telegramMessage) {
            return { success: false, ignored: true, error: 'Telegram reply is not linked to a known asset.' }
        }

        let commentId: string | null = null
        let notificationTitle = 'Feedback por Telegram'
        const notificationContent = `${params.authorName} respondio por Telegram: ${trimmedContent}`
        let taskLink = telegramMessage.task_id ? `/sistema?taskId=${telegramMessage.task_id}` : '/sistema'

        if (telegramMessage.message_scope === 'task_summary' || !telegramMessage.asset_version_id) {
            const taskResult = telegramMessage.task_id
                ? await supabase
                    .from('sistema_tasks')
                    .select('titulo')
                    .eq('id', telegramMessage.task_id)
                    .single()
                : { data: null, error: null }

            commentId = await mirrorExternalCommentIntoTask(supabase, {
                taskId: telegramMessage.task_id,
                authorName: params.authorName,
                content: trimmedContent,
                source: 'telegram_feedback',
                isClient: false,
            })

            notificationTitle = `Feedback por Telegram: ${taskResult.data?.titulo || 'Tarea'}`
        } else {
            const { data: version, error: versionError } = await supabase
                .from('sistema_asset_versions')
                .select(`
                    id,
                    version_number,
                    asset:sistema_assets(id, nombre, task_id)
                `)
                .eq('id', telegramMessage.asset_version_id)
                .single()

            if (versionError || !version) {
                return { success: false, error: 'Asset version not found for Telegram reply.' }
            }

            const linkedAsset = Array.isArray(version.asset)
                ? version.asset[0]
                : version.asset

            commentId = await mirrorExternalCommentIntoTask(supabase, {
                taskId: telegramMessage.task_id || linkedAsset?.task_id,
                assetId: telegramMessage.asset_id || linkedAsset?.id,
                assetVersionId: telegramMessage.asset_version_id,
                authorName: params.authorName,
                content: trimmedContent,
                source: 'telegram_feedback',
                isClient: false,
            })

            notificationTitle = `Feedback por Telegram: ${linkedAsset?.nombre || 'Asset'} · v${version.version_number}`
            taskLink = telegramMessage.task_id || linkedAsset?.task_id
                ? `/sistema?taskId=${telegramMessage.task_id || linkedAsset?.task_id}`
                : '/sistema'
        }

        if (!commentId) {
            return { success: false, error: 'Could not persist Telegram feedback comment.' }
        }

        const uniqueRecipients = await getProjectNotificationRecipients(supabase, telegramMessage.project_id)

        await Promise.all(uniqueRecipients.map((userId) =>
            notifyUser({
                userId,
                type: 'comment',
                title: notificationTitle,
                content: notificationContent,
                link: taskLink,
                data: {
                    projectId: telegramMessage.project_id,
                    assetId: telegramMessage.asset_id,
                    assetVersionId: telegramMessage.asset_version_id,
                    taskId: telegramMessage.task_id,
                    source: 'telegram_feedback',
                    channel: 'telegram',
                }
            })
        ))

        return {
            success: true,
            commentId,
            linkedMessageId: telegramMessage.id,
            taskId: telegramMessage.task_id,
        }
    } catch (error) {
        console.error('Error notifying Telegram reply feedback:', error)
        return { success: false, error: 'Internal server error' }
    }
}

export async function notifyClientAssetStatus(token: string, assetId: string, status: string) {
    try {
        const supabase = createAdminClient()

        const clientAccess = await resolveClientAssetToken(token)

        if (!clientAccess) return { success: false, error: 'Invalid token' }

        const { data: asset } = await supabase
            .from('sistema_assets')
            .select('id, nombre, task_id')
            .eq('id', assetId)
            .eq('project_id', clientAccess.project_id)
            .maybeSingle()

        if (!asset) return { success: false, error: 'Asset not found' }

        const recipientIds = await getProjectNotificationRecipients(supabase, clientAccess.project_id)

        const statusLabel = status === 'approved_final'
            ? 'Aprobado'
            : status === 'changes_requested'
                ? 'Cambios solicitados'
                : 'Estado actualizado'

        if (asset.task_id) {
            await mirrorExternalCommentIntoTask(supabase, {
                taskId: asset.task_id,
                assetId: asset.id,
                authorName: clientAccess.nombre || 'Cliente',
                content: `Marcó el asset "${asset.nombre}" como ${statusLabel.toLowerCase()}.`,
                source: 'asset_status',
            })
        }

        await Promise.all(recipientIds.map(userId =>
            notifyUser({
                userId,
                type: 'status_change',
                title: `Cliente: ${statusLabel}`,
                content: `${clientAccess?.nombre || 'Cliente'} marcó "${asset.nombre}" como ${statusLabel.toLowerCase()}.`,
                link: `/sistema?taskId=${asset.task_id}`,
                data: { projectId: clientAccess.project_id, assetId: asset.id, taskId: asset.task_id, status }
            })
        ))

        return { success: true }
    } catch (error) {
        console.error('Error notifying asset status:', error)
        return { success: false, error: 'Internal server error' }
    }
}

type AssetDeliveryNotificationMode = 'new_asset' | 'new_version' | 'mixed' | 'manual'

interface NotifyClientAssetDeliveryBatchParams {
    projectId: string
    taskId: string
    actorUserId: string
    uploadedAssetIds: string[]
    mode: AssetDeliveryNotificationMode
}

interface NotifyClientAssetDeliveryBatchResult {
    success: boolean
    sent: number
    failed: number
    skipped: number
    pending_assets: number
    telegram_sent: number
    telegram_link_fallbacks: number
    telegram_failed: number
    drive_backup_created: number
    drive_backup_failed: number
    drive_month_folder_link: string | null
    errors: string[]
}

interface SendTaskAssetsToTelegramParams {
    projectId: string
    taskId: string
    actorUserId: string
    assetIds: string[]
    /** Versiones elegidas al programar: si cambiaron, no se envía. */
    expectedVersionIds?: string[] | null
}

interface SendTaskAssetsToTelegramResult {
    success: boolean
    total: number
    sent: number
    link_fallbacks: number
    failed: number
    errors: string[]
}

interface ScheduleClientTelegramNotificationParams {
    projectId: string
    taskId: string
    actorUserId: string
    assetIds: string[]
    scheduledAt: string
}

interface ScheduleClientTelegramNotificationResult {
    success: boolean
    schedule?: ClientNotificationSchedule
    error?: string
}

interface GetTaskClientNotificationSchedulesParams {
    taskId: string
    limit?: number
}

interface GetTaskClientNotificationSchedulesResult {
    success: boolean
    schedules: ClientNotificationSchedule[]
    error?: string
}

interface CancelClientTelegramNotificationParams {
    scheduleId: string
    actorUserId: string
}

interface ProcessDueScheduledClientNotificationsParams {
    limit?: number
    now?: string
}

interface ProcessDueScheduledClientNotificationsResult {
    success: boolean
    processed: number
    sent: number
    failed: number
    skipped: number
    errors: string[]
}

const STALE_PROCESSING_MS = 30 * 60_000
const QUEUE_BUDGET_MS = 40_000

function isValidEmail(value: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

export async function notifyClientAssetDeliveryBatch(
    params: NotifyClientAssetDeliveryBatchParams
): Promise<NotifyClientAssetDeliveryBatchResult> {
    const { projectId, taskId, uploadedAssetIds, mode } = params
    let actorUserId = params.actorUserId
    const errors: string[] = []
    let sent = 0
    let failed = 0
    let skipped = 0
    let pendingAssets = 0
    let telegramSent = 0
    const telegramLinkFallbacks = 0
    let telegramFailed = 0
    let driveBackupCreated = 0
    let driveBackupFailed = 0
    let driveMonthFolderLink: string | null = null

    try {
        const supabase = createAdminClient()
        const uniqueAssetIds = Array.from(new Set((uploadedAssetIds || []).filter(Boolean)))
        const session = await requireSistemaUser()
        actorUserId = session.userId
        await requireProjectAccess(session, projectId, 'write')
        await requireTaskAssets(projectId, taskId, uniqueAssetIds)

        if (!projectId || !taskId || uniqueAssetIds.length === 0) {
            return {
                success: false,
                sent,
                failed,
                skipped,
                pending_assets: pendingAssets,
                telegram_sent: telegramSent,
                telegram_link_fallbacks: telegramLinkFallbacks,
                telegram_failed: telegramFailed,
                drive_backup_created: driveBackupCreated,
                drive_backup_failed: driveBackupFailed,
                drive_month_folder_link: driveMonthFolderLink,
                errors: ["Missing required payload for delivery notification batch."],
            }
        }

        const [projectResult, taskResult, actorResult, accessesResult, assetsResult, versionsResult] = await Promise.all([
            supabase.from('sistema_projects').select('nombre').eq('id', projectId).single(),
            supabase.from('sistema_tasks').select('titulo').eq('id', taskId).eq('project_id', projectId).single(),
            supabase.from('sistema_users').select('nombre').eq('id', actorUserId).single(),
            supabase
                .from('sistema_client_access')
                .select('id, nombre, email, delivery_email, notify_asset_delivery, can_view_tasks, expires_at')
                .eq('project_id', projectId)
                .eq('notify_asset_delivery', true)
                .eq('can_view_tasks', true),
            supabase
                .from('sistema_assets')
                .select('id, nombre, asset_type, group_id, group_order, access_revoked, is_reference, current_version')
                .eq('project_id', projectId)
                .eq('task_id', taskId)
                .in('id', uniqueAssetIds),
            supabase
                .from('sistema_asset_versions')
                .select('id, asset_id, version_number, file_url, storage_path, file_type, file_size, original_filename, created_at, notified_at')
                .in('asset_id', uniqueAssetIds)
                .order('version_number', { ascending: false })
                .order('created_at', { ascending: false }),
        ])

        const projectName = projectResult.data?.nombre || 'Proyecto'
        const taskTitle = taskResult.data?.titulo || 'Tarea'
        const actorName = actorResult.data?.nombre || 'Equipo Quepia'
        const assets = assetsResult.data || []
        const versions = versionsResult.data || []

        // Una consulta que falla no puede leerse como «no hay nada para avisar».
        const readError = taskResult.error || accessesResult.error || assetsResult.error || versionsResult.error
        if (readError) throw new Error(`No se pudo leer la entrega: ${readError.message}`)

        const accesses = accessesResult.data || []
        const currentVersionByAssetId = new Map(assets.map((asset) => [
            asset.id,
            versions.find((version) => version.asset_id === asset.id && version.version_number === asset.current_version),
        ]))

        const pendingAssetsForDelivery = assets
            .filter((asset) => !asset.access_revoked && !asset.is_reference)
            .map((asset) => {
                const latestVersion = currentVersionByAssetId.get(asset.id)
                if (!latestVersion) return null
                if (latestVersion.notified_at) return null

                return {
                    assetId: asset.id,
                    assetVersionId: latestVersion.id,
                    assetName: asset.nombre,
                    assetType: asset.asset_type,
                    groupId: asset.group_id || null,
                    groupOrder: asset.group_order ?? null,
                    versionId: latestVersion.id,
                    versionNumber: latestVersion.version_number,
                    fileUrl: latestVersion.file_url,
                    storagePath: latestVersion.storage_path || null,
                    fileType: latestVersion.file_type || null,
                    fileSize: latestVersion.file_size || null,
                    originalFilename: latestVersion.original_filename || null,
                }
            })
            .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))

        pendingAssets = pendingAssetsForDelivery.length

        if (pendingAssets === 0) {
            return {
                success: true,
                sent,
                failed,
                skipped,
                pending_assets: pendingAssets,
                telegram_sent: telegramSent,
                telegram_link_fallbacks: telegramLinkFallbacks,
                telegram_failed: telegramFailed,
                drive_backup_created: driveBackupCreated,
                drive_backup_failed: driveBackupFailed,
                drive_month_folder_link: driveMonthFolderLink,
                errors,
            }
        }

        if (accesses.length === 0) {
            return {
                success: true,
                sent,
                failed,
                skipped,
                pending_assets: pendingAssets,
                telegram_sent: telegramSent,
                telegram_link_fallbacks: telegramLinkFallbacks,
                telegram_failed: telegramFailed,
                drive_backup_created: driveBackupCreated,
                drive_backup_failed: driveBackupFailed,
                drive_month_folder_link: driveMonthFolderLink,
                errors,
            }
        }

        const modeLabel = mode === 'new_version'
            ? 'nueva versión'
            : mode === 'manual'
                ? 'entregables listos para revisar'
                : mode === 'mixed'
                ? 'nuevas entregas'
                : 'nuevos entregables'

        const baseUrl = getClientBaseUrl()

        const pendingVersionIds = pendingAssetsForDelivery.map((asset) => asset.versionId)
        const recipients: { access: typeof accesses[number]; email: string }[] = []
        for (const access of accesses) {
            if (access.expires_at && new Date(access.expires_at) <= new Date()) {
                skipped += 1
                errors.push(`${access.nombre || 'Un acceso'}: el acceso está vencido.`)
                continue
            }
            const email = (access.delivery_email || access.email || '').trim()
            if (!isValidEmail(email)) {
                skipped += 1
                errors.push(`${access.nombre || 'Un acceso'}: no tiene un email de entrega válido.`)
                continue
            }
            recipients.push({ access, email })
        }

        const { data: previousDeliveries, error: deliveriesError } = await supabase
            .from('sistema_asset_deliveries')
            .select('asset_version_id, client_access_id, status, updated_at')
            .in('asset_version_id', pendingVersionIds)
        if (deliveriesError) throw new Error(`No se pudo consultar el registro de entregas: ${deliveriesError.message}`)

        // Solo a quien le falta: un reintento no repite el correo a quien ya lo recibió.
        const records: DeliveryRecord[] = [...(previousDeliveries || [])]
        const plan = planDeliveries(pendingVersionIds, recipients.map(({ access }) => access.id), records)

        const recordDelivery = async (accessId: string, email: string, versionIds: string[], status: DeliveryRecord['status'], error?: string) => {
            const updatedAt = new Date().toISOString()
            const { error: saveError } = await supabase.from('sistema_asset_deliveries').upsert(
                versionIds.map((versionId) => ({
                    asset_version_id: versionId,
                    client_access_id: accessId,
                    channel: 'email',
                    status,
                    recipient: email,
                    error: error?.slice(0, 1000) || null,
                    created_by: actorUserId,
                    updated_at: updatedAt,
                })),
                { onConflict: 'asset_version_id,client_access_id,channel' }
            )
            if (saveError) throw new Error(`No se pudo registrar la entrega: ${saveError.message}`)
            for (const versionId of versionIds) {
                records.push({ asset_version_id: versionId, client_access_id: accessId, status, updated_at: updatedAt })
            }
        }

        for (const { access, email: recipientEmail } of recipients) {
            const delivery = plan.find((item) => item.accessId === access.id)
            if (!delivery) continue

            let emailSent = false
            try {
                // Queda registrado antes de enviar: si algo se corta, no sale dos veces seguidas.
                await recordDelivery(access.id, recipientEmail, delivery.versionIds, 'sending')
                const count = delivery.versionIds.length
                const directLink = await createClientDirectLink({
                    clientAccessId: access.id,
                    ttlDays: 30,
                    baseUrl,
                })

                const countLabel = `${count} entregable${count === 1 ? '' : 's'}`
                const contentLines = [
                    `Ya tenés ${countLabel} disponible${count === 1 ? '' : 's'} en "${taskTitle}".`,
                    `Proyecto: ${projectName}.`,
                ]

                if (mode === 'manual') {
                    contentLines.push(`Estado: ${modeLabel}.`)
                    contentLines.push(`Notificado por: ${actorName}.`)
                } else {
                    contentLines.push(`Tipo de carga: ${modeLabel}.`)
                    contentLines.push(`Subido por: ${actorName}.`)
                }

                contentLines.push('', 'El acceso directo es válido por 30 días.')

                const content = contentLines.join('\n')

                const result = await sendEmail({
                    type: 'general_notification',
                    to: recipientEmail,
                    data: {
                        recipientName: access.nombre || 'Cliente',
                        title: mode === 'manual' ? 'Entregables listos para revisar' : 'Nuevos entregables disponibles',
                        content,
                        actionUrl: directLink.link,
                        actionText: 'Abrir Entregables',
                    },
                })

                if (!result.success) throw new Error(result.error || 'el servicio de correo lo rechazó')

                emailSent = true
                sent += 1
                await recordDelivery(access.id, recipientEmail, delivery.versionIds, 'sent')
            } catch (error) {
                const message = error instanceof Error ? error.message : 'error desconocido'
                errors.push(`${recipientEmail}: ${message}`)
                // Si el correo salió pero no se pudo anotar, no se lo marca como fallido.
                if (emailSent) continue
                failed += 1
                await recordDelivery(access.id, recipientEmail, delivery.versionIds, 'failed', message)
                    .catch((recordError) => console.error('Error recording failed delivery:', recordError))
            }
        }

        if (sent > 0) {
            const telegramResult = await sendTelegramTextNotice({
                headline: 'Quepia · Cliente notificado',
                lines: [
                    `Cliente: ${projectName}`,
                    `Tarea: ${taskTitle}`,
                    `Notificado por: ${actorName}`,
                ],
            })

            telegramSent += telegramResult.sent
            telegramFailed += telegramResult.failed
            errors.push(...telegramResult.errors)

            const now = new Date().toISOString()
            const versionIdsToMark = pendingVersionIds
            // «Avisada» es cuando la recibieron todos: con un fallo, el botón sigue disponible.
            const completeVersionIds = versionsFullyDelivered(pendingVersionIds, recipients.map(({ access }) => access.id), records)

            const { error: markError } = completeVersionIds.length === 0 ? { error: null } : await supabase
                .from('sistema_asset_versions')
                .update({ notified_at: now, notified_by: actorUserId })
                .in('id', completeVersionIds)
                .is('notified_at', null)

            if (markError) {
                errors.push(`No se pudo registrar notified_at para los assets enviados: ${markError.message}`)
                return {
                    success: false,
                    sent,
                    failed,
                    skipped,
                    pending_assets: pendingAssets,
                    telegram_sent: telegramSent,
                    telegram_link_fallbacks: telegramLinkFallbacks,
                    telegram_failed: telegramFailed,
                    drive_backup_created: driveBackupCreated,
                    drive_backup_failed: driveBackupFailed,
                    drive_month_folder_link: driveMonthFolderLink,
                    errors,
                }
            }

            const driveBackupResult = await backupNotifiedAssetsToDrive({
                projectName,
                notifiedAt: now,
                assets: pendingAssetsForDelivery.map((asset) => ({
                    assetId: asset.assetId,
                    assetVersionId: asset.assetVersionId,
                    assetName: asset.assetName,
                    assetType: asset.assetType,
                    groupId: asset.groupId,
                    versionNumber: asset.versionNumber,
                    fileUrl: asset.fileUrl,
                    storagePath: asset.storagePath,
                    fileType: asset.fileType,
                    originalFilename: asset.originalFilename,
                })),
            })

            driveBackupCreated = driveBackupResult.created
            driveBackupFailed = driveBackupResult.failed
            driveMonthFolderLink = driveBackupResult.monthFolderLink

            if (driveBackupResult.enabled) {
                const backedUpVersionIds = new Set(driveBackupResult.files.map((file) => file.assetVersionId))

                const metadataUpdates = await Promise.all(
                    driveBackupResult.files.map((file) =>
                        supabase
                            .from('sistema_asset_versions')
                            .update({
                                drive_file_id: file.fileId,
                                drive_web_view_link: file.webViewLink,
                                drive_month_folder_id: driveBackupResult.monthFolderId,
                                drive_month_folder_link: driveBackupResult.monthFolderLink,
                                drive_backup_at: now,
                                drive_backup_error: null,
                            })
                            .eq('id', file.assetVersionId)
                    )
                )

                metadataUpdates.forEach((update) => {
                    if (update.error) {
                        errors.push(`No se pudo guardar metadata de Drive: ${update.error.message}`)
                    }
                })

                const failedVersionIds = versionIdsToMark.filter((versionId) => !backedUpVersionIds.has(versionId))
                if (failedVersionIds.length > 0 && driveBackupResult.errors.length > 0) {
                    const { error: backupErrorUpdateError } = await supabase
                        .from('sistema_asset_versions')
                        .update({
                            drive_backup_error: driveBackupResult.errors.join(' | ').slice(0, 1000),
                        })
                        .in('id', failedVersionIds)

                    if (backupErrorUpdateError) {
                        errors.push(`No se pudo guardar el error de backup en Drive: ${backupErrorUpdateError.message}`)
                    }
                }

                if (driveBackupResult.failed > 0) {
                    errors.push(`Backup en Drive incompleto: ${driveBackupResult.errors.join(' | ')}`)
                }
            }
        }

        return {
            success: failed === 0 && telegramFailed === 0,
            sent,
            failed,
            skipped,
            pending_assets: pendingAssets,
            telegram_sent: telegramSent,
            telegram_link_fallbacks: telegramLinkFallbacks,
            telegram_failed: telegramFailed,
            drive_backup_created: driveBackupCreated,
            drive_backup_failed: driveBackupFailed,
            drive_month_folder_link: driveMonthFolderLink,
            errors,
        }
    } catch (error) {
        return {
            success: false,
            sent,
            failed: failed + 1,
            skipped,
            pending_assets: pendingAssets,
            telegram_sent: telegramSent,
            telegram_link_fallbacks: telegramLinkFallbacks,
            telegram_failed: telegramFailed,
            drive_backup_created: driveBackupCreated,
            drive_backup_failed: driveBackupFailed,
            drive_month_folder_link: driveMonthFolderLink,
            errors: [
                ...errors,
                error instanceof Error ? error.message : 'Unknown error sending delivery notifications.',
            ],
        }
    }
}

export async function sendTaskAssetsToTelegram(
    params: SendTaskAssetsToTelegramParams
): Promise<SendTaskAssetsToTelegramResult> {
    const { projectId, taskId, assetIds } = params
    let actorUserId = params.actorUserId
    const errors: string[] = []
    let sent = 0
    let linkFallbacks = 0
    let failed = 0

    try {
        const supabase = createAdminClient()
        const uniqueAssetIds = Array.from(new Set((assetIds || []).filter(Boolean)))
        const session = await requireUserOrSystem()
        if (session) {
            actorUserId = session.userId
            await requireProjectAccess(session, projectId, 'write')
            await requireTaskAssets(projectId, taskId, uniqueAssetIds)
        }

        if (!projectId || !taskId || !actorUserId || uniqueAssetIds.length === 0) {
            return {
                success: false,
                total: 0,
                sent,
                link_fallbacks: linkFallbacks,
                failed,
                errors: ['Missing required payload for Telegram asset delivery.'],
            }
        }

        const [projectResult, taskResult, assetsResult, versionsResult] = await Promise.all([
            supabase.from('sistema_projects').select('nombre').eq('id', projectId).single(),
            supabase.from('sistema_tasks').select('titulo, social_copy').eq('id', taskId).eq('project_id', projectId).single(),
            supabase
                .from('sistema_assets')
                .select('id, nombre, asset_type, current_version')
                .eq('project_id', projectId)
                .eq('task_id', taskId)
                .eq('is_reference', false)
                .not('access_revoked', 'is', true)
                .in('id', uniqueAssetIds),
            supabase
                .from('sistema_asset_versions')
                .select('id, asset_id, version_number, file_url, storage_path, drive_web_view_link, file_size, original_filename, created_at')
                .in('asset_id', uniqueAssetIds)
                .order('version_number', { ascending: false })
                .order('created_at', { ascending: false }),
        ])

        const projectName = projectResult.data?.nombre || 'Proyecto'
        const taskTitle = taskResult.data?.titulo || 'Tarea'
        const socialCopy = taskResult.data?.social_copy || null
        const assets = assetsResult.data || []
        const versions = versionsResult.data || []

        const readError = taskResult.error || assetsResult.error || versionsResult.error
        if (readError) throw new Error(`No se pudo leer la entrega: ${readError.message}`)

        const currentVersionByAssetId = new Map(assets.map((asset) => [
            asset.id,
            versions.find((version) => version.asset_id === asset.id && version.version_number === asset.current_version),
        ]))

        // Lo programado se envía tal como se eligió: si cambió, alguien tiene que revisarlo.
        if (params.expectedVersionIds?.length) {
            const expected = new Set(params.expectedVersionIds)
            const changed = assets.filter((asset) => !expected.has(currentVersionByAssetId.get(asset.id)?.id || ''))
            if (changed.length > 0 || assets.length < uniqueAssetIds.length) {
                const detail = changed.length > 0
                    ? `Cambió de versión: ${changed.map((asset) => `«${asset.nombre}»`).join(', ')}.`
                    : 'Se retiraron o eliminaron piezas de este aviso.'
                throw new Error(`No se envió. ${detail} Revisá la entrega y volvé a programarla.`)
            }
        }

        const omitted = uniqueAssetIds.length - assets.length
        if (omitted > 0) errors.push(`${omitted} archivo(s) no se enviaron: tienen el acceso revocado, son referencias internas o ya no están en la tarea.`)

        const telegramAssets = assets
            .map((asset) => {
                const latestVersion = currentVersionByAssetId.get(asset.id)
                if (!latestVersion) {
                    failed += 1
                    errors.push(`Telegram: no se encontró la última versión de "${asset.nombre}".`)
                    return null
                }

                return {
                    assetId: asset.id,
                    assetVersionId: latestVersion.id,
                    assetName: asset.nombre,
                    assetType: asset.asset_type,
                    versionNumber: latestVersion.version_number,
                    fileUrl: latestVersion.file_url,
                    storagePath: latestVersion.storage_path || null,
                    driveWebViewLink: latestVersion.drive_web_view_link || null,
                    fileSize: latestVersion.file_size || null,
                    originalFilename: latestVersion.original_filename || null,
                }
            })
            .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))

        if (telegramAssets.length === 0) {
            return {
                success: false,
                total: 0,
                sent,
                link_fallbacks: linkFallbacks,
                failed,
                errors: errors.length > 0 ? errors : ['No hay assets con versión disponible para enviar a Telegram.'],
            }
        }

        const summaryResult = await sendTelegramTaskSummary({
            projectName,
            taskTitle,
            socialCopy,
        })

        failed += summaryResult.failed
        errors.push(...summaryResult.errors)

        const telegramResult = await sendTelegramAssetDelivery({
            assets: telegramAssets,
            replyToMessageId: summaryResult.message?.messageId,
        })

        sent += telegramResult.sent
        linkFallbacks += telegramResult.linkFallbacks
        failed += telegramResult.failed
        errors.push(...telegramResult.errors)

        const persistLinksResult = await persistTelegramMessageLinks(supabase, {
            projectId,
            taskId,
            actorUserId,
            headline: 'Entrega lista para enviar',
            messages: [
                ...(summaryResult.message ? [summaryResult.message] : []),
                ...(summaryResult.copyMessage ? [summaryResult.copyMessage] : []),
                ...telegramResult.messages,
            ],
        })

        if (!persistLinksResult.success) {
            failed += 1
            errors.push(`No se pudo registrar el contexto de reply de Telegram: ${persistLinksResult.error}`)
        }

        return {
            success: failed === 0,
            total: telegramAssets.length,
            sent,
            link_fallbacks: linkFallbacks,
            failed,
            errors,
        }
    } catch (error) {
        return {
            success: false,
            total: Array.from(new Set((assetIds || []).filter(Boolean))).length,
            sent,
            link_fallbacks: linkFallbacks,
            failed: failed + 1,
            errors: [
                ...errors,
                error instanceof Error ? error.message : 'Unknown error sending assets to Telegram.',
            ],
        }
    }
}

function normalizeAssetIds(assetIds: string[]) {
    return Array.from(new Set((assetIds || []).filter(Boolean)))
}

function getScheduleErrorMessage(error: unknown) {
    if (error instanceof Error) return error.message
    if (typeof error === 'object' && error !== null && 'message' in error) {
        return String((error as { message?: unknown }).message)
    }
    return String(error)
}

async function getEligibleTelegramAssets(
    supabase: ReturnType<typeof createAdminClient>,
    params: {
        taskId: string
        projectId?: string
        assetIds?: string[]
    }
) {
    let assetQuery = supabase
        .from('sistema_assets')
        .select('id, current_version')
        .eq('task_id', params.taskId)
        .eq('is_reference', false)
        .not('access_revoked', 'is', true)

    if (params.projectId) {
        assetQuery = assetQuery.eq('project_id', params.projectId)
    }

    const requestedAssetIds = normalizeAssetIds(params.assetIds || [])
    if (requestedAssetIds.length > 0) {
        assetQuery = assetQuery.in('id', requestedAssetIds)
    }

    const { data: assets, error: assetsError } = await assetQuery
    if (assetsError) throw assetsError

    const assetIds = (assets || []).map((asset) => asset.id as string).filter(Boolean)
    if (assetIds.length === 0) return []

    const { data: versions, error: versionsError } = await supabase
        .from('sistema_asset_versions')
        .select('id, asset_id, version_number')
        .in('asset_id', assetIds)

    if (versionsError) throw versionsError

    return (assets || []).flatMap((asset) => {
        const version = (versions || []).find((item) => item.asset_id === asset.id && item.version_number === asset.current_version)
        return version ? [{ assetId: asset.id as string, versionId: version.id as string }] : []
    })
}

export async function getTaskClientNotificationSchedules(
    params: GetTaskClientNotificationSchedulesParams
): Promise<GetTaskClientNotificationSchedulesResult> {
    try {
        if (!params.taskId) {
            return { success: false, schedules: [], error: 'Missing task id.' }
        }

        const { server } = await requireSistemaUser()
        // La tarea se lee con la sesión: si no es visible para el usuario, no hay avisos para mostrar.
        const { data: task } = await server.from('sistema_tasks').select('id').eq('id', params.taskId).maybeSingle()
        if (!task) return { success: false, schedules: [], error: 'No tenés acceso a esta tarea.' }

        const supabase = createAdminClient()
        const { data, error } = await supabase
            .from('sistema_client_notification_schedules')
            .select('*')
            .eq('task_id', params.taskId)
            .order('scheduled_at', { ascending: false })
            .limit(params.limit || 8)

        if (error) throw error

        return {
            success: true,
            schedules: (data || []) as ClientNotificationSchedule[],
        }
    } catch (error) {
        return {
            success: false,
            schedules: [],
            error: getScheduleErrorMessage(error),
        }
    }
}

export async function scheduleClientTelegramNotification(
    params: ScheduleClientTelegramNotificationParams
): Promise<ScheduleClientTelegramNotificationResult> {
    try {
        const { projectId, taskId, scheduledAt } = params
        const session = await requireSistemaUser()
        const actorUserId = session.userId
        await requireProjectAccess(session, projectId, 'write')
        const supabase = createAdminClient()
        const scheduledDate = new Date(scheduledAt)

        if (!projectId || !taskId || Number.isNaN(scheduledDate.getTime())) {
            return { success: false, error: 'Faltan datos para programar el aviso.' }
        }

        if (scheduledDate <= new Date()) {
            return { success: false, error: 'La fecha programada tiene que estar en el futuro.' }
        }

        const { data: task, error: taskError } = await supabase
            .from('sistema_tasks')
            .select('id')
            .eq('id', taskId)
            .eq('project_id', projectId)
            .single()

        if (taskError || !task) {
            return { success: false, error: 'No se encontró la tarea para programar el aviso.' }
        }

        const eligible = await getEligibleTelegramAssets(supabase, {
            taskId,
            projectId,
            assetIds: params.assetIds,
        })

        if (eligible.length === 0) {
            return { success: false, error: 'No hay archivos vigentes para programar.' }
        }

        const now = new Date().toISOString()
        const { data, error } = await supabase
            .from('sistema_client_notification_schedules')
            .insert({
                project_id: projectId,
                task_id: taskId,
                created_by: actorUserId,
                asset_ids: eligible.map((item) => item.assetId),
                version_ids: eligible.map((item) => item.versionId),
                scheduled_at: scheduledDate.toISOString(),
                status: 'pending',
                updated_at: now,
            })
            .select('*')
            .single()

        if (error) throw error

        return {
            success: true,
            schedule: data as ClientNotificationSchedule,
        }
    } catch (error) {
        return {
            success: false,
            error: getScheduleErrorMessage(error),
        }
    }
}

export async function cancelClientTelegramNotification(
    params: CancelClientTelegramNotificationParams
) {
    try {
        if (!params.scheduleId) {
            return { success: false, error: 'Faltan datos para cancelar el aviso.' }
        }

        const session = await requireSistemaUser()
        const supabase = createAdminClient()
        const { data: schedule } = await supabase
            .from('sistema_client_notification_schedules')
            .select('project_id')
            .eq('id', params.scheduleId)
            .maybeSingle()
        if (!schedule) return { success: false, error: 'No se encontró el aviso.' }
        await requireProjectAccess(session, schedule.project_id, 'write')
        const now = new Date().toISOString()
        const { data, error } = await supabase
            .from('sistema_client_notification_schedules')
            .update({
                status: 'cancelled',
                cancelled_by: session.userId,
                cancelled_at: now,
                updated_at: now,
            })
            .eq('id', params.scheduleId)
            .eq('status', 'pending')
            .select('id')
            .maybeSingle()

        if (error) throw error

        if (!data?.id) {
            return { success: false, error: 'El aviso ya no está pendiente.' }
        }

        return { success: true }
    } catch (error) {
        return {
            success: false,
            error: getScheduleErrorMessage(error),
        }
    }
}

export async function processDueScheduledClientNotifications(
    params: ProcessDueScheduledClientNotificationsParams = {}
): Promise<ProcessDueScheduledClientNotificationsResult> {
    const errors: string[] = []
    let processed = 0
    let sent = 0
    let failed = 0
    let skipped = 0

    try {
        requireSystem()
        const supabase = createAdminClient()
        const now = params.now ? new Date(params.now) : new Date()
        const nowIso = Number.isNaN(now.getTime()) ? new Date().toISOString() : now.toISOString()

        // Un envío cortado a la mitad no se repite solo: puede haber salido. Queda a la vista para revisarlo.
        const { error: recoverError } = await supabase
            .from('sistema_client_notification_schedules')
            .update({
                status: 'failed',
                error_message: 'El envío se interrumpió y no sabemos si llegó. Revisá Telegram antes de volver a programarlo.',
                updated_at: new Date().toISOString(),
            })
            .eq('status', 'processing')
            .lt('processing_started_at', new Date(Date.now() - STALE_PROCESSING_MS).toISOString())
        if (recoverError) errors.push(`No se pudieron recuperar avisos trabados: ${recoverError.message}`)

        const startedAt = Date.now()
        // La cola corre una vez por día: se vacía por lotes en vez de dejar el resto para mañana.
        while (Date.now() - startedAt < QUEUE_BUDGET_MS) {
        const { data: dueSchedules, error: dueError } = await supabase
            .from('sistema_client_notification_schedules')
            .select('*')
            .eq('status', 'pending')
            .lte('scheduled_at', nowIso)
            .order('scheduled_at', { ascending: true })
            .limit(Math.max(1, Math.min(params.limit || 10, 25)))

        if (dueError) throw dueError
        if (!dueSchedules?.length) break
        const handledBefore = processed + skipped

        for (const schedule of dueSchedules as ClientNotificationSchedule[]) {
            if (Date.now() - startedAt >= QUEUE_BUDGET_MS) break
            const lockNow = new Date().toISOString()
            const { data: lockedSchedule, error: lockError } = await supabase
                .from('sistema_client_notification_schedules')
                .update({
                    status: 'processing',
                    attempts: (schedule.attempts || 0) + 1,
                    processing_started_at: lockNow,
                    updated_at: lockNow,
                })
                .eq('id', schedule.id)
                .eq('status', 'pending')
                .select('*')
                .maybeSingle()

            if (lockError) {
                failed += 1
                errors.push(`No se pudo bloquear el aviso ${schedule.id}: ${lockError.message}`)
                continue
            }

            if (!lockedSchedule) {
                skipped += 1
                continue
            }

            processed += 1

            try {
                const locked = lockedSchedule as ClientNotificationSchedule
                const assetIds = normalizeAssetIds(locked.asset_ids || [])

                if (assetIds.length === 0) {
                    throw new Error('El aviso no tiene assets asociados.')
                }

                const result = await sendTaskAssetsToTelegram({
                    expectedVersionIds: locked.version_ids,
                    projectId: locked.project_id,
                    taskId: locked.task_id,
                    actorUserId: locked.created_by,
                    assetIds,
                })

                const completedAt = new Date().toISOString()
                const resultSucceeded = result.success && result.failed === 0
                const resultError = result.errors.join(' | ').slice(0, 1000) || null

                const { error: updateError } = await supabase
                    .from('sistema_client_notification_schedules')
                    .update({
                        status: resultSucceeded ? 'sent' : 'failed',
                        sent_at: resultSucceeded ? completedAt : null,
                        telegram_sent: result.sent,
                        telegram_link_fallbacks: result.link_fallbacks,
                        telegram_failed: result.failed,
                        result,
                        error_message: resultSucceeded ? null : resultError || 'No se pudo enviar a Telegram.',
                        updated_at: completedAt,
                    })
                    .eq('id', locked.id)

                if (updateError) {
                    errors.push(`No se pudo guardar el resultado del aviso ${locked.id}: ${updateError.message}`)
                }

                if (resultSucceeded) {
                    sent += 1
                } else {
                    failed += 1
                    if (resultError) errors.push(resultError)
                }
            } catch (error) {
                const message = getScheduleErrorMessage(error)
                const failedAt = new Date().toISOString()
                failed += 1
                errors.push(message)

                await supabase
                    .from('sistema_client_notification_schedules')
                    .update({
                        status: 'failed',
                        error_message: message.slice(0, 1000),
                        updated_at: failedAt,
                    })
                    .eq('id', lockedSchedule.id)
            }
        }
        // Sin avance no tiene sentido insistir en la misma corrida.
        if (processed + skipped === handledBefore) break
        }

        return {
            success: failed === 0,
            processed,
            sent,
            failed,
            skipped,
            errors,
        }
    } catch (error) {
        return {
            success: false,
            processed,
            sent,
            failed: failed + 1,
            skipped,
            errors: [...errors, getScheduleErrorMessage(error)],
        }
    }
}
