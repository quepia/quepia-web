"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2, MoreHorizontal, Plus, Search, Sparkles, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { ProjectWithChildren, ProposalCurrency, ProposalStatus } from "@/types/sistema"
import type { ProposalSummary } from "@/lib/sistema/hooks/useProposals"
import { useProposals, useAllClientAccess, useProposalTemplates } from "@/lib/sistema/hooks"
import { saveProposal, sendProposalEmail, createPaymentFromProposal, saveProposalTemplate } from "@/lib/sistema/actions/proposals"
import { describeError } from "@/lib/sistema/describe-error"
import { formatMoney, moneyToInput, parseMoney } from "@/lib/sistema/money"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, PageHeader, Segmented, Status, SURFACE, type Tone } from "@/components/sistema/ui"
import { BoardPopover, PanelDivider, PanelItem, PanelTitle } from "./board-popover"
import { LoadError } from "./load-error"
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

const STATUS_TONES: Record<ProposalStatus, Tone> = {
  draft: "dim",
  sent: "default",
  changes_requested: "warn",
  accepted: "ok",
  rejected: "dim",
}

/** La fecha que explica el estado: cuándo se envió, se aceptó o se creó. */
function statusDate(proposal: ProposalSummary) {
  const dates: Record<ProposalStatus, string | null> = {
    draft: null,
    sent: proposal.sent_at,
    changes_requested: proposal.changes_requested_at,
    accepted: proposal.accepted_at,
    rejected: proposal.rejected_at,
  }
  const date = new Date(dates[proposal.status] || proposal.created_at)
  const zone = { timeZone: "America/Argentina/Cordoba" } as const
  const sameYear = date.toLocaleDateString("es-AR", { year: "numeric", ...zone }) === new Date().toLocaleDateString("es-AR", { year: "numeric", ...zone })
  return date.toLocaleDateString("es-AR", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), ...zone }).replace(/ de /g, " ")
}

