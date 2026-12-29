'use server'

import { requireProjectAccess, requireSistemaUser, requireSystem } from '@/lib/sistema/auth/require-user'
import { createAdminClient } from '@/lib/sistema/supabase/admin'
import { revalidatePath, revalidateTag } from 'next/cache'
import { sendEmail } from '@/lib/sistema/email-service'
import { getDueEfemerideReminders } from '@/lib/sistema/efemerides-schedule'
import { toTaskDeadlineTimestamp } from '@/lib/sistema/task-deadlines'
import type { EfemerideInsert, EfemerideUpdate } from '@/types/sistema'

type AdminClient = ReturnType<typeof createAdminClient>

interface SubirAssetParams {
  efemeride_id: string
  project_id: string
  anio: number
  asset_url: string
  asset_storage_path?: string
  thumbnail_url?: string
  notas?: string
}

function buildEfemerideDateKey(anio: number, mes: number, dia: number) {
  return new Date(Date.UTC(anio, mes - 1, dia, 12, 0, 0)).toISOString().slice(0, 10)
}

async function requireAdminAccess() {
  const { userId, isAdmin } = await requireSistemaUser()
  if (!isAdmin) {
    throw new Error('No tienes permisos para gestionar efemérides.')
  }

  return { admin: createAdminClient(), userId }
}

async function deleteCalendarEventsByIds(admin: AdminClient, eventIds: Array<string | null | undefined>) {
  const ids = Array.from(new Set(eventIds.filter((id): id is string => Boolean(id))))
  if (ids.length === 0) return

  const { error } = await admin
    .from('sistema_calendar_events')
    .delete()
    .in('id', ids)

  if (error) {
    throw new Error(`No se pudieron eliminar eventos vinculados: ${error.message}`)
  }
}

export async function syncEfemeridesCalendarioActual(params?: {
  userId?: string
  year?: number
  projectIds?: string[]
  revalidate?: boolean
  backfillOnly?: boolean
}) {
  try {
    if (!params?.userId) {
      await requireAdminAccess()
    }

    if (params?.revalidate ?? false) {
      revalidatePath('/sistema')
    }

    return { success: true, sharedCatalog: true }
  } catch (err) {
    console.error('Error in syncEfemeridesCalendarioActual:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error sincronizando efemérides con el calendario',
    }
  }
}

export async function createEfemerideSincronizada(payload: EfemerideInsert) {
  try {
    const { admin, userId } = await requireAdminAccess()

    const { data: efemeride, error } = await admin
      .from('sistema_efemerides')
      .insert({
        ...payload,
        created_by: payload.created_by || userId,
      })
      .select('*')
      .single()

    if (error || !efemeride) {
      throw new Error(error?.message || 'No se pudo crear la efeméride.')
    }

    revalidatePath('/sistema')
    revalidateTag('shared-efemerides')
    return { success: true, efemeride }
  } catch (err) {
    console.error('Error in createEfemerideSincronizada:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error creando la efeméride',
    }
  }
}

export async function updateEfemerideSincronizada(id: string, updates: EfemerideUpdate) {
  try {
    const { admin } = await requireAdminAccess()

    const { data: efemeride, error } = await admin
      .from('sistema_efemerides')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single()

    if (error || !efemeride) {
      throw new Error(error?.message || 'No se pudo actualizar la efeméride.')
    }

    revalidatePath('/sistema')
    revalidateTag('shared-efemerides')
    return { success: true, efemeride }
  } catch (err) {
    console.error('Error in updateEfemerideSincronizada:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error actualizando la efeméride',
    }
  }
}

export async function deleteEfemerideSincronizada(id: string) {
  try {
    const { admin } = await requireAdminAccess()

    const { data: asignaciones, error: asignacionesError } = await admin
      .from('sistema_efemerides_proyectos')
      .select('calendar_event_id')
      .eq('efemeride_id', id)

    if (asignacionesError) {
      throw new Error(`No se pudieron leer los vínculos del calendario: ${asignacionesError.message}`)
    }

    await deleteCalendarEventsByIds(
      admin,
      (asignaciones || []).map((item) => item.calendar_event_id)
    )

    const { error: deleteError } = await admin
      .from('sistema_efemerides')
      .delete()
      .eq('id', id)

    if (deleteError) {
      throw new Error(deleteError.message)
    }

    revalidatePath('/sistema')
    revalidateTag('shared-efemerides')
    return { success: true }
  } catch (err) {
    console.error('Error in deleteEfemerideSincronizada:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error eliminando la efeméride',
    }
  }
}

