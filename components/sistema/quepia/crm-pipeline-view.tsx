"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { AlertCircle, ArrowLeft, ArrowRight, FilePlus, FolderPlus, Link2, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { useCrmPipeline } from "@/lib/sistema/hooks"
import type { CrmLead } from "@/types/sistema"
import { createDraftProposalFromLead, createProjectFromLead } from "@/lib/sistema/actions/crm"
import { describeError } from "@/lib/sistema/describe-error"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { MoneyInput } from "./money-input"

interface CrmPipelineViewProps {
  userId?: string
}

const EMPTY_FORM = {
  company_name: "",
  contact_name: "",
  email: "",
  phone: "",
  service_interest: "",
  estimated_budget: "",
  notes: "",
}

type LeadForm = typeof EMPTY_FORM

const TEXT_FIELDS: { key: Exclude<keyof LeadForm, "estimated_budget" | "notes">; label: string; type?: string }[] = [
  { key: "company_name", label: "Empresa" },
  { key: "contact_name", label: "Contacto" },
  { key: "email", label: "Correo", type: "email" },
  { key: "phone", label: "Teléfono", type: "tel" },
  { key: "service_interest", label: "Servicio de interés" },
]

const FIELD_CLASS = "mt-1 w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
const CARD_ACTION_CLASS = "text-xs px-2 py-1 rounded bg-white/10 text-white/70 hover:text-white disabled:opacity-50 flex items-center gap-1"

const formFromLead = (lead: CrmLead): LeadForm => ({
  company_name: lead.company_name,
  contact_name: lead.contact_name || "",
  email: lead.email || "",
  phone: lead.phone || "",
  service_interest: lead.service_interest || "",
  estimated_budget: moneyToInput(lead.estimated_budget),
  notes: lead.notes || "",
})

