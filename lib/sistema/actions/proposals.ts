'use server'

import { createClient } from '@/lib/sistema/supabase/server'
import { createAdminClient } from '@/lib/sistema/supabase/admin'
import { revalidatePath } from 'next/cache'
import type { ProposalComment, ProposalCurrency, ProposalItem, ProposalStatus } from '@/types/sistema'
import { sendEmail } from '@/lib/sistema/email-service'
import { describeError, UserError } from '@/lib/sistema/describe-error'

type Result<T = object> = ({ success: true } & T) | { success: false; error: string }

function failure(context: string, error: unknown): { success: false; error: string } {
  console.error(`[propuestas] ${context}:`, error)
  return { success: false, error: describeError(error) }
}

interface SectionPayload {
  temp_id: string
  title: string
  description?: string | null
  moodboard_links?: { label: string; url: string }[]
  position: number
}

interface ItemPayload {
  section_temp_id?: string | null
  title: string
  description?: string | null
  quantity: number
  unit_price: number
  position: number
}

interface SaveProposalPayload {
  proposal: {
    id?: string
    project_id?: string | null
    client_access_id?: string | null
    client_name?: string | null
    client_email?: string | null
    title: string
    summary?: string | null
    currency?: ProposalCurrency
    /** Solo cuenta si no hay ítems: con ítems, el total sale de ellos. */
    total_amount?: number
    auto_create_payment?: boolean
  }
  sections: SectionPayload[]
  items: ItemPayload[]
}

/** Guarda la propuesta entera o no guarda nada. No cambia su estado. */
export async function saveProposal({ proposal, sections, items }: SaveProposalPayload): Promise<Result<{ id: string }>> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('sistema_save_proposal', {
      p_proposal: proposal,
      p_sections: sections,
      p_items: items,
    })
    if (error) throw error

    revalidatePath('/sistema')
    return { success: true, id: data as string }
  } catch (error) {
    return failure('guardar', error)
  }
}

export interface PublicProposal {
  proposal_number: number | null
  client_name: string | null
  client_email: string | null
  title: string
  summary: string | null
  currency: ProposalCurrency
  status: ProposalStatus
  public_token: string
  total_amount: number | null
  created_at: string | null
  project: { nombre: string } | null
  sections: { id: string; title: string; description: string | null; moodboard_links: { label?: string | null; url: string }[] | null }[]
  items: Pick<ProposalItem, 'id' | 'section_id' | 'title' | 'description' | 'quantity' | 'unit_price' | 'total_price'>[]
  comments: Pick<ProposalComment, 'id' | 'author_name' | 'content'>[]
}

const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Lo que ve el cliente en el enlace. Devuelve null si el enlace no existe. */
export async function getProposalByToken(token: string): Promise<PublicProposal | null> {
  if (!UUID_PATTERN.test(token)) return null
  const supabase = createAdminClient()

  const { data: proposal, error } = await supabase
    .from('sistema_proposals')
    .select(`
      id, proposal_number, client_name, client_email, title, summary, currency, status,
      public_token, total_amount, created_at, project:sistema_projects(nombre)
    `)
    .eq('public_token', token)
    .maybeSingle()
  if (error) throw error
  if (!proposal) return null

  const [sections, items, comments] = await Promise.all([
    supabase
      .from('sistema_proposal_sections')
      .select('id, title, description, moodboard_links')
      .eq('proposal_id', proposal.id)
      .order('position', { ascending: true }),
    supabase
      .from('sistema_proposal_items')
      .select('id, section_id, title, description, quantity, unit_price, total_price')
      .eq('proposal_id', proposal.id)
      .order('position', { ascending: true }),
    supabase
      .from('sistema_proposal_comments')
      .select('id, author_name, content')
      .eq('proposal_id', proposal.id)
      .order('created_at', { ascending: true }),
  ])
  // Una propuesta a medias podría aceptarse sin haber visto todo.
  const failed = sections.error || items.error || comments.error
  if (failed) throw failed

  const project = Array.isArray(proposal.project) ? proposal.project[0] : proposal.project
  return {
    ...proposal,
    project: project ?? null,
    sections: sections.data,
    items: items.data,
    comments: comments.data,
  } as PublicProposal
}

