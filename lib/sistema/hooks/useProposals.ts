'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/sistema/supabase/client'
import { describeError, UserError } from '@/lib/sistema/describe-error'
import type { Proposal, ProposalWithDetails, ProposalComment } from '@/types/sistema'
import type { Project } from '@/types/sistema'

export interface ProposalSummary extends Proposal {
  project?: Pick<Project, 'id' | 'nombre' | 'color' | 'logo_url'> | null
  client_access?: { id: string; nombre: string; email: string } | null
}

export interface ProposalDetails extends ProposalWithDetails {
  project?: Project | null
  comments?: ProposalComment[]
}

export function useProposals(projectId?: string) {
  const [proposals, setProposals] = useState<ProposalSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchProposals = useCallback(async () => {
    try {
      const supabase = createClient()
      let query = supabase
        .from('sistema_proposals')
        .select(`
          *,
          project:sistema_projects(id, nombre, color, logo_url),
          client_access:sistema_client_access(id, nombre, email)
        `)
        .order('created_at', { ascending: false })

      if (projectId) {
        query = query.eq('project_id', projectId)
      }

      const { data, error: fetchError } = await query
      if (fetchError) throw fetchError

      setProposals((data || []) as ProposalSummary[])
      setError(null)
    } catch (err) {
      console.error('Error fetching proposals:', err)
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    fetchProposals()
  }, [fetchProposals])

  // Si falta una parte, falla entera: editar una propuesta a medias y guardarla
  // borraría lo que no se llegó a cargar.
  const fetchProposalDetails = useCallback(async (proposalId: string): Promise<ProposalDetails> => {
    const supabase = createClient()
    const [proposal, sections, items, comments] = await Promise.all([
      supabase.from('sistema_proposals').select('*, project:sistema_projects(*)').eq('id', proposalId).maybeSingle(),
      supabase.from('sistema_proposal_sections').select('*').eq('proposal_id', proposalId).order('position', { ascending: true }),
      supabase.from('sistema_proposal_items').select('*').eq('proposal_id', proposalId).order('position', { ascending: true }),
      supabase.from('sistema_proposal_comments').select('*').eq('proposal_id', proposalId).order('created_at', { ascending: true }),
    ])
    const failed = proposal.error || sections.error || items.error || comments.error
    if (failed) throw failed
    if (!proposal.data) throw new UserError('Esta propuesta ya no existe.')

    return {
      ...(proposal.data as ProposalDetails),
      sections: sections.data || [],
      items: items.data || [],
      comments: comments.data || [],
    }
  }, [])

  const deleteProposal = useCallback(async (proposalId: string): Promise<void> => {
    const supabase = createClient()
    const { data, error: deleteError } = await supabase
      .from('sistema_proposals')
      .delete()
      .eq('id', proposalId)
      .select('id')

    if (deleteError) throw deleteError
    if (!data?.length) throw new UserError('La propuesta ya no existe o no tenés permiso para eliminarla.')
    setProposals((current) => current.filter((proposal) => proposal.id !== proposalId))
  }, [])

  return {
    proposals,
    loading,
    error,
    refresh: fetchProposals,
    fetchProposalDetails,
    deleteProposal,
  }
}

export interface ClientAccessSummary {
  id: string
  project_id: string
  email: string
  nombre: string
  project?: { id: string; nombre: string; color: string }
}

export function useAllClientAccess() {
  const [clients, setClients] = useState<ClientAccessSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchClients = useCallback(async () => {
    try {
      const supabase = createClient()
      const { data, error: fetchError } = await supabase
        .from('sistema_client_access')
        .select('*, project:sistema_projects(id, nombre, color)')
        .order('created_at', { ascending: false })

      if (fetchError) throw fetchError
      setClients((data || []) as ClientAccessSummary[])
      setError(null)
    } catch (err) {
      console.error('Error fetching client access:', err)
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchClients()
  }, [fetchClients])

  return {
    clients,
    loading,
    error,
    refresh: fetchClients,
  }
}