export async function subirAssetEfemeride(params: SubirAssetParams) {
  const admin = createAdminClient()

  try {
    const session = await requireSistemaUser()
    await requireProjectAccess(session, params.project_id, 'write')
    const userId = session.userId

    // Get efemeride info
    const { data: efemeride, error: efError } = await admin
      .from('sistema_efemerides')
      .select('*')
      .eq('id', params.efemeride_id)
      .single()

    if (efError || !efemeride) {
      throw new Error('Efeméride no encontrada.')
    }

    // 1. Upsert efemerides_proyectos record
    const { data: asignacion, error: upsertError } = await admin
      .from('sistema_efemerides_proyectos')
      .upsert({
        efemeride_id: params.efemeride_id,
        project_id: params.project_id,
        anio: params.anio,
        estado: 'lista',
        asset_url: params.asset_url,
        asset_storage_path: params.asset_storage_path || null,
        thumbnail_url: params.thumbnail_url || null,
        notas: params.notas || null,
        uploaded_by: userId,
      }, {
        onConflict: 'efemeride_id,project_id,anio',
      })
      .select()
      .single()

    if (upsertError) {
      throw new Error(`Error guardando asignación: ${upsertError.message}`)
    }

    // Shared efemerides are rendered directly from sistema_efemerides. Project
    // assignments keep workflow/asset state only and do not create calendar copies.
    const eventDateKey = buildEfemerideDateKey(params.anio, efemeride.fecha_mes, efemeride.fecha_dia)

    // 2. Find "LISTO PARA PUBLICAR" column
    const { data: columns } = await admin
      .from('sistema_columns')
      .select('id, nombre')
      .eq('project_id', params.project_id)
      .order('orden', { ascending: true })

    const targetColumn = columns?.find(
      (c) => c.nombre.toUpperCase().includes('LISTO') || c.nombre.toUpperCase().includes('PUBLICAR')
    ) || columns?.[columns.length - 1]

    if (!targetColumn) {
      return { success: true, asignacion, calendarEvent: null, task: null, warning: 'El archivo quedó guardado, pero el proyecto no tiene columnas y no se pudo crear la tarea.' }
    }

    // 3. Create task
    const { data: taskData, error: taskError } = await admin
      .from('sistema_tasks')
      .insert({
        project_id: params.project_id,
        column_id: targetColumn.id,
        titulo: `Efeméride: ${efemeride.nombre}`,
        descripcion: `Asset para ${efemeride.nombre} (${efemeride.fecha_dia}/${efemeride.fecha_mes}/${params.anio}).\n${params.notas || ''}`,
        priority: 'P2',
        deadline: toTaskDeadlineTimestamp(eventDateKey),
        labels: ['efemeride'],
        orden: 0,
      })
      .select()
      .single()

    if (taskError || !taskData) {
      throw new Error(`El archivo se guardó, pero no se pudo crear la tarea: ${taskError?.message || 'sin respuesta'}`)
    }

    // 4. La asignación apunta a la tarea apenas existe.
    const { error: linkError } = await admin
      .from('sistema_efemerides_proyectos')
      .update({ task_id: taskData.id })
      .eq('id', asignacion.id)

    if (linkError) {
      console.error('Error linking efemeride task:', linkError)
    }

    // 5. Create asset + asset version linked to the task
    const { data: asset, error: assetError } = await admin
      .from('sistema_assets')
      .insert({
        task_id: taskData.id,
        project_id: params.project_id,
        nombre: `${efemeride.nombre} - ${params.anio}`,
        asset_type: 'single',
        created_by: userId,
      })
      .select()
      .single()

    if (assetError || !asset) {
      throw new Error(`La tarea se creó, pero sin el archivo: ${assetError?.message || 'sin respuesta'}`)
    }

    const { error: versionError } = await admin
      .from('sistema_asset_versions')
      .insert({
        asset_id: asset.id,
        version_number: 1,
        file_url: params.asset_url,
        storage_path: params.asset_storage_path || null,
        thumbnail_url: params.thumbnail_url || null,
        uploaded_by: userId,
      })

    if (versionError) {
      throw new Error(`La tarea se creó, pero sin el archivo: ${versionError.message}`)
    }

    revalidatePath('/sistema')
    return { success: true, asignacion, calendarEvent: null, task: taskData }
  } catch (err) {
    console.error('Error in subirAssetEfemeride:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error subiendo asset de efeméride',
    }
  }
}