export function CrmPipelineView({ userId }: CrmPipelineViewProps) {
  const { stages, leads, loading, error, refresh, createLead, updateLead, moveLead, deleteLead } = useCrmPipeline()
  const { toast } = useToast()
  const { confirm } = useConfirm()

  const [showForm, setShowForm] = useState(false)
  const [editingLead, setEditingLead] = useState<CrmLead | null>(null)
  const [form, setForm] = useState<LeadForm>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  // Contacto con algo en curso: sus botones esperan.
  const [busyId, setBusyId] = useState<string | null>(null)

  const grouped = useMemo(() => {
    const map = new Map<string, CrmLead[]>(stages.map((stage) => [stage.id, []]))
    leads.forEach((lead) => {
      const column = map.get(lead.status_id || "") ?? map.get(stages[0]?.id)
      column?.push(lead)
    })
    return map
  }, [stages, leads])

  const openForm = (lead: CrmLead | null) => {
    setEditingLead(lead)
    setForm(lead ? formFromLead(lead) : EMPTY_FORM)
    setShowForm(true)
  }

  const closeForm = async () => {
    if (saving) return
    const original = editingLead ? formFromLead(editingLead) : EMPTY_FORM
    if (JSON.stringify(form) !== JSON.stringify(original)) {
      const discard = await confirm({
        title: "¿Cerrar sin guardar?",
        description: "Se pierde lo que cargaste.",
        confirmText: "Cerrar sin guardar",
        cancelText: "Seguir editando",
        tone: "danger",
      })
      if (!discard) return
    }
    setShowForm(false)
  }

  const handleSave = async () => {
    if (!form.company_name.trim()) {
      toast({ title: "Falta el nombre de la empresa", variant: "error" })
      return
    }
    const budget = form.estimated_budget.trim() ? parseMoney(form.estimated_budget) : null
    if (form.estimated_budget.trim() && (budget === null || budget < 0)) {
      toast({ title: "Revisá el monto estimado", description: "Escribilo como 150.000 o 150.000,50.", variant: "error" })
      return
    }

    const values = {
      company_name: form.company_name.trim(),
      contact_name: form.contact_name.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      service_interest: form.service_interest.trim() || null,
      estimated_budget: budget,
      notes: form.notes.trim() || null,
    }
    setSaving(true)
    try {
      if (editingLead) await updateLead(editingLead.id, values)
      else await createLead({ ...values, status_id: stages[0]?.id, owner_id: userId || null })
      toast({ title: "Contacto guardado", variant: "success" })
      setShowForm(false)
    } catch (err) {
      toast({ title: "No se guardó el contacto", description: describeError(err), variant: "error" })
    } finally {
      setSaving(false)
    }
  }

  const handleMove = async (lead: CrmLead, stageId: string) => {
    setBusyId(lead.id)
    try {
      await moveLead(lead, stageId)
    } catch (err) {
      toast({ title: "No se movió el contacto", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (lead: CrmLead) => {
    const keeps = lead.proposal_id || lead.project_id ? " Su propuesta y su proyecto se conservan." : ""
    const accepted = await confirm({
      title: `¿Eliminar a ${lead.company_name}?`,
      description: `Se borran sus datos y notas. No se puede deshacer.${keeps}`,
      confirmText: "Eliminar",
      tone: "danger",
    })
    if (!accepted) return
    setBusyId(lead.id)
    try {
      await deleteLead(lead.id)
      toast({ title: "Contacto eliminado", variant: "success" })
    } catch (err) {
      toast({ title: "No se eliminó el contacto", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  const handleCreateProposal = async (lead: CrmLead) => {
    setBusyId(lead.id)
    try {
      const result = await createDraftProposalFromLead(lead.id)
      if (!result.success) {
        toast({ title: "No se creó la propuesta", description: result.error, variant: "error" })
        return
      }
      toast({
        title: result.created ? "Borrador de propuesta creado" : "Este contacto ya tenía una propuesta",
        description: "Abrila con «Ver propuesta».",
        variant: result.created ? "success" : "info",
      })
      await refresh()
    } catch (err) {
      toast({ title: "No se creó la propuesta", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  const handleCreateProject = async (lead: CrmLead) => {
    const accepted = await confirm({
      title: `¿Crear el proyecto ${lead.company_name}?`,
      description: "Se crea con sus columnas y sus carpetas en Drive.",
      confirmText: "Crear proyecto",
    })
    if (!accepted) return
    setBusyId(lead.id)
    try {
      const result = await createProjectFromLead(lead.id)
      if (!result.success) {
        toast({ title: "No se creó el proyecto", description: result.error, variant: "error" })
        return
      }
      toast({
        title: result.created ? "Proyecto creado" : "Este contacto ya tenía un proyecto",
        description: result.warning || "Abrilo con «Ver proyecto».",
        variant: result.warning ? "warning" : result.created ? "success" : "info",
      })
      await refresh()
    } catch (err) {
      toast({ title: "No se creó el proyecto", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">CRM</h2>
        <button
          onClick={() => openForm(null)}
          disabled={stages.length === 0}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-500/20 text-amber-300 text-sm font-semibold hover:bg-amber-500/30 disabled:opacity-50 transition-colors"
        >
          <Plus className="h-4 w-4" />
          Nuevo contacto
        </button>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">No se pudieron cargar los contactos. {error}</span>
          <button type="button" onClick={() => void refresh()} className="rounded-md border border-white/10 px-2.5 py-1 text-xs text-white/80 hover:text-white hover:border-white/20">
            Reintentar
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10">
          <div className="w-6 h-6 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {stages.map((stage, stageIndex) => {
            const previous = stages[stageIndex - 1]
            const next = stages[stageIndex + 1]
            const stageLeads = grouped.get(stage.id) || []
            return (
              <div key={stage.id} className="bg-white/[0.03] border border-white/[0.06] rounded-xl p-4 flex flex-col gap-3 min-h-[320px]">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs uppercase tracking-wider text-white/40">{stage.name}</h3>
                  <span className="text-xs text-white/30">{stageLeads.length}</span>
                </div>
                <div className="space-y-2">
                  {stageLeads.map((lead) => {
                    const busy = busyId === lead.id
                    return (
                      <div key={lead.id} className="bg-white/[0.05] border border-white/10 rounded-lg p-3 space-y-2">
                        <div>
                          <p className="text-sm text-white/90 font-medium">{lead.company_name}</p>
                          <p className="text-xs text-white/40">{lead.contact_name || "Sin contacto"}</p>
                        </div>
                        <p className="text-xs text-white/40">{lead.service_interest || "Sin servicio"}</p>
                        <p className="text-xs text-white/60 tabular-nums">
                          {lead.estimated_budget ? `Presupuesto: ${formatMoney(lead.estimated_budget)}` : "Sin monto"}
                        </p>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => previous && handleMove(lead, previous.id)}
                            disabled={!previous || busy}
                            aria-label={previous ? `Mover a ${previous.name}` : "Es la primera etapa"}
                            title={previous ? `Mover a ${previous.name}` : undefined}
                            className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30"
                          >
                            <ArrowLeft className="h-3.5 w-3.5 text-white/40" />
                          </button>
                          <button
                            onClick={() => next && handleMove(lead, next.id)}
                            disabled={!next || busy}
                            aria-label={next ? `Mover a ${next.name}` : "Es la última etapa"}
                            title={next ? `Mover a ${next.name}` : undefined}
                            className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30"
                          >
                            <ArrowRight className="h-3.5 w-3.5 text-white/40" />
                          </button>
                          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/40" />}
                          <button onClick={() => openForm(lead)} disabled={busy} aria-label="Editar" title="Editar" className="p-1.5 rounded hover:bg-white/10 ml-auto disabled:opacity-30">
                            <Pencil className="h-3.5 w-3.5 text-white/40" />
                          </button>
                          <button onClick={() => handleDelete(lead)} disabled={busy} aria-label="Eliminar" title="Eliminar" className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30">
                            <Trash2 className="h-3.5 w-3.5 text-red-400" />
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {lead.proposal_id ? (
                            <Link href={`/sistema?view=proposals&proposal=${lead.proposal_id}`} className={CARD_ACTION_CLASS}>
                              <Link2 className="h-3 w-3" />
                              Ver propuesta
                            </Link>
                          ) : (
                            <button onClick={() => handleCreateProposal(lead)} disabled={busy} className={CARD_ACTION_CLASS}>
                              <FilePlus className="h-3 w-3" />
                              Crear propuesta
                            </button>
                          )}
                          {lead.project_id ? (
                            // Carga completa: el tablero todavía no conoce un proyecto recién creado.
                            <a href={`/sistema?project=${lead.project_id}`} className={CARD_ACTION_CLASS}>
                              <Link2 className="h-3 w-3" />
                              Ver proyecto
                            </a>
                          ) : (
                            <button onClick={() => handleCreateProject(lead)} disabled={busy} className={CARD_ACTION_CLASS}>
                              <FolderPlus className="h-3 w-3" />
                              Crear proyecto
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <div className="absolute inset-0 bg-black/70" onClick={closeForm} />
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void handleSave()
            }}
            noValidate
            className="relative w-full h-[100svh] sm:h-auto sm:max-h-[90vh] overflow-y-auto sm:max-w-xl bg-[#0a0a0a] border-0 sm:border sm:border-white/10 sm:rounded-xl p-4 sm:p-6 space-y-4"
          >
            <h3 className="text-lg font-semibold text-white">{editingLead ? "Editar contacto" : "Nuevo contacto"}</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {TEXT_FIELDS.map(({ key, label, type = "text" }) => (
                <label key={key} className="text-xs text-white/60">
                  {label}
                  <input
                    type={type}
                    value={form[key]}
                    onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
                    className={FIELD_CLASS}
                  />
                </label>
              ))}
              <label className="text-xs text-white/60">
                Monto estimado, en pesos
                <MoneyInput
                  value={form.estimated_budget}
                  onValueChange={(estimated_budget) => setForm((current) => ({ ...current, estimated_budget }))}
                  currency="ARS"
                  className={FIELD_CLASS}
                />
              </label>
            </div>
            <label className="block text-xs text-white/60">
              Notas
              <textarea
                value={form.notes}
                onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
                className={`${FIELD_CLASS} min-h-[120px]`}
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={closeForm} disabled={saving} className="px-4 py-2 rounded-lg text-sm bg-white/5 text-white/60 hover:text-white disabled:opacity-50">
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg text-sm bg-amber-500/20 text-amber-300 font-semibold hover:bg-amber-500/30 disabled:opacity-50">
                {saving ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
