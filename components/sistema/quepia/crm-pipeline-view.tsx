"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Loader2, MoreHorizontal, Plus } from "lucide-react"
import { useCrmPipeline } from "@/lib/sistema/hooks"
import type { CrmLead } from "@/types/sistema"
import { createDraftProposalFromLead, createProjectFromLead } from "@/lib/sistema/actions/crm"
import { describeError } from "@/lib/sistema/describe-error"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { LoadError } from "./load-error"
import { MoneyInput } from "./money-input"
import { BoardPopover, PanelDivider, PanelItem, PanelTitle } from "./board-popover"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal } from "@/components/sistema/ui"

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

const CARD_LINK = "rounded-sm text-sys-soft underline decoration-sys-line underline-offset-4 hover:text-sys-strong [@media(pointer:coarse)]:py-2"

const totalOf = (leads: CrmLead[]) => leads.reduce((sum, lead) => sum + (Number(lead.estimated_budget) || 0), 0)
/** El menú de la última tarjeta queda a la vista dentro de su columna. */
const revealMenu = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: "nearest" })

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

  const total = totalOf(leads)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-3 py-2 sm:px-5">
        <h1 className="text-[15px] font-semibold text-sys-strong">CRM</h1>
        {!loading && leads.length > 0 && (
          <p className="min-w-0 truncate text-[13px] tabular-nums text-sys-dim">
            {leads.length === 1 ? "1 contacto" : `${leads.length} contactos`}{total > 0 && ` · ${formatMoney(total)}`}
          </p>
        )}
        <Button variant="primary" aria-label="Nuevo contacto" onClick={() => openForm(null)} disabled={stages.length === 0} className="ml-auto">
          <Plus className="h-3.5 w-3.5" />
          <span className="max-sm:hidden">Nuevo contacto</span>
        </Button>
      </div>

      {error && <div className="px-3 sm:px-5"><LoadError message={`No se pudieron cargar los contactos. ${error}`} onRetry={() => void refresh()} /></div>}

      {loading ? <Loading label="Cargando contactos" /> : stages.length === 0 ? (
        !error && <EmptyState title="Todavía no hay etapas" description="El tablero necesita al menos una etapa para cargar contactos." />
      ) : (
        <div className="flex min-h-0 flex-1 snap-x gap-1.5 overflow-x-auto px-3 pb-3 [scroll-padding-inline:0.75rem] sm:snap-none sm:px-5">
          {stages.map((stage, stageIndex) => {
            const previous = stages[stageIndex - 1]
            const next = stages[stageIndex + 1]
            const stageLeads = grouped.get(stage.id) || []
            const stageTotal = totalOf(stageLeads)
            return (
              <section key={stage.id} aria-label={stage.name} className="flex w-[84vw] max-w-[304px] shrink-0 snap-start flex-col rounded-xl bg-sys-column sm:w-[304px]">
                <header className="flex h-11 shrink-0 items-center gap-2 px-4 text-[13px]">
                  <h2 className="min-w-0 truncate font-semibold text-sys-strong" title={stage.name}>{stage.name}</h2>
                  <span className="tabular-nums text-sys-dim">{stageLeads.length}</span>
                  {stageTotal > 0 && <span className="ml-auto whitespace-nowrap tabular-nums text-sys-dim">{formatMoney(stageTotal)}</span>}
                </header>
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2 pt-0.5">
                  {stageLeads.length === 0 && <p className="px-2 py-1 text-[12px] text-sys-dim">Sin contactos.</p>}
                  {stageLeads.map((lead) => {
                    const busy = busyId === lead.id
                    const detail = [lead.contact_name, lead.service_interest].filter(Boolean).join(" · ")
                    return (
                      <article
                        key={lead.id}
                        aria-busy={busy}
                        className="relative rounded-lg border border-transparent bg-sys-card px-3 pb-2 pt-2.5 transition-colors hover:bg-sys-hover [body[data-sistema-theme=light]_&]:border-sys-line"
                      >
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={() => openForm(lead)}
                            disabled={busy}
                            title={`Editar ${lead.company_name}`}
                            className="line-clamp-2 min-w-0 flex-1 pt-0.5 text-left text-[14px] font-medium leading-[1.35] text-sys-strong [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-lg"
                          >
                            {lead.company_name}
                          </button>
                          {busy ? <Loader2 className="m-1.5 h-3.5 w-3.5 shrink-0 animate-spin text-sys-dim" aria-label="Guardando" /> : (
                            <div className="relative z-10 -my-1 -mr-1.5 has-[[aria-expanded=true]]:z-20">
                              <BoardPopover
                                label={`Más acciones de ${lead.company_name}`}
                                align="right"
                                triggerClassName="w-8 justify-center px-0 text-sys-dim hover:bg-sys-line/60 [@media(pointer:coarse)]:w-10"
                                trigger={<MoreHorizontal className="h-4 w-4" />}
                              >
                                {(close) => {
                                  const run = (action: () => void) => () => { close(); action() }
                                  return (
                                    <div ref={revealMenu}>
                                      <PanelItem onClick={run(() => openForm(lead))}>Editar</PanelItem>
                                      {!lead.proposal_id && <PanelItem onClick={run(() => void handleCreateProposal(lead))}>Crear propuesta</PanelItem>}
                                      {!lead.project_id && <PanelItem onClick={run(() => void handleCreateProject(lead))}>Crear proyecto</PanelItem>}
                                      {stages.length > 1 && <PanelTitle>Mover a</PanelTitle>}
                                      {stages.filter((item) => item.id !== stage.id).map((item) => (
                                        <PanelItem key={item.id} onClick={run(() => void handleMove(lead, item.id))}>{item.name}</PanelItem>
                                      ))}
                                      <PanelDivider />
                                      <PanelItem danger onClick={run(() => void handleDelete(lead))}>Eliminar</PanelItem>
                                    </div>
                                  )
                                }}
                              </BoardPopover>
                            </div>
                          )}
                        </div>
                        {detail && <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-sys-dim">{detail}</p>}
                        {(lead.proposal_id || lead.project_id) && (
                          <p className="relative z-10 mt-1.5 flex w-fit gap-3 text-[12px]">
                            {lead.proposal_id && <Link href={`/sistema?view=proposals&proposal=${lead.proposal_id}`} className={CARD_LINK}>Ver propuesta</Link>}
                            {/* Carga completa: el tablero todavía no conoce un proyecto recién creado. */}
                            {lead.project_id && <a href={`/sistema?project=${lead.project_id}`} className={CARD_LINK}>Ver proyecto</a>}
                          </p>
                        )}
                        <div className="mt-1 flex items-center">
                          <span className="relative z-10 -ml-2 flex">
                            <IconButton label={previous ? `Mover a ${previous.name}` : "Es la primera etapa"} disabled={!previous || busy} onClick={() => previous && handleMove(lead, previous.id)}>
                              <ArrowLeft className="h-3.5 w-3.5" />
                            </IconButton>
                            <IconButton label={next ? `Mover a ${next.name}` : "Es la última etapa"} disabled={!next || busy} onClick={() => next && handleMove(lead, next.id)}>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </IconButton>
                          </span>
                          <span className={lead.estimated_budget ? "ml-auto text-[13px] font-medium tabular-nums text-sys-strong" : "ml-auto text-[12px] text-sys-dim"}>
                            {lead.estimated_budget ? formatMoney(lead.estimated_budget) : "Sin monto"}
                          </span>
                        </div>
                      </article>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <Modal
        open={showForm}
        title={editingLead ? "Editar contacto" : "Nuevo contacto"}
        onClose={() => void closeForm()}
        footer={
          <>
            <Button variant="ghost" onClick={closeForm} disabled={saving}>Cancelar</Button>
            <Button type="submit" form="crm-lead-form" variant="primary" loading={saving}>{saving ? "Guardando…" : "Guardar"}</Button>
          </>
        }
      >
        <form
          id="crm-lead-form"
          onSubmit={(event) => {
            event.preventDefault()
            void handleSave()
          }}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
        >
          {TEXT_FIELDS.map(({ key, label, type = "text" }) => (
            <Field key={key} label={label}>
              <input
                type={type}
                value={form[key]}
                data-autofocus={key === "company_name" || undefined}
                onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
                className={INPUT}
              />
            </Field>
          ))}
          <Field label="Monto estimado, en pesos">
            <MoneyInput
              value={form.estimated_budget}
              onValueChange={(estimated_budget) => setForm((current) => ({ ...current, estimated_budget }))}
              currency="ARS"
              className={`${INPUT} tabular-nums`}
            />
          </Field>
          <Field label="Notas" className="sm:col-span-2">
            <textarea
              value={form.notes}
              onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
              rows={5}
              className={INPUT}
            />
          </Field>
        </form>
      </Modal>
    </div>
  )
}
