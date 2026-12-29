'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/sistema/supabase/client'
import { describeError, UserError } from '@/lib/sistema/describe-error'
import type {
  ProposalTemplate,
  ProposalTemplateSection,
  ProposalTemplateItem,
} from '@/types/sistema'

export interface ProposalTemplateDetails extends ProposalTemplate {
  sections: ProposalTemplateSection[]
  items: ProposalTemplateItem[]
}

export function useProposalTemplates() {
  const [templates, setTemplates] = useState<ProposalTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchTemplates = useCallback(async () => {
    try {
      const supabase = createClient()
      const { data, error: fetchError } = await supabase
        .from('sistema_proposal_templates')
        .select('*')
        .order('created_at', { ascending: false })

      if (fetchError) throw fetchError
      setTemplates((data || []) as ProposalTemplate[])
      setError(null)
    } catch (err) {
      console.error('Error fetching proposal templates:', err)
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchTemplates()
  }, [fetchTemplates])

  const fetchTemplateDetails = useCallback(async (templateId: string): Promise<ProposalTemplateDetails> => {
    const supabase = createClient()
    const [template, sections, items] = await Promise.all([
      supabase.from('sistema_proposal_templates').select('*').eq('id', templateId).maybeSingle(),
      supabase.from('sistema_proposal_template_sections').select('*').eq('template_id', templateId).order('position', { ascending: true }),
      supabase.from('sistema_proposal_template_items').select('*').eq('template_id', templateId).order('position', { ascending: true }),
    ])
    const failed = template.error || sections.error || items.error
    if (failed) throw failed
    if (!template.data) throw new UserError('Esta plantilla ya no existe.')

    return {
      ...(template.data as ProposalTemplateDetails),
      sections: sections.data || [],
      items: items.data || [],
    }
  }, [])

  return {
    templates,
    loading,
    error,
    refresh: fetchTemplates,
    fetchTemplateDetails,
  }
}