/** Crece con el texto; el tope evita que un campo tape al resto. */
const TEXTAREA = cn(INPUT, "block resize-y leading-5 [field-sizing:content] max-h-80")
const ROW_GRID = "md:grid-cols-[minmax(0,1fr)_136px_92px_128px_136px]"
const ITEM_GRID = "grid-cols-[72px_minmax(0,1fr)_minmax(84px,auto)_32px] md:grid-cols-[minmax(0,1fr)_72px_128px_112px_32px]"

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

  const applyTemplate = async (templateId: string) => {
    if (sections.length > 0 || items.length > 0) {
      const replace = await confirm({
        title: "¿Reemplazar las secciones?",
        description: "La plantilla reemplaza las secciones e ítems que ya cargaste.",
        confirmText: "Reemplazar",
      })
      if (!replace) return
    }
    try {
      const template = await fetchTemplateDetails(templateId)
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

  const statusCounts = useMemo(() => {
    const counts = {} as Partial<Record<ProposalStatus, number>>
    proposals.forEach(({ status }) => { counts[status] = (counts[status] || 0) + 1 })
    return counts
  }, [proposals])
  const isFiltering = filterProject !== "all" || filterStatus !== "all" || search.trim() !== ""

  const openAI = () => {
    setAiInputs((prev) => ({
      ...prev,
      proyecto: prev.proyecto || projectOptions.find((project) => project.id === form.project_id)?.nombre || form.title,
      cliente: prev.cliente || form.client_name,
      moneda: form.currency,
    }))
    setAiError("")
    setShowAIModal(true)
  }

  const setField = (patch: Partial<typeof EMPTY_FORM>) => setForm((prev) => ({ ...prev, ...patch }))
  const setAi = (patch: Partial<typeof aiInputs>) => setAiInputs((prev) => ({ ...prev, ...patch }))

  return (
    <Page className="pb-32 sm:pb-32">
      <PageHeader
        title="Propuestas"
        actions={<Button variant="primary" onClick={openNew}><Plus className="h-3.5 w-3.5" aria-hidden /> Nueva propuesta</Button>}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-sys-column px-2.5 text-sys-dim focus-within:shadow-[inset_0_0_0_1px_rgb(var(--sys-accent)/0.7)] sm:w-64 sm:flex-none [@media(pointer:coarse)]:h-10">
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar título, cliente o proyecto"
            aria-label="Buscar propuestas"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-sys-strong placeholder:text-sys-dim focus:!outline-none"
          />
        </label>
        <select
          value={filterProject}
          onChange={(e) => setFilterProject(e.target.value)}
          aria-label="Filtrar por proyecto"
          className={cn(INPUT, "h-8 w-auto max-w-[45%] border-transparent py-0 sm:max-w-52 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:py-0")}
        >
          <option value="all">Todos los proyectos</option>
          {projectOptions.map((p) => (
            <option key={p.id} value={p.id}>{p.nombre}</option>
          ))}
        </select>
        <div role="group" aria-label="Filtrar por estado" className="flex w-full gap-1 overflow-x-auto [scrollbar-width:none] lg:w-auto">
          {(Object.keys(STATUS_LABELS) as ProposalStatus[]).map((key) => {
            const active = filterStatus === key
            if (!statusCounts[key] && !active) return null
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilterStatus(active ? "all" : key)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-card [@media(pointer:coarse)]:h-10",
                  active && "bg-sys-strong text-sys-column hover:bg-sys-strong",
                )}
              >
                {STATUS_LABELS[key]}
                <span className={cn("tabular-nums", active ? "opacity-70" : key === "changes_requested" ? "font-medium text-sys-warn" : "text-sys-dim")}>{statusCounts[key] || 0}</span>
              </button>
            )
          })}
        </div>
      </div>

      {error && <LoadError message={`No se pudieron cargar las propuestas. ${error}`} onRetry={() => void refresh()} />}

      {loading ? <Loading label="Cargando propuestas" /> : error && proposals.length === 0 ? null : filtered.length === 0 ? (
        proposals.length === 0 ? (
          <EmptyState
            title="Todavía no hay propuestas"
            description="Armá la primera desde cero, con una plantilla o con IA. El cliente la recibe por correo y la acepta desde su enlace."
          />
        ) : (
          <EmptyState
            title="Ninguna propuesta coincide con los filtros"
            action={isFiltering && <Button onClick={() => { setSearch(""); setFilterProject("all"); setFilterStatus("all") }}>Quitar filtros</Button>}
          />
        )
      ) : (
        <div className={SURFACE}>
          <div aria-hidden className={cn("hidden gap-4 border-b border-sys-line px-4 py-2 text-[12px] text-sys-dim md:grid", ROW_GRID)}>
            <span>Propuesta</span><span>Estado</span><span>Fecha</span><span className="text-right">Monto</span><span />
          </div>
          <ul className="divide-y divide-sys-line/60">
            {filtered.map((proposal) => {
              const busy = busyId === proposal.id
              const canCharge = proposal.status === "accepted" && !proposal.accounting_payment_id
              const people = [proposal.client_name || proposal.client_email || "Sin cliente", proposal.project?.nombre || "Sin proyecto"]
              return (
                <li key={proposal.id} className={cn("relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[13px] transition-colors last:rounded-b-lg hover:bg-sys-hover", ROW_GRID)}>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => void openEdit(proposal.id)}
                      disabled={busy}
                      className="block max-w-full text-left font-medium text-sys-strong after:absolute after:inset-0 max-md:line-clamp-2 md:truncate"
                    >
                      {proposal.title}
                    </button>
                    <p className="truncate text-[12px] text-sys-dim" title={proposal.client_email || undefined}>{people.join(" · ")}</p>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-2 max-md:order-3">
                    <Status tone={STATUS_TONES[proposal.status]}>{STATUS_LABELS[proposal.status]}</Status>
                    <span className="text-[12px] tabular-nums text-sys-dim md:hidden">{statusDate(proposal)}</span>
                    {proposal.accounting_payment_id && <span className="text-[12px] text-sys-dim md:w-full">Cobro creado</span>}
                  </div>
                  <span className="hidden tabular-nums text-sys-dim md:block">{statusDate(proposal)}</span>
                  <span className="text-right font-medium tabular-nums text-sys-strong max-md:order-2 max-md:self-start">{formatMoney(proposal.total_amount, proposal.currency)}</span>
                  <div className="relative flex items-center justify-end gap-1 max-md:order-4">
                    {proposal.status === "draft" && <Button onClick={() => void handleSend(proposal)} disabled={busy}>Enviar</Button>}
                    {canCharge && proposal.currency !== "EUR" && <Button onClick={() => void handleCreatePayment(proposal)} disabled={busy}>Crear cobro</Button>}
                    <BoardPopover
                      label={`Más acciones de ${proposal.title}`}
                      align="right"
                      triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10"
                      trigger={busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MoreHorizontal className="h-4 w-4" aria-hidden />}
                    >
                      {(close) => (
                        <>
                          <PanelItem disabled={busy} onClick={() => { close(); void openEdit(proposal.id) }}>Editar</PanelItem>
                          <PanelItem onClick={() => { close(); window.open(`/propuesta/${proposal.public_token}`, "_blank") }}>Ver como el cliente</PanelItem>
                          {proposal.public_token && <PanelItem onClick={() => { close(); void handleCopyLink(proposal.public_token) }}>Copiar enlace</PanelItem>}
                          {proposal.status !== "accepted" && (
                            <PanelItem disabled={busy} onClick={() => { close(); void handleSend(proposal) }}>{proposal.sent_at ? "Volver a enviar" : "Enviar"}</PanelItem>
                          )}
                          {canCharge && (
                            <PanelItem disabled={proposal.currency === "EUR" || busy} onClick={() => { close(); void handleCreatePayment(proposal) }}>
                              {proposal.currency === "EUR" ? "Sin cobros en euros" : "Crear cobro"}
                            </PanelItem>
                          )}
                          <PanelDivider />
                          <PanelItem danger disabled={busy} onClick={() => { close(); void handleDelete(proposal) }}>Eliminar</PanelItem>
                        </>
                      )}
                    </BoardPopover>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <Modal
        open={isModalOpen}
        onClose={() => void closeForm()}
        title={editingId ? "Editar propuesta" : "Nueva propuesta"}
        description={<>Estado: <Status tone={STATUS_TONES[status]} className="text-[13px]">{STATUS_LABELS[status]}</Status></>}
        size="xl"
        className="h-[100svh] sm:h-[90vh]"
        footer={
          <>
            <p className="mr-auto text-[13px] text-sys-dim">
              Total <span className="ml-1 text-[15px] font-semibold tabular-nums text-sys-strong">{formatMoney(totalAmount, form.currency)}</span>
            </p>
            <Button variant="ghost" onClick={() => void closeForm()}>Cancelar</Button>
            <Button variant="primary" loading={isSaving} onClick={() => void save()}>{isSaving ? "Guardando" : "Guardar"}</Button>
          </>
        }
      >
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_272px] lg:grid-rows-[auto_1fr]">
          <div className="space-y-4">
            <Field label="Título">
              <input data-autofocus value={form.title} onChange={(e) => setField({ title: e.target.value })} className={cn(INPUT, "text-[15px] font-medium")} placeholder="Ej.: Propuesta de branding" />
            </Field>
            <Field label="Resumen" hint="Es lo primero que lee el cliente.">
              <textarea value={form.summary} onChange={(e) => setField({ summary: e.target.value })} rows={3} className={TEXTAREA} placeholder="Qué le proponés y para qué" />
            </Field>
          </div>

          <aside aria-label="Cliente y cobro" className="space-y-4 lg:row-span-2 lg:border-l lg:border-sys-line lg:pl-6">
            <Field label="Proyecto">
              <select value={form.project_id} onChange={(e) => handleProjectSelect(e.target.value)} className={INPUT}>
                <option value="">Sin proyecto</option>
                {projectOptions.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
            </Field>
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="proposal-client" className="text-[12px] text-sys-dim">Cliente</label>
                <Segmented
                  label="Qué clientes mostrar"
                  value={sourceMode}
                  onChange={setSourceMode}
                  items={[{ id: "project", label: "Del proyecto" }, { id: "client", label: "Todos" }]}
                />
              </div>
              <select id="proposal-client" value={form.client_access_id} onChange={(e) => handleClientSelect(e.target.value)} className={INPUT}>
                <option value="">{clientsError ? "No se pudieron cargar los clientes" : "Elegir cliente"}</option>
                {(sourceMode === "client" ? clients : clientsForProject).map((client) => (
                  <option key={client.id} value={client.id}>{client.nombre} ({client.email})</option>
                ))}
              </select>
              {!clientsError && sourceMode === "project" && clientsForProject.length === 0 && (
                <p className="mt-1 text-[12px] text-sys-dim">{form.project_id ? "Este proyecto no tiene clientes cargados." : "Elegí un proyecto, o tocá «Todos»."}</p>
              )}
            </div>
            <Field label="Nombre">
              <input value={form.client_name} onChange={(e) => setField({ client_name: e.target.value })} className={INPUT} placeholder="Nombre del cliente" />
            </Field>
            <Field label="Correo" hint={form.client_email.trim() ? undefined : "Hace falta para enviarla."}>
              <input inputMode="email" value={form.client_email} onChange={(e) => setField({ client_email: e.target.value })} className={INPUT} placeholder="cliente@email.com" />
            </Field>
            <div className="space-y-3 border-t border-sys-line pt-4">
              <Field label="Moneda">
                <select value={form.currency} onChange={(e) => setField({ currency: e.target.value as ProposalCurrency })} className={INPUT}>
                  {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
                </select>
              </Field>
              <label className={cn("flex items-start gap-2 text-[13px] [@media(pointer:coarse)]:min-h-10", form.currency === "EUR" ? "text-sys-dim" : "text-sys-soft")}>
                <input
                  type="checkbox"
                  checked={form.auto_create_payment}
                  onChange={(e) => setField({ auto_create_payment: e.target.checked })}
                  disabled={form.currency === "EUR"}
                  className="mt-0.5 h-4 w-4 accent-sys-accent"
                />
                Crear el cobro pendiente al aceptar
              </label>
              {form.auto_create_payment && form.currency !== "EUR" && !form.project_id && (
                <p className="text-[12px] text-sys-warn">Elegí un proyecto: sin él no se puede crear el cobro.</p>
              )}
              {form.currency === "EUR" && <p className="text-[12px] text-sys-dim">Contabilidad no admite cobros en euros.</p>}
            </div>
          </aside>

          <section aria-labelledby="proposal-content" className="min-w-0 border-t border-sys-line pt-4">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
              <h3 id="proposal-content" className="text-[13px] font-semibold text-sys-strong">Secciones e ítems</h3>
              <div className="flex items-center gap-1">
                <Button variant="ghost" onClick={openAI}><Sparkles className="h-3.5 w-3.5" aria-hidden /> Generar con IA</Button>
                <BoardPopover label="Plantillas" align="right" trigger="Plantillas">
                  {(close) => (
                    <>
                      <PanelTitle>Usar una plantilla</PanelTitle>
                      {templates.length === 0 && <p className="px-2 pb-1.5 text-[13px] text-sys-dim">Todavía no hay ninguna.</p>}
                      {templates.map((template) => (
                        <PanelItem key={template.id} onClick={() => { close(); void applyTemplate(template.id) }}><span className="truncate">{template.name}</span></PanelItem>
                      ))}
                      <PanelDivider />
                      <PanelTitle>Guardar esta como plantilla</PanelTitle>
                      <div className="flex gap-1.5 px-2 pb-1.5">
                        <input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Nombre" aria-label="Nombre de la plantilla" className={cn(INPUT, "min-w-0 flex-1 px-2")} />
                        <Button onClick={() => void handleSaveTemplate()} className="px-2">Guardar</Button>
                      </div>
                    </>
                  )}
                </BoardPopover>
              </div>
            </div>

            {sections.length === 0 && (
              <p className="py-3 text-[13px] text-sys-dim">Una sección agrupa ítems con su precio, por ejemplo «Identidad» o «Redes, plan mensual». Sumá la primera, o partí de una plantilla o de la IA.</p>
            )}
            <div className="divide-y divide-sys-line">
              {sections.map((section, sectionIndex) => {
                const sectionItems = items.filter((i) => i.section_temp_id === section.temp_id)
                return (
                  <div key={section.temp_id} className="pb-5 pt-4 first:pt-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={section.title}
                        onChange={(e) => updateSection(section.temp_id, { title: e.target.value })}
                        aria-label={`Título de la sección ${sectionIndex + 1}`}
                        placeholder="Título de la sección"
                        className={cn(INPUT, "flex-1 text-sm font-semibold")}
                      />
                      <BoardPopover label={`Opciones de la sección ${section.title}`} align="right" triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10" trigger={<MoreHorizontal className="h-4 w-4" aria-hidden />}>
                        {(close) => (
                          <>
                            <PanelItem onClick={() => { close(); addMoodboardLink(section.temp_id) }}>Agregar enlace de referencia</PanelItem>
                            <PanelItem danger onClick={() => { close(); void removeSection(section.temp_id) }}>Quitar sección</PanelItem>
                          </>
                        )}
                      </BoardPopover>
                    </div>
                    <textarea
                      value={section.description}
                      onChange={(e) => updateSection(section.temp_id, { description: e.target.value })}
                      aria-label={`Descripción de la sección ${section.title}`}
                      placeholder="Descripción (opcional)"
                      rows={2}
                      className={cn(TEXTAREA, "mt-2")}
                    />

                    {section.moodboard_links.length > 0 && (
                      <div className="mt-3 space-y-2">
                        <p className="text-[12px] text-sys-dim">Referencias y ejemplos</p>
                        {section.moodboard_links.map((link, index) => (
                          <div key={`${section.temp_id}-${index}`} className="grid grid-cols-[minmax(0,1fr)_32px] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_32px]">
                            <input value={link.label} onChange={(e) => updateMoodboardLink(section.temp_id, index, { label: e.target.value })} aria-label="Nombre del enlace" className={INPUT} placeholder="Nombre" />
                            <input value={link.url} onChange={(e) => updateMoodboardLink(section.temp_id, index, { url: e.target.value })} aria-label="Dirección del enlace" inputMode="url" className={cn(INPUT, "max-sm:order-3 max-sm:col-span-2")} placeholder="https://…" />
                            <IconButton label="Quitar enlace" onClick={() => removeMoodboardLink(section.temp_id, index)}><X className="h-4 w-4" /></IconButton>
                          </div>
                        ))}
                      </div>
                    )}

                    {sectionItems.length > 0 && (
                      <div className="mt-3">
                        <div aria-hidden className={cn("hidden gap-2 pb-1 text-[12px] text-sys-dim md:grid", ITEM_GRID)}>
                          <span>Ítem</span><span>Cantidad</span><span>Precio unitario</span><span className="text-right">Total</span>
                        </div>
                        <div className="space-y-3 md:space-y-2">
                          {sectionItems.map((item) => (
                            <div key={item.temp_id} className={cn("grid items-start gap-2", ITEM_GRID)}>
                              <div className="col-span-4 md:col-span-1">
                                <input value={item.title} onChange={(e) => updateItem(item.temp_id, { title: e.target.value })} aria-label="Título del ítem" placeholder="Título" className={INPUT} />
                                <input
                                  value={item.description}
                                  onChange={(e) => updateItem(item.temp_id, { description: e.target.value })}
                                  aria-label="Descripción del ítem"
                                  placeholder="Agregar detalle"
                                  title={item.description || undefined}
                                  className={cn(INPUT, "border-transparent bg-transparent py-1 text-[12px] text-sys-soft hover:border-sys-line")}
                                />
                              </div>
                              <MoneyInput value={item.quantity} onValueChange={(quantity) => updateItem(item.temp_id, { quantity })} aria-label="Cantidad" placeholder="Cantidad" className={cn(INPUT, "text-right tabular-nums")} />
                              <MoneyInput value={item.unit_price} onValueChange={(unit_price) => updateItem(item.temp_id, { unit_price })} currency={form.currency} aria-label="Precio unitario" placeholder="Precio" className={cn(INPUT, "text-right tabular-nums")} />
                              <span className="flex h-8 items-center justify-end text-[13px] tabular-nums text-sys-strong [@media(pointer:coarse)]:h-10">{formatMoney(lineTotal(item), form.currency)}</span>
                              <IconButton label={`Quitar ${item.title || "ítem"}`} onClick={() => removeItem(item.temp_id)}><X className="h-4 w-4" /></IconButton>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <Button variant="ghost" onClick={() => addItem(section.temp_id)} className="-ml-2 px-2"><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar ítem</Button>
                      {sectionItems.length > 1 && (
                        <p className="pr-10 text-[12px] text-sys-dim">Subtotal <span className="ml-1 text-[13px] font-medium tabular-nums text-sys-soft">{formatMoney(sectionItems.reduce((sum, item) => sum + lineTotal(item), 0), form.currency)}</span></p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            <Button onClick={addSection} className="mt-1"><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar sección</Button>
          </section>
        </div>
      </Modal>

      <Modal
        open={showAIModal}
        onClose={() => setShowAIModal(false)}
        title="Generar propuesta con IA"
        description="Arma secciones, ítems y precios. Reemplaza lo que ya cargaste."
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowAIModal(false)}>Cancelar</Button>
            <Button variant="primary" loading={isGeneratingProposal} onClick={() => void generateAIProposal()}>{isGeneratingProposal ? "Generando" : "Generar y aplicar"}</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Proyecto"><input value={aiInputs.proyecto} onChange={(e) => setAi({ proyecto: e.target.value })} placeholder="Ej.: web inmobiliaria" className={INPUT} /></Field>
          <Field label="Cliente"><input value={aiInputs.cliente} onChange={(e) => setAi({ cliente: e.target.value })} placeholder="Ej.: Inmobiliaria X" className={INPUT} /></Field>
          <Field label="Contexto y mercado" className="sm:col-span-2"><textarea rows={2} value={aiInputs.contexto} onChange={(e) => setAi({ contexto: e.target.value })} className={TEXTAREA} /></Field>
          <Field label="Objetivos" className="sm:col-span-2"><textarea rows={2} value={aiInputs.objetivos} onChange={(e) => setAi({ objetivos: e.target.value })} className={TEXTAREA} /></Field>
          <Field label="Funcionalidades y alcance" className="sm:col-span-2"><textarea rows={2} value={aiInputs.funcionalidades} onChange={(e) => setAi({ funcionalidades: e.target.value })} className={TEXTAREA} /></Field>
          <Field label="Plazo estimado"><input value={aiInputs.plazo} onChange={(e) => setAi({ plazo: e.target.value })} placeholder="Ej.: 6 semanas" className={INPUT} /></Field>
          <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-3">
            <Field label="Moneda">
              <select value={aiInputs.moneda} onChange={(e) => setAi({ moneda: e.target.value })} className={INPUT}>
                {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
              </select>
            </Field>
            <Field label="Rango de inversión"><input value={aiInputs.rango} onChange={(e) => setAi({ rango: e.target.value })} placeholder="Opcional" className={INPUT} /></Field>
          </div>
        </div>
        <p className="mt-4 max-w-[65ch] text-[12px] leading-5 text-sys-dim">
          La IA consulta ARDG, Tarifario Digital y la Cámara de Diseñadores en Comunicación Visual de Rafaela. Los importes son orientativos: revisá alcance, cantidades y precios antes de enviar la propuesta.
        </p>
        {aiError && <p className="mt-3 text-[13px] text-sys-danger" role="alert">{aiError}</p>}
      </Modal>
    </Page>
  )
}