/** Respuesta del cliente desde el enlace público. Repetirla no duplica nada. */
export async function submitProposalDecision(
  token: string,
  decision: 'accepted' | 'rejected' | 'changes_requested',
  comment?: string,
): Promise<Result<{ status: ProposalStatus }>> {
  if (typeof token !== 'string' || !UUID_PATTERN.test(token)) {
    return { success: false, error: 'No encontramos esta propuesta.' }
  }
  try {
    const { data, error } = await createAdminClient().rpc('sistema_submit_proposal_decision', {
      p_token: token,
      p_decision: decision,
      p_comment: comment ?? null,
    })
    if (error) throw error

    const result = data as { status: ProposalStatus; payment_failed: boolean }
    if (result.payment_failed) {
      console.error('[propuestas] aceptada sin poder crear el cobro automático')
    }
    revalidatePath(`/propuesta/${token}`)
    return { success: true, status: result.status }
  } catch (error) {
    return failure('responder', error)
  }
}

/**
 * Manda la propuesta por correo. `confirmedEmail` es la dirección que vio la
 * persona al confirmar: si cambió mientras tanto, no se envía.
 */
export async function sendProposalEmail(proposalId: string, confirmedEmail?: string): Promise<Result<{ warning?: string }>> {
  try {
    const supabase = await createClient()
    const { data: proposal, error } = await supabase
      .from('sistema_proposals')
      .select('title, summary, status, currency, total_amount, public_token, client_name, client_email, project:sistema_projects(nombre)')
      .eq('id', proposalId)
      .maybeSingle()
    if (error) throw error
    if (!proposal) throw new UserError('La propuesta ya no existe o no tenés permiso para enviarla.')
    if (proposal.status === 'accepted') throw new UserError('El cliente ya aceptó esta propuesta.')

    const email = proposal.client_email?.trim()
    if (!email) throw new UserError('La propuesta no tiene el correo del cliente.')
    if (confirmedEmail !== undefined && confirmedEmail.trim() !== email) {
      throw new UserError('El correo del cliente cambió. Revisalo y volvé a enviar.')
    }

    const project = Array.isArray(proposal.project) ? proposal.project[0] : proposal.project
    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://quepia.com'
    const sent = await sendEmail({
      type: 'proposal',
      to: email,
      data: {
        clientName: proposal.client_name || 'Cliente',
        proposalTitle: proposal.title,
        proposalSummary: proposal.summary || '',
        totalAmount: Number(proposal.total_amount || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 }),
        currency: proposal.currency,
        projectName: project?.nombre || '',
        actionUrl: `${baseUrl}/propuesta/${proposal.public_token}`,
      },
    })
    if (!sent.success) {
      console.error('[propuestas] el correo no salió:', sent.error)
      throw new UserError('El correo no salió. Revisá la dirección y probá de nuevo.')
    }
    if (sent.dev) throw new UserError('El envío de correos no está configurado: no se mandó nada.')

    // El cliente pudo aceptar mientras salía el correo: eso no se pisa.
    const { data: updated, error: updateError } = await supabase
      .from('sistema_proposals')
      .update({ status: 'sent', sent_at: new Date().toISOString() })
      .eq('id', proposalId)
      .neq('status', 'accepted')
      .select('id')

    revalidatePath('/sistema')
    if (updateError || updated.length === 0) {
      console.error('[propuestas] enviada sin marcar:', updateError)
      return { success: true, warning: 'El correo salió, pero la propuesta no se pudo marcar como enviada. No la mandes de nuevo.' }
    }
    return { success: true }
  } catch (error) {
    return failure('enviar', error)
  }
}

export async function saveProposalTemplate({ sections, items, ...template }: {
  name: string
  description?: string | null
  currency?: ProposalCurrency
  sections: SectionPayload[]
  items: ItemPayload[]
}): Promise<Result<{ id: string }>> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('sistema_save_proposal_template', {
      p_template: template,
      p_sections: sections,
      p_items: items,
    })
    if (error) throw error

    revalidatePath('/sistema')
    return { success: true, id: data as string }
  } catch (error) {
    return failure('guardar plantilla', error)
  }
}

/** Crea el cobro pendiente de una propuesta aceptada, una sola vez. */
export async function createPaymentFromProposal(proposalId: string): Promise<Result<{ created: boolean }>> {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('sistema_create_proposal_payment', { p_proposal_id: proposalId })
    if (error) throw error

    revalidatePath('/sistema')
    return { success: true, created: Boolean(data?.created) }
  } catch (error) {
    return failure('crear cobro', error)
  }
}
