'use server'

import { createClient } from '@/lib/sistema/supabase/server'
import { revalidatePath } from 'next/cache'
import { ensureDriveProjectFolders } from '@/lib/sistema/google-drive-backup'
import { describeError } from '@/lib/sistema/describe-error'

type Failure = { success: false; error: string }

/** Crea el proyecto del contacto, o devuelve el que ya tenía. */
export async function createProjectFromLead(
  leadId: string,
): Promise<{ success: true; projectId: string; created: boolean; warning?: string } | Failure> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('sistema_create_project_from_lead', { p_lead_id: leadId })
    if (error) throw error

    let warning: string | undefined
    if (data.created) {
      try {
        await ensureDriveProjectFolders({ projectName: data.name })
      } catch (driveError) {
        console.error('[crm] carpetas de Drive:', driveError)
        warning = 'No se pudieron crear sus carpetas en Drive.'
      }
    }

    revalidatePath('/sistema')
    return { success: true, projectId: data.id, created: data.created, warning }
  } catch (error) {
    console.error('[crm] crear proyecto:', error)
    return { success: false, error: describeError(error) }
  }
}

/** Crea el borrador de propuesta del contacto, o devuelve la que ya tenía. */
export async function createDraftProposalFromLead(
  leadId: string,
): Promise<{ success: true; proposalId: string; created: boolean } | Failure> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('sistema_create_proposal_from_lead', { p_lead_id: leadId })
    if (error) throw error

    revalidatePath('/sistema')
    return { success: true, proposalId: data.id, created: data.created }
  } catch (error) {
    console.error('[crm] crear propuesta:', error)
    return { success: false, error: describeError(error) }
  }
}
