'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/sistema/supabase/client'
import { describeError, UserError } from '@/lib/sistema/describe-error'
import type { CrmStage, CrmLead, CrmLeadInsert, CrmLeadUpdate } from '@/types/sistema'

/**
 * Las escrituras lanzan el error para que la vista lo muestre y no cierre el
 * formulario; `error` es solo para la carga.
 */
export function useCrmPipeline() {
  const [stages, setStages] = useState<CrmStage[]>([])
  const [leads, setLeads] = useState<CrmLead[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const supabase = createClient()
      const [stageResult, leadResult] = await Promise.all([
        supabase.from('sistema_crm_stages').select('*').order('position', { ascending: true }),
        supabase.from('sistema_crm_leads').select('*').order('created_at', { ascending: false }),
      ])
      const failed = stageResult.error || leadResult.error
      if (failed) throw failed
      setStages((stageResult.data || []) as CrmStage[])
      setLeads((leadResult.data || []) as CrmLead[])
      setError(null)
    } catch (err) {
      console.error('[crm] cargar:', err)
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const createLead = useCallback(async (lead: CrmLeadInsert): Promise<void> => {
    const { data, error: insertError } = await createClient()
      .from('sistema_crm_leads')
      .insert(lead)
      .select()
      .single()
    if (insertError) throw insertError
    setLeads((current) => [data as CrmLead, ...current])
  }, [])

  const updateLead = useCallback(async (id: string, updates: CrmLeadUpdate): Promise<void> => {
    const { data, error: updateError } = await createClient()
      .from('sistema_crm_leads')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle()
    if (updateError) throw updateError
    if (!data) throw new UserError('El contacto ya no existe o no tenés permiso para editarlo.')
    setLeads((current) => current.map((lead) => (lead.id === id ? (data as CrmLead) : lead)))
  }, [])

  /** Mueve la tarjeta al instante y la devuelve a su lugar si no se guardó. */
  const moveLead = useCallback(async (lead: CrmLead, stageId: string): Promise<void> => {
    const place = (statusId: string | null) =>
      setLeads((current) => current.map((item) => (item.id === lead.id ? { ...item, status_id: statusId } : item)))
    place(stageId)
    try {
      await updateLead(lead.id, { status_id: stageId })
    } catch (err) {
      place(lead.status_id ?? null)
      throw err
    }
  }, [updateLead])

  const deleteLead = useCallback(async (id: string): Promise<void> => {
    const { data, error: deleteError } = await createClient()
      .from('sistema_crm_leads')
      .delete()
      .eq('id', id)
      .select('id')
    if (deleteError) throw deleteError
    if (!data?.length) throw new UserError('El contacto ya no existe o no tenés permiso para eliminarlo.')
    setLeads((current) => current.filter((lead) => lead.id !== id))
  }, [])

  return { stages, leads, loading, error, refresh, createLead, updateLead, moveLead, deleteLead }
}