export async function checkEfemeridesNotificaciones() {
  const admin = createAdminClient()

  try {
    requireSystem()
    // Get all active efemerides
    const { data: efemerides, error: efError } = await admin
      .from('sistema_efemerides')
      .select('*')
      .eq('activa', true)

    if (efError) throw efError
    if (!efemerides || efemerides.length === 0) {
      return { success: true, notified: 0 }
    }

    const { data: existingLogs, error: logsError } = await admin
      .from('sistema_efemerides_notificaciones_log')
      .select('efemeride_id, anio')
      .eq('tipo', 'anticipacion')

    // Sin el registro no se sabe qué ya se avisó: mejor no mandar nada.
    if (logsError) throw logsError

    const reminders = getDueEfemerideReminders(
      efemerides,
      new Set((existingLogs || []).map((log) => `${log.efemeride_id}:${log.anio}`)),
    )

    if (reminders.length === 0) {
      return { success: true, notified: 0 }
    }

    const { data: projectRows, error: projectsError } = await admin
      .from('sistema_projects')
      .select('id, nombre, icon, parent_id')
      .is('archived_at', null)

    if (projectsError) throw projectsError

    // Hay clientes con ícono de carpeta: solo se saltean las que agrupan proyectos.
    const parentIds = new Set((projectRows || []).map((project) => project.parent_id).filter(Boolean))
    const allProjects = (projectRows || []).filter((project) => project.icon !== 'folder' || !parentIds.has(project.id))

    const { data: existingAsignaciones, error: asignacionesError } = await admin
      .from('sistema_efemerides_proyectos')
      .select('efemeride_id, project_id, anio, estado')
      .in('anio', Array.from(new Set(reminders.map((reminder) => reminder.year))))

    if (asignacionesError) throw asignacionesError

    const asignacionMap = new Map(
      (existingAsignaciones || []).map((item) => [`${item.efemeride_id}:${item.project_id}:${item.anio}`, item.estado as string]),
    )

    const { data: admins, error: adminsError } = await admin
      .from('sistema_users')
      .select('email, nombre')
      .eq('role', 'admin')
      .eq('is_active', true)
      .is('deleted_at', null)

    if (adminsError) throw adminsError
    if (!admins || admins.length === 0) {
      return { success: true, notified: 0, message: 'No hay admins para notificar' }
    }

    let notifiedCount = 0
    const failed: string[] = []

    for (const { efemeride: ef, year, daysLeft } of reminders) {
      const pendingProjects = allProjects.filter((project) => {
        if (!ef.global && ef.project_id && project.id !== ef.project_id) return false
        const estado = asignacionMap.get(`${ef.id}:${project.id}:${year}`)
        return !estado || estado === 'pendiente' || estado === 'en_progreso'
      })

      let delivered = 0
      for (const adm of admins) {
        const result = await sendEmail({
          type: 'efemeride_reminder',
          to: adm.email,
          data: {
            recipientName: adm.nombre,
            efemerideName: ef.nombre,
            efemerideDate: `${ef.fecha_dia}/${ef.fecha_mes}/${year}`,
            efemerideCategoria: ef.categoria,
            daysLeft,
            pendingProjects: pendingProjects.map((project) => project.nombre),
            actionUrl: 'https://quepia.com/sistema?view=efemerides',
          },
        })
        if (result.success) delivered++
      }

      // Si no salió ningún correo no se registra, así se reintenta mañana.
      if (delivered === 0) {
        failed.push(ef.nombre)
        continue
      }

      const { error: logError } = await admin
        .from('sistema_efemerides_notificaciones_log')
        .insert({ efemeride_id: ef.id, anio: year, tipo: 'anticipacion' })

      if (logError) console.error('Error logging efemeride notification:', logError)
      notifiedCount++
    }

    if (failed.length > 0) {
      return { success: false, notified: notifiedCount, error: `No salió el aviso de: ${failed.join(', ')}` }
    }

    return { success: true, notified: notifiedCount }
  } catch (err) {
    console.error('Error checking efemerides notificaciones:', err)
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Error checking notifications',
    }
  }
}
