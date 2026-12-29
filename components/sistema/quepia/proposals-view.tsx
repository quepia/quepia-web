"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import {
  FileText,
  Plus,
  Send,
  Copy,
  Trash2,
  Pencil,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Clock,
  Link2,
  DollarSign,
  Sparkles,
  Loader2,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { ProjectWithChildren, ProposalCurrency, ProposalStatus } from "@/types/sistema"
import type { ProposalSummary } from "@/lib/sistema/hooks/useProposals"
import { useProposals, useAllClientAccess, useProposalTemplates } from "@/lib/sistema/hooks"
import { saveProposal, sendProposalEmail, createPaymentFromProposal, saveProposalTemplate } from "@/lib/sistema/actions/proposals"
import { describeError } from "@/lib/sistema/describe-error"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { MoneyInput } from "./money-input"

interface ProposalsViewProps {
  projects: ProjectWithChildren[]
  userId?: string
}

interface SectionDraft {
  temp_id: string
  title: string
  description: string
  moodboard_links: { label: string; url: string }[]
}

interface ItemDraft {
  temp_id: string
  section_temp_id: string
  title: string
  description: string
  // Tal como se escribieron: se convierten al sumar y al guardar.
  quantity: string
  unit_price: string
}

const lineTotal = (item: ItemDraft) => Math.round((parseMoney(item.quantity) ?? 0) * (parseMoney(item.unit_price) ?? 0) * 100) / 100

const CURRENCIES: ProposalCurrency[] = ["ARS", "USD", "EUR"]

const STATUS_LABELS: Record<ProposalStatus, string> = {
  draft: "Borrador",
  sent: "Enviada",
  changes_requested: "Cambios solicitados",
  accepted: "Aceptada",
  rejected: "Rechazada",
}

const STATUS_STYLES: Record<ProposalStatus, string> = {
  draft: "text-white/60 bg-white/5",
  sent: "text-cyan-300 bg-cyan-500/10",
  changes_requested: "text-yellow-400 bg-yellow-500/10",
  accepted: "text-green-400 bg-green-500/10",
  rejected: "text-red-400 bg-red-500/10",
}

const EMPTY_FORM = {
  title: "",
  summary: "",
  project_id: "",
  client_access_id: "",
  client_name: "",
  client_email: "",
  currency: "ARS" as ProposalCurrency,
  auto_create_payment: false,
}

type StoredSection = { id: string; title: string; description: string | null; moodboard_links?: { label: string; url: string }[] | null }
type StoredItem = { id: string; section_id: string | null; title: string; description: string | null; quantity: number; unit_price: number }

function toDrafts(storedSections: StoredSection[], storedItems: StoredItem[]): { sections: SectionDraft[]; items: ItemDraft[] } {
  const sections = storedSections.map((section) => ({
    temp_id: section.id,
    title: section.title,
    description: section.description || "",
    moodboard_links: section.moodboard_links || [],
  }))
  const known = new Set(sections.map((section) => section.temp_id))
  // Un ítem sin sección suma en el total: hay que poder verlo y editarlo.
  if (storedItems.some((item) => !item.section_id || !known.has(item.section_id))) {
    sections.push({ temp_id: "sin-seccion", title: "Otros", description: "", moodboard_links: [] })
  }
  return {
    sections,
    items: storedItems.map((item) => ({
      temp_id: item.id,
      section_temp_id: item.section_id && known.has(item.section_id) ? item.section_id : "sin-seccion",
      title: item.title,
      description: item.description || "",
      quantity: moneyToInput(item.quantity),
      unit_price: moneyToInput(item.unit_price),
    })),
  }
}

function flattenProjects(projects: ProjectWithChildren[]): { id: string; nombre: string; color: string }[] {
  const result: { id: string; nombre: string; color: string }[] = []
  const walk = (list: ProjectWithChildren[]) => {
    list.forEach((p) => {
      if (p.icon !== "folder") {
        result.push({ id: p.id, nombre: p.nombre, color: p.color })
      }
      if (p.children?.length) walk(p.children)
    })
  }
  walk(projects)
  return result
}

export function ProposalsView({ projects }: ProposalsViewProps) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const searchParams = useSearchParams()
  const { proposals, loading, error, refresh, fetchProposalDetails, deleteProposal } = useProposals()
  const { clients, error: clientsError } = useAllClientAccess()
  const { templates, refresh: refreshTemplates, fetchTemplateDetails } = useProposalTemplates()

  const projectOptions = useMemo(() => flattenProjects(projects), [projects])

  const [filterProject, setFilterProject] = useState<string>("all")
  const [filterStatus, setFilterStatus] = useState<string>("all")
  const [search, setSearch] = useState("")

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  // Propuesta con una acción en curso (abrir, enviar, cobrar o eliminar).
  const [busyId, setBusyId] = useState<string | null>(null)
  const savedDraft = useRef("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [sourceMode, setSourceMode] = useState<"project" | "client">("project")
  const [form, setForm] = useState(EMPTY_FORM)

  const [sections, setSections] = useState<SectionDraft[]>([])
  const [items, setItems] = useState<ItemDraft[]>([])
  const [storedTotal, setStoredTotal] = useState(0)
  const [status, setStatus] = useState<ProposalStatus>("draft")
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("")
  const [templateName, setTemplateName] = useState("")
  const [showAIModal, setShowAIModal] = useState(false)
  const [isGeneratingProposal, setIsGeneratingProposal] = useState(false)
  const [aiError, setAiError] = useState("")
  const [aiInputs, setAiInputs] = useState({
    proyecto: "",
    cliente: "",
    contexto: "",
    objetivos: "",
    funcionalidades: "",
    plazo: "",
    moneda: "ARS",
    rango: "",
  })

  const filtered = useMemo(() => {
    return proposals.filter((proposal) => {
      const matchesProject = filterProject === "all" || proposal.project_id === filterProject
      const matchesStatus = filterStatus === "all" || proposal.status === filterStatus
      const term = search.trim().toLowerCase()
      const matchesSearch = !term ||
        proposal.title.toLowerCase().includes(term) ||
        (proposal.client_name || "").toLowerCase().includes(term) ||
        (proposal.client_email || "").toLowerCase().includes(term) ||
        (proposal.project?.nombre || "").toLowerCase().includes(term)
      return matchesProject && matchesStatus && matchesSearch
    })
  }, [proposals, filterProject, filterStatus, search])

  const totalAmount = useMemo(() => {
    // Una propuesta vieja puede tener importe sin ítems: se conserva.
    return items.length > 0 ? items.reduce((sum, item) => sum + lineTotal(item), 0) : storedTotal
  }, [items, storedTotal])

  const openForm = (draft: { form: typeof form; sections: SectionDraft[]; items: ItemDraft[] }) => {
    setForm(draft.form)
    setSections(draft.sections)
    setItems(draft.items)
    setSelectedTemplateId("")
    setTemplateName("")
    savedDraft.current = JSON.stringify([draft.form, draft.sections, draft.items])
    setIsModalOpen(true)
  }

  const openNew = () => {
    setEditingId(null)
    setStatus("draft")
    setStoredTotal(0)
    setSourceMode("project")
    openForm({ form: EMPTY_FORM, sections: [], items: [] })
  }

  const closeForm = async () => {
    if (isSaving) return
    if (JSON.stringify([form, sections, items]) !== savedDraft.current) {
      const discard = await confirm({
        title: "¿Cerrar sin guardar?",
        description: "Se pierden los cambios de esta propuesta.",
        confirmText: "Cerrar sin guardar",
        cancelText: "Seguir editando",
        tone: "danger",
      })
      if (!discard) return
    }
    setIsModalOpen(false)
  }

  const openEdit = async (proposalId: string) => {
    setBusyId(proposalId)
    try {
      const details = await fetchProposalDetails(proposalId)
      setEditingId(details.id)
      setStatus(details.status)
      setStoredTotal(Number(details.total_amount || 0))
      openForm({
        form: {
          title: details.title,
          summary: details.summary || "",
          project_id: details.project_id || "",
          client_access_id: details.client_access_id || "",
          client_name: details.client_name || "",
          client_email: details.client_email || "",
          currency: details.currency || "ARS",
          auto_create_payment: details.auto_create_payment || false,
        },
        ...toDrafts(details.sections || [], details.items || []),
      })
    } catch (err) {
      toast({ title: "No se pudo abrir la propuesta", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  // Enlace directo a una propuesta (por ejemplo, desde el CRM).
  const linkedId = searchParams.get("proposal")
  const openLinked = useRef(openEdit)
  useEffect(() => {
    openLinked.current = openEdit
  })
  useEffect(() => {
    if (!linkedId) return
    void openLinked.current(linkedId)
    const url = new URL(window.location.href)
    url.searchParams.delete("proposal")
    window.history.replaceState({}, "", url)
  }, [linkedId])

  const applyTemplate = async () => {
    if (!selectedTemplateId) return
    if (sections.length > 0 || items.length > 0) {
      const replace = await confirm({
        title: "¿Reemplazar las secciones?",
        description: "La plantilla reemplaza las secciones e ítems que ya cargaste.",
        confirmText: "Reemplazar",
      })
      if (!replace) return
    }
    try {
      const template = await fetchTemplateDetails(selectedTemplateId)
      setForm((prev) => ({
        ...prev,
        title: prev.title || template.name,
        summary: prev.summary || template.description || "",
        currency: template.currency || prev.currency,
      }))
      const draft = toDrafts(template.sections, template.items)
      setSections(draft.sections)
      setItems(draft.items)
    } catch (err) {
      toast({ title: "No se pudo aplicar la plantilla", description: describeError(err), variant: "error" })
    }
  }

  /** Los datos listos para guardar, o null si hay algo para corregir. */
  const readContent = () => {
    const parsed = []
    for (const [position, item] of items.entries()) {
      const quantity = parseMoney(item.quantity)
      const unitPrice = parseMoney(item.unit_price)
      if (!item.title.trim() || quantity === null || quantity <= 0 || unitPrice === null || unitPrice < 0) {
        toast({
          title: `Revisá el ítem «${item.title.trim() || "sin título"}»`,
          description: "Necesita un título, una cantidad mayor que cero y un precio.",
          variant: "error",
        })
        return null
      }
      parsed.push({
        section_temp_id: item.section_temp_id,
        title: item.title.trim(),
        description: item.description.trim() || null,
        quantity,
        unit_price: unitPrice,
        position,
      })
    }
    const untitled = sections.some((section) => !section.title.trim())
    if (untitled) {
      toast({ title: "Falta el título de una sección", variant: "error" })
      return null
    }
    const badLink = sections.flatMap((section) => section.moodboard_links).find((link) => link.url.trim() && !/^https?:\/\//i.test(link.url.trim()))
    if (badLink) {
      toast({ title: "Revisá los enlaces", description: `«${badLink.url}» tiene que empezar con https://`, variant: "error" })
      return null
    }
    return {
      items: parsed,
      sections: sections.map((section, position) => ({
        ...section,
        title: section.title.trim(),
        moodboard_links: section.moodboard_links
          .filter((link) => link.url.trim())
          .map((link) => ({ label: link.label.trim(), url: link.url.trim() })),
        position,
      })),
    }
  }

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      toast({ title: "Escribí un nombre para la plantilla", variant: "error" })
      return
    }
    const content = readContent()
    if (!content) return
    try {
      const result = await saveProposalTemplate({
        name: templateName.trim(),
        description: form.summary.trim() || null,
        currency: form.currency,
        ...content,
      })
      if (!result.success) {
        toast({ title: "No se guardó la plantilla", description: result.error, variant: "error" })
        return
      }
      toast({ title: "Plantilla guardada", variant: "success" })
      setTemplateName("")
      void refreshTemplates()
    } catch (err) {
      toast({ title: "No se guardó la plantilla", description: describeError(err), variant: "error" })
    }
  }

  const applyAIProposal = (parsed: any) => {
    try {
      if (!parsed || !parsed.title || !Array.isArray(parsed.sections)) {
        setAiError("La propuesta generada no tiene un formato válido.")
        return
      }

      const newSections: SectionDraft[] = []
      const newItems: ItemDraft[] = []

      parsed.sections.forEach((section: any, sectionIndex: number) => {
        const sectionId = crypto.randomUUID()
        newSections.push({
          temp_id: sectionId,
          title: section.title || `Sección ${sectionIndex + 1}`,
          description: section.description || "",
          moodboard_links: Array.isArray(section.moodboard_links)
            ? section.moodboard_links.map((l: any) => ({ label: l.label || "Referencia", url: l.url || "" }))
            : [],
        })

        if (Array.isArray(section.items)) {
          section.items.forEach((item: any, itemIndex: number) => {
            newItems.push({
              temp_id: crypto.randomUUID(),
              section_temp_id: sectionId,
              title: item.title || `Item ${itemIndex + 1}`,
              description: item.description || "",
              // Un importe dudoso queda vacío para completarlo, no se adivina.
              quantity: moneyToInput(parseMoney(item.quantity) ?? 1),
              unit_price: moneyToInput(parseMoney(item.unit_price)),
            })
          })
        }
      })

      let finalCurrency = String(parsed.currency || form.currency).toUpperCase().trim()
      if (!['ARS', 'USD', 'EUR'].includes(finalCurrency)) {
        finalCurrency = form.currency
      }

      setForm((prev) => ({
        ...prev,
        title: parsed.title || prev.title,
        summary: parsed.summary || prev.summary,
        currency: finalCurrency as ProposalCurrency,
      }))
      setSections(newSections)
      setItems(newItems)
      setShowAIModal(false)
      setAiError("")
    } catch (err) {
      console.error("No se pudo aplicar la propuesta generada", err)
      setAiError("La propuesta generada no tiene un formato válido.")
    }
  }

  const generateAIProposal = async () => {
    setIsGeneratingProposal(true)
    setAiError("")
    try {
      const response = await fetch("/api/ai/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(aiInputs),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || "No se pudo generar la propuesta.")
      applyAIProposal(data.proposal)
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "No se pudo generar la propuesta.")
    } finally {
      setIsGeneratingProposal(false)
    }
  }

  const addSection = () => {
    setSections((prev) => [
      ...prev,
      {
        temp_id: crypto.randomUUID(),
        title: "Nueva sección",
        description: "",
        moodboard_links: [],
      },
    ])
  }

  const updateSection = (temp_id: string, patch: Partial<SectionDraft>) => {
    setSections((prev) => prev.map((s) => (s.temp_id === temp_id ? { ...s, ...patch } : s)))
  }

  const addMoodboardLink = (temp_id: string) => {
    setSections((prev) =>
      prev.map((s) =>
        s.temp_id === temp_id
          ? { ...s, moodboard_links: [...s.moodboard_links, { label: "", url: "" }] }
          : s
      )
    )
  }

  const updateMoodboardLink = (temp_id: string, index: number, patch: { label?: string; url?: string }) => {
    setSections((prev) =>
      prev.map((s) => {
        if (s.temp_id !== temp_id) return s
        const nextLinks = s.moodboard_links.map((link, i) => (i === index ? { ...link, ...patch } : link))
        return { ...s, moodboard_links: nextLinks }
      })
    )
  }

  const removeMoodboardLink = (temp_id: string, index: number) => {
    setSections((prev) =>
      prev.map((s) => {
        if (s.temp_id !== temp_id) return s
        return { ...s, moodboard_links: s.moodboard_links.filter((_, i) => i !== index) }
      })
    )
  }

  const removeSection = async (temp_id: string) => {
    const count = items.filter((i) => i.section_temp_id === temp_id).length
    if (count > 0) {
      const accepted = await confirm({
        title: "¿Quitar esta sección?",
        description: `También se ${count === 1 ? "quita su ítem" : `quitan sus ${count} ítems`}.`,
        confirmText: "Quitar",
        tone: "danger",
      })
      if (!accepted) return
    }
    setSections((prev) => prev.filter((s) => s.temp_id !== temp_id))
    setItems((prev) => prev.filter((i) => i.section_temp_id !== temp_id))
  }

  const addItem = (section_temp_id: string) => {
    setItems((prev) => [
      ...prev,
      {
        temp_id: crypto.randomUUID(),
        section_temp_id,
        title: "Nuevo ítem",
        description: "",
        quantity: "1",
        unit_price: "",
      },
    ])
  }

  const updateItem = (temp_id: string, patch: Partial<ItemDraft>) => {
    setItems((prev) =>
      prev.map((i) => {
        if (i.temp_id !== temp_id) return i
        return { ...i, ...patch }
      })
    )
  }

  const removeItem = (temp_id: string) => {
    setItems((prev) => prev.filter((i) => i.temp_id !== temp_id))
  }

  const handleClientSelect = (clientId: string) => {
    const client = clients.find((c) => c.id === clientId)
    if (!client) return
    setForm((prev) => ({
      ...prev,
      client_access_id: client.id,
      client_name: client.nombre,
      client_email: client.email,
      project_id: client.project_id || prev.project_id,
    }))
  }

  const handleProjectSelect = (projectId: string) => {
    setForm((prev) => ({
      ...prev,
      project_id: projectId,
    }))
  }

  const save = async () => {
    if (!form.title.trim()) {
      toast({ title: "Falta el título de la propuesta", variant: "error" })
      return
    }
    const content = readContent()
    if (!content) return
    if (status === "accepted") {
      const accepted = await confirm({
        title: "El cliente ya aceptó esta propuesta",
        description: "Si la guardás, va a ver los cambios en su enlace. El cobro que ya exista no se modifica.",
        confirmText: "Guardar igual",
      })
      if (!accepted) return
    }

    setIsSaving(true)
    try {
      const result = await saveProposal({
        proposal: {
          id: editingId || undefined,
          title: form.title.trim(),
          summary: form.summary.trim() || null,
          project_id: form.project_id || null,
          client_access_id: form.client_access_id || null,
          client_name: form.client_name.trim() || null,
          client_email: form.client_email.trim() || null,
          currency: form.currency,
          total_amount: totalAmount,
          auto_create_payment: form.auto_create_payment && form.currency !== "EUR",
        },
        ...content,
      })
      if (!result.success) {
        toast({ title: "No se guardó la propuesta", description: result.error, variant: "error" })
        return
      }
      toast({ title: "Propuesta guardada", variant: "success" })
      setIsModalOpen(false)
      void refresh()
    } catch (err) {
      toast({ title: "No se guardó la propuesta", description: describeError(err), variant: "error" })
    } finally {
      setIsSaving(false)
    }
  }

  const handleSend = async (proposal: ProposalSummary) => {
    const email = proposal.client_email?.trim()
    if (!email) {
      toast({ title: "Falta el correo del cliente", description: "Editá la propuesta y completalo para poder enviarla.", variant: "error" })
      return
    }
    const accepted = await confirm({
      title: proposal.sent_at ? "¿Volver a enviar la propuesta?" : "¿Enviar la propuesta?",
      description: `«${proposal.title}», por ${formatMoney(proposal.total_amount, proposal.currency)}, va a ${email}.`,
      confirmText: "Enviar",
    })
    if (!accepted) return

    setBusyId(proposal.id)
    try {
      const result = await sendProposalEmail(proposal.id, email)
      if (!result.success) {
        toast({ title: "No se envió la propuesta", description: result.error, variant: "error" })
      } else if (result.warning) {
        toast({ title: "Propuesta enviada", description: result.warning, variant: "warning" })
      } else {
        toast({ title: "Propuesta enviada", description: `Salió para ${email}.`, variant: "success" })
      }
      await refresh()
    } catch {
      toast({ title: "No sabemos si el correo salió", description: "Se cortó la conexión. Fijate si figura como enviada antes de repetir.", variant: "warning" })
      await refresh()
    } finally {
      setBusyId(null)
    }
  }

  const handleCopyLink = async (token: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/propuesta/${token}`)
      toast({ title: "Enlace copiado", variant: "success" })
    } catch {
      toast({ title: "No se pudo copiar el enlace", description: "Abrí la propuesta con «Ver» y copialo desde ahí.", variant: "error" })
    }
  }

  const handleCreatePayment = async (proposal: ProposalSummary) => {
    const accepted = await confirm({
      title: "¿Crear el cobro?",
      description: `Queda pendiente en Contabilidad: ${formatMoney(proposal.total_amount, proposal.currency)} de ${proposal.project?.nombre || proposal.client_name || "este cliente"}.`,
      confirmText: "Crear cobro",
    })
    if (!accepted) return

    setBusyId(proposal.id)
    try {
      const result = await createPaymentFromProposal(proposal.id)
      if (!result.success) {
        toast({ title: "No se creó el cobro", description: result.error, variant: "error" })
      } else {
        toast({ title: result.created ? "Cobro creado" : "El cobro ya existía", description: "Lo encontrás en Contabilidad, en Pagos.", variant: "success" })
      }
      await refresh()
    } catch (err) {
      toast({ title: "No se creó el cobro", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (proposal: ProposalSummary) => {
    const accepted = await confirm({
      title: `¿Eliminar «${proposal.title}»?`,
      description: `Se borran sus secciones, ítems y comentarios, y el enlace del cliente deja de funcionar. No se puede deshacer.${proposal.accounting_payment_id ? " El cobro en Contabilidad se conserva." : ""}`,
      confirmText: "Eliminar",
      tone: "danger",
    })
    if (!accepted) return

    setBusyId(proposal.id)
    try {
      await deleteProposal(proposal.id)
      toast({ title: "Propuesta eliminada", variant: "success" })
    } catch (err) {
      toast({ title: "No se eliminó la propuesta", description: describeError(err), variant: "error" })
    } finally {
      setBusyId(null)
    }
  }

  const clientsForProject = form.project_id
    ? clients.filter((c) => c.project_id === form.project_id)
    : []

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FileText className="h-5 w-5 text-quepia-cyan" />
          <h2 className="text-lg font-semibold text-white">Propuestas</h2>
        </div>
        <button
          onClick={openNew}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-quepia-cyan text-black text-sm font-semibold hover:bg-quepia-cyan/90 transition-colors"
        >
          <Plus className="h-4 w-4" />
          Nueva propuesta
        </button>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por cliente, proyecto o título"
          className="bg-white/[0.05] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 min-w-[220px]"
        />
        <select
          value={filterProject}
          onChange={(e) => setFilterProject(e.target.value)}
          className="bg-white/[0.05] border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
        >
          <option value="all">Todos los proyectos</option>
          {projectOptions.map((p) => (
            <option key={p.id} value={p.id}>{p.nombre}</option>
          ))}
        </select>
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="bg-white/[0.05] border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
        >
          <option value="all">Todos los estados</option>
          {Object.keys(STATUS_LABELS).map((key) => (
            <option key={key} value={key}>{STATUS_LABELS[key as ProposalStatus]}</option>
          ))}
        </select>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">No se pudieron cargar las propuestas. {error}</span>
          <button type="button" onClick={() => void refresh()} className="rounded-md border border-white/10 px-2.5 py-1 text-xs text-white/80 hover:text-white hover:border-white/20">
            Reintentar
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-10">
          <div className="w-6 h-6 border-2 border-quepia-cyan border-t-transparent rounded-full animate-spin" />
        </div>
      ) : error && proposals.length === 0 ? null : filtered.length === 0 ? (
        <div className="text-center py-16 text-white/40">
          {proposals.length === 0 ? "No hay propuestas todavía." : "Ninguna propuesta coincide con los filtros."}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((proposal) => (
            <div key={proposal.id} className="bg-white/[0.03] border border-white/[0.06] rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-white font-semibold">{proposal.title}</h3>
                    <span className={cn("text-[10px] px-2 py-0.5 rounded-full", STATUS_STYLES[proposal.status])}>
                      {STATUS_LABELS[proposal.status]}
                    </span>
                  </div>
                  <p className="text-xs text-white/40">
                    {proposal.client_name || "Sin cliente"} {proposal.client_email ? `• ${proposal.client_email}` : ""}
                  </p>
                  <p className="text-xs text-white/30">
                    {proposal.project?.nombre || "Sin proyecto"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm text-white/60">Total</p>
                  <p className="text-lg font-semibold text-white">{formatMoney(proposal.total_amount, proposal.currency)}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => openEdit(proposal.id)}
                  disabled={busyId === proposal.id}
                  className="disabled:opacity-50 px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] text-white/70 hover:text-white hover:bg-white/[0.08] flex items-center gap-1"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Editar
                </button>
                {proposal.status !== "accepted" && (
                  <button
                    onClick={() => handleSend(proposal)}
                    disabled={busyId === proposal.id}
                    className="px-3 py-1.5 rounded-lg text-xs bg-quepia-cyan/10 text-quepia-cyan hover:bg-quepia-cyan/20 disabled:opacity-50 flex items-center gap-1"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {proposal.sent_at ? "Volver a enviar" : "Enviar"}
                  </button>
                )}
                {proposal.public_token && (
                  <button
                    onClick={() => handleCopyLink(proposal.public_token)}
                    className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] text-white/60 hover:text-white flex items-center gap-1"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copiar enlace
                  </button>
                )}
                {proposal.status === "accepted" && !proposal.accounting_payment_id && (
                  <button
                    onClick={() => handleCreatePayment(proposal)}
                    disabled={proposal.currency === "EUR" || busyId === proposal.id}
                    title={proposal.currency === "EUR" ? "Contabilidad no admite cobros en euros" : undefined}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs flex items-center gap-1",
                      proposal.currency === "EUR"
                        ? "bg-white/5 text-white/30 cursor-not-allowed"
                        : "bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                    )}
                  >
                    <DollarSign className="h-3.5 w-3.5" />
                    Crear cobro
                  </button>
                )}
                <button
                  onClick={() => window.open(`/propuesta/${proposal.public_token}`, "_blank")}
                  className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] text-white/60 hover:text-white flex items-center gap-1"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Ver
                </button>
                <button
                  onClick={() => handleDelete(proposal)}
                  disabled={busyId === proposal.id}
                  className="disabled:opacity-50 px-3 py-1.5 rounded-lg text-xs bg-red-500/10 text-red-400 hover:bg-red-500/20 flex items-center gap-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Eliminar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={closeForm} />
          <div className="relative w-full h-[100svh] sm:h-auto sm:max-w-5xl bg-[#0a0a0a] border-0 sm:border sm:border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl sm:max-h-[90vh] overflow-hidden flex flex-col">
            <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-white">{editingId ? "Editar propuesta" : "Nueva propuesta"}</h3>
                <p className="text-xs text-white/40">Estado actual: {STATUS_LABELS[status]}</p>
              </div>
              <div className="flex items-center gap-2">
                {status === "draft" && <Clock className="h-4 w-4 text-white/40" />}
                {status === "sent" && <AlertCircle className="h-4 w-4 text-cyan-300" />}
                {status === "changes_requested" && <AlertCircle className="h-4 w-4 text-yellow-400" />}
                {status === "accepted" && <CheckCircle2 className="h-4 w-4 text-green-400" />}
                {status === "rejected" && <XCircle className="h-4 w-4 text-red-400" />}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Título</label>
                    <input
                      value={form.title}
                      onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                      className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                      placeholder="Ej: Propuesta de Branding" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Resumen</label>
                    <textarea
                      value={form.summary}
                      onChange={(e) => setForm((prev) => ({ ...prev, summary: e.target.value }))}
                      className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white min-h-[90px]"
                      placeholder="Descripción breve de la propuesta" />
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Plantilla</label>
                    <div className="mt-2 flex gap-2">
                      <select
                        value={selectedTemplateId}
                        onChange={(e) => setSelectedTemplateId(e.target.value)}
                        className="flex-1 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white text-sm"
                      >
                        <option value="">Seleccionar plantilla</option>
                        {templates.map((template) => (
                          <option key={template.id} value={template.id}>{template.name}</option>
                        ))}
                      </select>
                      <button
                        onClick={applyTemplate}
                        disabled={!selectedTemplateId}
                        className={cn(
                          "px-3 py-2 rounded-lg text-xs",
                          selectedTemplateId ? "bg-quepia-cyan/20 text-quepia-cyan" : "bg-white/5 text-white/30 cursor-not-allowed"
                        )}
                      >
                        Aplicar
                      </button>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder="Guardar como plantilla"
                        className="flex-1 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white text-xs placeholder:text-white/30"
                      />
                      <button
                        onClick={handleSaveTemplate}
                        className="px-3 py-2 rounded-lg text-xs bg-white/5 text-white/70 hover:text-white"
                      >
                        Guardar
                      </button>
                    </div>
                    <div className="mt-2">
                      <button
                        onClick={() => {
                          setAiInputs((prev) => ({
                            ...prev,
                            proyecto: prev.proyecto || projectOptions.find((project) => project.id === form.project_id)?.nombre || form.title,
                            cliente: prev.cliente || form.client_name,
                            moneda: form.currency,
                          }))
                          setAiError("")
                          setShowAIModal(true)
                        }}
                        className="w-full px-3 py-2 rounded-lg text-xs bg-white/5 text-white/70 hover:text-white"
                      >
                        <Sparkles className="inline h-3.5 w-3.5 mr-1.5" />
                        Generar con IA
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Origen</label>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => setSourceMode("project")}
                        className={cn(
                          "flex-1 px-3 py-2 rounded-lg text-xs",
                          sourceMode === "project" ? "bg-quepia-cyan/20 text-quepia-cyan" : "bg-white/5 text-white/50"
                        )}
                      >
                        Proyecto
                      </button>
                      <button
                        onClick={() => setSourceMode("client")}
                        className={cn(
                          "flex-1 px-3 py-2 rounded-lg text-xs",
                          sourceMode === "client" ? "bg-quepia-cyan/20 text-quepia-cyan" : "bg-white/5 text-white/50"
                        )}
                      >
                        Cliente
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Proyecto</label>
                    <select
                      value={form.project_id}
                      onChange={(e) => handleProjectSelect(e.target.value)}
                      className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                    >
                      <option value="">Sin proyecto</option>
                      {projectOptions.map((p) => (
                        <option key={p.id} value={p.id}>{p.nombre}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Cliente</label>
                    <select
                      value={form.client_access_id}
                      onChange={(e) => handleClientSelect(e.target.value)}
                      className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                    >
                      <option value="">{clientsError ? "No se pudieron cargar los clientes" : "Seleccionar cliente"}</option>
                      {(sourceMode === "client" ? clients : clientsForProject).map((client) => (
                        <option key={client.id} value={client.id}>
                          {client.nombre} ({client.email})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Email</label>
                      <input
                        value={form.client_email}
                        onChange={(e) => setForm((prev) => ({ ...prev, client_email: e.target.value }))}
                        className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                        placeholder="cliente@email.com"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Nombre</label>
                      <input
                        value={form.client_name}
                        onChange={(e) => setForm((prev) => ({ ...prev, client_name: e.target.value }))}
                        className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                        placeholder="Nombre del cliente"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-white/60 uppercase tracking-wider">Moneda</label>
                    <select
                      value={form.currency}
                      onChange={(e) => setForm((prev) => ({ ...prev, currency: e.target.value as ProposalCurrency }))}
                      className="mt-2 w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white"
                    >
                      {CURRENCIES.map((currency) => (
                        <option key={currency} value={currency}>{currency}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={form.auto_create_payment}
                      onChange={(e) => setForm((prev) => ({ ...prev, auto_create_payment: e.target.checked }))}
                      disabled={form.currency === "EUR"}
                      className="h-4 w-4"
                    />
                    <span className={cn("text-sm", form.currency === "EUR" ? "text-white/30" : "text-white/60")}>
                      Crear el cobro pendiente al aceptar
                    </span>
                  </div>
                  {form.auto_create_payment && form.currency !== "EUR" && !form.project_id && (
                    <p className="text-xs text-amber-300">Elegí un proyecto: sin él no se puede crear el cobro.</p>
                  )}
                  {form.currency === "EUR" && (
                    <p className="text-xs text-white/30">Contabilidad no admite cobros en euros.</p>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">Secciones e ítems</h4>
                  <button
                    onClick={addSection}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white/[0.05] text-white/70 hover:text-white"
                  >
                    + Agregar sección
                  </button>
                </div>

                {sections.length === 0 ? (
                  <div className="text-sm text-white/40">Agregá al menos una sección para empezar.</div>
                ) : (
                  <div className="space-y-4">
                    {sections.map((section) => (
                      <div key={section.temp_id} className="border border-white/10 rounded-xl p-4 space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 space-y-2">
                            <input
                              value={section.title}
                              onChange={(e) => updateSection(section.temp_id, { title: e.target.value })}
                              className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white text-sm"
                            />
                            <textarea
                              value={section.description}
                              onChange={(e) => updateSection(section.temp_id, { description: e.target.value })}
                              className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-white text-xs min-h-[60px]"
                            />
                          </div>
                          <button
                            onClick={() => removeSection(section.temp_id)}
                            className="text-xs text-red-400 hover:text-red-300"
                          >
                            Eliminar
                          </button>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="text-xs text-white/40 uppercase tracking-wider">Moodboards / Ejemplos</p>
                            <button
                              onClick={() => addMoodboardLink(section.temp_id)}
                              className="text-xs text-white/50 hover:text-white"
                            >
                              + Agregar link
                            </button>
                          </div>
                          {section.moodboard_links.length === 0 ? (
                            <p className="text-xs text-white/30">No hay links cargados.</p>
                          ) : (
                            <div className="space-y-2">
                              {section.moodboard_links.map((link, index) => (
                                <div key={`${section.temp_id}-${index}`} className="grid grid-cols-1 lg:grid-cols-[1fr_2fr_auto] gap-2">
                                  <input
                                    value={link.label}
                                    onChange={(e) => updateMoodboardLink(section.temp_id, index, { label: e.target.value })}
                                    className="bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                                    placeholder="Etiqueta"
                                  />
                                  <input
                                    value={link.url}
                                    onChange={(e) => updateMoodboardLink(section.temp_id, index, { url: e.target.value })}
                                    className="bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                                    placeholder="https://..."
                                  />
                                  <button
                                    onClick={() => removeMoodboardLink(section.temp_id, index)}
                                    className="text-xs text-red-400 hover:text-red-300"
                                  >
                                    Quitar
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-2">
                          {items.filter((i) => i.section_temp_id === section.temp_id).map((item) => (
                            <div key={item.temp_id} className="grid grid-cols-1 lg:grid-cols-7 gap-2 bg-white/[0.03] border border-white/5 rounded-lg p-3">
                              <input
                                value={item.title}
                                onChange={(e) => updateItem(item.temp_id, { title: e.target.value })}
                                aria-label="Título del ítem"
                                placeholder="Título"
                                className="lg:col-span-2 bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                              />
                              <input
                                value={item.description}
                                onChange={(e) => updateItem(item.temp_id, { description: e.target.value })}
                                aria-label="Descripción del ítem"
                                placeholder="Descripción"
                                className="lg:col-span-2 bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                              />
                              <MoneyInput
                                value={item.quantity}
                                onValueChange={(quantity) => updateItem(item.temp_id, { quantity })}
                                aria-label="Cantidad"
                                placeholder="Cantidad"
                                className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                              />
                              <MoneyInput
                                value={item.unit_price}
                                onValueChange={(unit_price) => updateItem(item.temp_id, { unit_price })}
                                currency={form.currency}
                                aria-label="Precio unitario"
                                placeholder="Precio"
                                className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1.5 text-white text-xs"
                              />
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-white/70">{formatMoney(lineTotal(item), form.currency)}</span>
                                <button
                                  onClick={() => removeItem(item.temp_id)}
                                  className="text-xs text-red-400 hover:text-red-300"
                                >
                                  Quitar
                                </button>
                              </div>
                            </div>
                          ))}
                          <button
                            onClick={() => addItem(section.temp_id)}
                            className="text-xs text-white/50 hover:text-white"
                          >
                            + Agregar ítem
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-5 border-t border-white/10 flex items-center justify-between">
              <div className="text-sm text-white/60">
                Total: <span className="text-white font-semibold">{formatMoney(totalAmount, form.currency)}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={closeForm}
                  className="px-4 py-2 rounded-lg text-sm bg-white/5 text-white/60 hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  onClick={save}
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg text-sm bg-quepia-cyan text-black font-semibold hover:bg-quepia-cyan/90"
                >
                  {isSaving ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAIModal && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setShowAIModal(false)} />
          <div className="relative w-full h-[100svh] sm:h-auto sm:max-w-3xl bg-[#0a0a0a] border-0 sm:border sm:border-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl sm:max-h-[90vh] overflow-hidden flex flex-col">
            <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-white">Generar propuesta con IA</h3>
                <p className="text-xs text-white/40 mt-1">Usa tarifarios argentinos como referencia de honorarios.</p>
              </div>
              <button onClick={() => setShowAIModal(false)} className="text-white/40 hover:text-white">Cerrar</button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <input
                  value={aiInputs.proyecto}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, proyecto: e.target.value }))}
                  placeholder="Proyecto (ej: Web inmobiliaria)"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  value={aiInputs.cliente}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, cliente: e.target.value }))}
                  placeholder="Cliente (ej: Inmobiliaria X)"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  value={aiInputs.contexto}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, contexto: e.target.value }))}
                  placeholder="Contexto / mercado"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  value={aiInputs.objetivos}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, objetivos: e.target.value }))}
                  placeholder="Objetivos"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  value={aiInputs.funcionalidades}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, funcionalidades: e.target.value }))}
                  placeholder="Funcionalidades / alcance"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  value={aiInputs.plazo}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, plazo: e.target.value }))}
                  placeholder="Plazo estimado"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
                <select
                  value={aiInputs.moneda}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, moneda: e.target.value }))}
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                >
                  <option value="ARS">ARS</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
                <input
                  value={aiInputs.rango}
                  onChange={(e) => setAiInputs((prev) => ({ ...prev, rango: e.target.value }))}
                  placeholder="Rango de inversión (opcional)"
                  className="bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white"
                />
              </div>

              <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs text-white/55 space-y-2">
                <p>La IA consulta ARDG, Tarifario Digital y la Cámara de Diseñadores en Comunicación Visual de Rafaela.</p>
                <p>Los importes son orientativos. Revisá alcance, cantidades y precios antes de enviar la propuesta.</p>
              </div>

              {aiError && <p className="text-sm text-red-300" role="alert">{aiError}</p>}
            </div>

            <div className="p-5 border-t border-white/10 flex items-center justify-end gap-2">
              <button
                onClick={() => setShowAIModal(false)}
                className="px-4 py-2 rounded-lg text-sm bg-white/5 text-white/60 hover:text-white"
              >
                Cancelar
              </button>
              <button
                onClick={generateAIProposal}
                disabled={isGeneratingProposal}
                className="px-4 py-2 rounded-lg text-sm bg-quepia-cyan text-black font-semibold hover:bg-quepia-cyan/90"
              >
                {isGeneratingProposal ? (
                  <><Loader2 className="inline h-4 w-4 mr-2 animate-spin" />Generando...</>
                ) : (
                  <><Sparkles className="inline h-4 w-4 mr-2" />Generar y aplicar</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
