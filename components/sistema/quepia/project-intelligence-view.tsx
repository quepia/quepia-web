"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronRight, MoreHorizontal, Plus, X } from "lucide-react"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, ROW, Section, Status, SURFACE, TabBar, type Tone } from "@/components/sistema/ui"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { useProjectIntelligence } from "@/lib/sistema/hooks/useProjectIntelligence"
import { useClientBrief } from "@/lib/sistema/hooks/useClientBrief"
import { cn } from "@/lib/sistema/utils"
import {
  COMPETITOR_CATEGORY_LABELS,
  OPPORTUNITY_LEVEL_LABELS,
  type CompetitorAnalysisCompetitor,
  type CompetitorCategory,
  type CompetitorResearchContext,
  type ProjectCompetitor,
  type ResearchMarketScope,
  type StrategyDocumentType,
  type StrategyNarrativeContent,
  type StrategyOpportunity,
  STRATEGY_DOCUMENT_LABELS,
} from "@/types/sistema"
import { BoardPopover, PanelItem } from "@/components/sistema/quepia/board-popover"
import { ProjectWorkspaceHeader, type ProjectWorkspaceSection } from "@/components/sistema/quepia/project-workspace-header"

type IntelligenceTab = "overview" | "comparison" | "sources"

interface ProjectIntelligenceViewProps {
  projectId: string
  projectName: string
  activeWorkspaceSection: ProjectWorkspaceSection
  onWorkspaceSectionChange: (section: ProjectWorkspaceSection) => void
  onTaskCreated?: () => void
}

const CATEGORY_OPTIONS: CompetitorCategory[] = ["direct", "indirect", "local", "aspirational"]
const MARKET_SCOPE_OPTIONS: Array<{ value: ResearchMarketScope; label: string; description: string }> = [
  { value: "local", label: "Local", description: "Misma ciudad y alrededores inmediatos" },
  { value: "regional", label: "Regional", description: "Provincia o región cercana" },
  { value: "national", label: "Nacional", description: "Todo el país" },
  { value: "international", label: "Internacional", description: "Referentes de otros países" },
]

function getResearchContext(input: Record<string, unknown> | null | undefined): CompetitorResearchContext | null {
  const value = input?.researchContext
  if (!value || typeof value !== "object") return null
  const candidate = value as Record<string, unknown>
  const marketScope = candidate.marketScope as ResearchMarketScope
  if (
    typeof candidate.businessDescription !== "string"
    || typeof candidate.marketLocation !== "string"
    || !MARKET_SCOPE_OPTIONS.some((option) => option.value === marketScope)
  ) return null
  return {
    businessDescription: candidate.businessDescription,
    marketLocation: candidate.marketLocation,
    marketScope,
    targetAudience: typeof candidate.targetAudience === "string" ? candidate.targetAudience : "",
    exclusions: typeof candidate.exclusions === "string" ? candidate.exclusions : "",
  }
}

function marketScopeLabel(scope: ResearchMarketScope) {
  return MARKET_SCOPE_OPTIONS.find((option) => option.value === scope)?.label || scope
}

const STRATEGY_DOCUMENTS: Array<{ type: StrategyDocumentType; description: string }> = [
  { type: "competitor_analysis", description: "Mercado, brechas y oportunidades" },
  { type: "product_information", description: "Oferta, audiencias y valor" },
  { type: "marketing_strategy", description: "Posición, canales y objetivos" },
  { type: "brand_voice", description: "Personalidad, tono y lenguaje" },
  { type: "content_strategy", description: "Pilares, formatos y distribución" },
]

const SOURCE_LABELS: Record<string, string> = { competitor_site: "Sitio del competidor", client_site: "Sitio del cliente" }

/** Ancho y aire para leer textos largos sin cansarse. */
const PROSE = "max-w-[72ch] text-sm leading-[1.7] text-sys-soft"

function formatDate(value: string | null | undefined) {
  if (!value) return "Sin generar"
  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value)).replace(/ de /g, " ")
}

function getDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function EmptyAnalysis({ hasCompetitors, onAdd, onGenerate, generating, disabled }: {
  hasCompetitors: boolean
  onAdd: () => void
  onGenerate: () => void
  generating: boolean
  disabled: boolean
}) {
  return (
    <EmptyState
      className="py-14"
      title="Este documento todavía no se generó"
      description={hasCompetitors
        ? "Ya hay competidores cargados. La investigación arma los cinco documentos con fuentes, para que alguien del equipo los revise."
        : "La IA busca qué marcas compiten por el mismo público y arma los cinco documentos con fuentes. Si ya conocés competidores, indicarlos orienta la búsqueda."}
      action={(
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={onGenerate} loading={generating} disabled={disabled}>
            {generating ? "Investigando" : hasCompetitors ? "Generar estrategia" : "Descubrir y generar"}
          </Button>
          {!hasCompetitors ? <Button onClick={onAdd} disabled={disabled}>Indicar un competidor</Button> : null}
        </div>
      )}
    />
  )
}

/** Los que el equipo confirmó: se usan en las próximas investigaciones. */
function CompetitorManager({ competitors, onAdd, onRemove, disabled }: {
  competitors: ProjectCompetitor[]
  onAdd: () => void
  onRemove: (competitor: ProjectCompetitor) => void
  disabled: boolean
}) {
  return (
    <Section
      title="Competidores confirmados"
      count={competitors.length}
      actions={<Button onClick={onAdd} disabled={disabled}><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar</Button>}
    >
      {competitors.length === 0 ? (
        <p className="text-[13px] text-sys-dim">Todavía no hay ninguno. Los que confirmes se incluyen en las próximas investigaciones.</p>
      ) : (
        <ul className={cn(SURFACE, "divide-y divide-sys-line/60")}>
          {competitors.map((competitor) => (
            <li key={competitor.id} className={cn(ROW, "pr-1.5")}>
              <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                <span className="block truncate font-medium text-sys-strong">{competitor.name}</span>
                <span className="block truncate text-[12px] text-sys-dim">
                  {COMPETITOR_CATEGORY_LABELS[competitor.category]}
                  {competitor.website_url ? <>{" · "}<a href={competitor.website_url} target="_blank" rel="noopener noreferrer" className="hover:text-sys-strong hover:underline">{getDomain(competitor.website_url)}</a></> : null}
                </span>
              </span>
              <IconButton label={`Quitar ${competitor.name}`} onClick={() => onRemove(competitor)}><X className="h-4 w-4" /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

function OpportunityRow({ opportunity, onCreateTask, onDismiss, onOpenProduction }: {
  opportunity: StrategyOpportunity
  onCreateTask: (opportunity: StrategyOpportunity) => void
  onDismiss: (opportunity: StrategyOpportunity) => void
  onOpenProduction: () => void
}) {
  const hasTask = Boolean(opportunity.linked_task_id)
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <h4 className="text-[13px] font-medium leading-5 text-sys-strong">{opportunity.title}</h4>
        <p className="mt-1 max-w-[72ch] text-[13px] leading-5 text-sys-soft">{opportunity.description}</p>
        <p className="mt-1.5 text-[12px] text-sys-dim">
          <span className={cn(opportunity.impact === "high" && "font-medium text-sys-strong")}>Impacto {OPPORTUNITY_LEVEL_LABELS[opportunity.impact].toLowerCase()}</span>
          {` · Esfuerzo ${OPPORTUNITY_LEVEL_LABELS[opportunity.effort].toLowerCase()}`}
          <span title="Confianza según la evidencia encontrada">{` · ${Math.round(opportunity.confidence)}% de confianza`}</span>
          {opportunity.evidence.length > 0 ? ` · ${plural(opportunity.evidence.length, "fuente", "fuentes")}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {hasTask ? (
          <Button variant="ghost" onClick={onOpenProduction}>Ver en el tablero</Button>
        ) : (
          <>
            <Button onClick={() => onCreateTask(opportunity)}>Convertir en tarea</Button>
            <IconButton label={`Descartar ${opportunity.title}`} onClick={() => onDismiss(opportunity)}><X className="h-4 w-4" /></IconButton>
          </>
        )}
      </div>
    </li>
  )
}

const FIT: Record<string, { label: string; tone: Tone }> = {
  verified: { label: "Ubicación verificada", tone: "dim" },
  probable: { label: "Ubicación probable", tone: "warn" },
  unverified: { label: "Ubicación sin verificar", tone: "warn" },
}

function CompetitorDeepDive({ competitor, onConfirm }: {
  competitor: CompetitorAnalysisCompetitor
  onConfirm: (competitor: CompetitorAnalysisCompetitor) => void
}) {
  const isDiscovered = competitor.competitorId.startsWith("discovered:")
  const fit = competitor.geographicFit ? FIT[competitor.geographicFit] : null
  const facts = [
    ["Por qué compite", competitor.inclusionReason],
    ["Posicionamiento", competitor.positioning],
    ["Oferta", competitor.offer],
    ["Público", competitor.targetAudience],
    ["Precio", competitor.pricing],
    ["Canales", competitor.channels.join(", ")],
  ].filter(([, value]) => value)
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-start gap-2 px-3 py-3 transition-colors hover:bg-sys-hover [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-sys-dim transition-transform group-open:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[13px] font-medium text-sys-strong">{competitor.name}</span>
            <span className="text-[12px] text-sys-dim">{[COMPETITOR_CATEGORY_LABELS[competitor.category], competitor.location].filter(Boolean).join(" · ")}</span>
            {fit ? <Status tone={fit.tone} className="font-normal">{fit.label}</Status> : null}
          </span>
          <span className="mt-0.5 line-clamp-1 text-[13px] text-sys-dim group-open:hidden">{competitor.positioning}</span>
        </span>
      </summary>

      <div className="space-y-5 px-3 pb-5 pt-1 sm:pl-9 sm:pr-5">
        <dl className="grid gap-x-4 gap-y-2.5 text-[13px] leading-5 sm:grid-cols-[120px_minmax(0,72ch)]">
          {facts.map(([label, value]) => (
            <div key={label} className="sm:contents">
              <dt className="text-sys-dim">{label}</dt>
              <dd className="text-sys-soft">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          <InsightList title="Fortalezas" items={competitor.strengths} />
          <InsightList title="Debilidades" items={competitor.weaknesses} />
          <InsightList title="Diferenciales" items={competitor.differentiators} />
          <InsightList title="Patrones de contenido" items={competitor.contentPatterns} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-sys-dim">
          {isDiscovered ? <Button onClick={() => onConfirm(competitor)}>Confirmar competidor</Button> : null}
          {competitor.website ? <a href={competitor.website} target="_blank" rel="noopener noreferrer" className="text-sys-accent hover:underline">{getDomain(competitor.website)}</a> : null}
          <span title="Confianza según la evidencia encontrada">{Math.round(competitor.confidence)}% de confianza</span>
          <span>{plural(competitor.evidenceUrls.length, "fuente vinculada", "fuentes vinculadas")}</span>
        </div>
      </div>
    </details>
  )
}

function InsightList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <div>
      <h4 className="text-[13px] font-medium text-sys-strong">{title}</h4>
      <PointList items={items} className="mt-1.5" />
    </div>
  )
}

function PointList({ items, ordered = false, className }: { items: string[]; ordered?: boolean; className?: string }) {
  const List = ordered ? "ol" : "ul"
  return (
    <List className={cn("max-w-[72ch] space-y-1.5 pl-5 text-[13px] leading-6 text-sys-soft marker:text-sys-dim", ordered ? "list-decimal marker:tabular-nums" : "list-disc", className)}>
      {items.map((item) => <li key={item} className="pl-1">{item}</li>)}
    </List>
  )
}

function Limitations({ items }: { items: string[] }) {
  if (items.length === 0) return null
  return <Section title="Límites y datos pendientes"><PointList items={items} /></Section>
}

function NarrativeDocumentView({ content }: { content: StrategyNarrativeContent }) {
  return (
    <>
      <Section first>
        <p className={cn(PROSE, "text-[15px] leading-[1.7] text-sys-strong")}>{content.executiveSummary}</p>
        <p className="mt-2 text-[12px] text-sys-dim" title="Confianza según la evidencia encontrada">{Math.round(content.confidence)}% de confianza</p>
      </Section>
      {content.nextActions.length > 0 ? <Section title="Próximas acciones"><PointList ordered items={content.nextActions} /></Section> : null}
      {content.sections.map((section, index) => (
        <Section key={`${section.title}-${index}`} title={section.title}>
          <p className={PROSE}>{section.summary}</p>
          <PointList items={section.points} className="mt-3" />
          {section.evidenceUrls.length > 0 ? (
            <p className="mt-3 max-w-[72ch] text-[12px] leading-5 text-sys-dim">
              Fuentes:{" "}
              {section.evidenceUrls.map((url, position) => (
                <span key={url}>
                  <a href={url} target="_blank" rel="noopener noreferrer" className="break-words hover:text-sys-strong hover:underline">{getDomain(url)}</a>
                  {position < section.evidenceUrls.length - 1 ? ", " : ""}
                </span>
              ))}
            </p>
          ) : null}
        </Section>
      ))}
      <Limitations items={content.limitations} />
    </>
  )
}

function ResearchContextDialog({
  open,
  onOpenChange,
  projectName,
  initialContext,
  generating,
  error,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  error: string | null
  projectName: string
  initialContext: CompetitorResearchContext
  generating: boolean
  onSubmit: (context: CompetitorResearchContext) => Promise<boolean>
}) {
  const [businessDescription, setBusinessDescription] = useState(initialContext.businessDescription)
  const [marketLocation, setMarketLocation] = useState(initialContext.marketLocation)
  const [marketScope, setMarketScope] = useState<ResearchMarketScope>(initialContext.marketScope)
  const [targetAudience, setTargetAudience] = useState(initialContext.targetAudience)
  const [exclusions, setExclusions] = useState(initialContext.exclusions)

  useEffect(() => {
    if (!open) return
    setBusinessDescription(initialContext.businessDescription)
    setMarketLocation(initialContext.marketLocation)
    setMarketScope(initialContext.marketScope)
    setTargetAudience(initialContext.targetAudience)
    setExclusions(initialContext.exclusions)
  }, [initialContext, open])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!businessDescription.trim() || !marketLocation.trim() || generating) return
    const generated = await onSubmit({
      businessDescription: businessDescription.trim(),
      marketLocation: marketLocation.trim(),
      marketScope,
      targetAudience: targetAudience.trim(),
      exclusions: exclusions.trim(),
    })
    if (generated) onOpenChange(false)
  }

  return (
    <Modal
      open={open}
      onClose={() => { if (!generating) onOpenChange(false) }}
      title="Definir el mercado antes de investigar"
      description={`Evita mezclar a ${projectName} con empresas del mismo nombre o de otras ciudades.`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={generating}>Cancelar</Button>
          <Button variant="primary" type="submit" form="research-context" loading={generating} disabled={!businessDescription.trim() || !marketLocation.trim()}>
            {generating ? "Investigando" : "Investigar"}
          </Button>
        </>
      }
    >
      <form id="research-context" onSubmit={handleSubmit} className="space-y-4">
        <Field label="Qué ofrece el cliente (obligatorio)">
          <textarea value={businessDescription} onChange={(event) => setBusinessDescription(event.target.value)} placeholder="Ej.: camping familiar con parcelas, espacios verdes y acceso al río" rows={3} maxLength={2000} data-autofocus className={cn(INPUT, "block resize-y leading-5")} />
        </Field>
        <Field label="Dónde compite (obligatorio)" hint="Ciudad, provincia o estado, y país.">
          <input value={marketLocation} onChange={(event) => setMarketLocation(event.target.value)} placeholder="Ej.: Villa Carlos Paz, Córdoba, Argentina" maxLength={500} className={INPUT} />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-[12px] text-sys-dim">Alcance</legend>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {MARKET_SCOPE_OPTIONS.map((option) => (
              <label key={option.value} className="flex cursor-pointer items-start gap-2 py-1.5 text-[13px] text-sys-soft [@media(pointer:coarse)]:min-h-10">
                <input type="radio" name="market-scope" checked={marketScope === option.value} onChange={() => setMarketScope(option.value)} className="mt-0.5 h-4 w-4 shrink-0 accent-sys-accent" />
                <span><span className="text-sys-strong">{option.label}</span><span className="block text-[12px] text-sys-dim">{option.description}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Público principal">
          <input value={targetAudience} onChange={(event) => setTargetAudience(event.target.value)} placeholder="Ej.: familias y grupos que visitan las sierras de Córdoba" maxLength={1500} className={INPUT} />
        </Field>
        <Field label="Qué excluir o priorizar">
          <textarea value={exclusions} onChange={(event) => setExclusions(event.target.value)} placeholder="Ej.: no incluir campings de España; priorizar opciones a menos de 50 km" rows={2} maxLength={1500} className={cn(INPUT, "block resize-y leading-5")} />
        </Field>
        <p className="text-[12px] leading-5 text-sys-dim">La IA solo conserva competidores cuya ubicación pueda verificar con fuentes. Los que descubra quedan sin confirmar hasta que alguien los revise.</p>
        {error && !generating ? <p role="alert" className="text-[13px] text-sys-danger">{error}</p> : null}
      </form>
    </Modal>
  )
}

function AddCompetitorDialog({
  open,
  onOpenChange,
  error,
  onSubmit,
}: {
  open: boolean
  error: string | null
  onOpenChange: (open: boolean) => void
  onSubmit: (input: { name: string; website: string; category: CompetitorCategory; notes: string }) => Promise<boolean>
}) {
  const [name, setName] = useState("")
  const [website, setWebsite] = useState("")
  const [category, setCategory] = useState<CompetitorCategory>("direct")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    const saved = await onSubmit({ name, website, category, notes })
    setSaving(false)
    if (!saved) return
    setName("")
    setWebsite("")
    setCategory("direct")
    setNotes("")
    onOpenChange(false)
  }

  return (
    <Modal
      open={open}
      onClose={() => onOpenChange(false)}
      title="Agregar competidor"
      description="El sitio web ayuda a que la investigación identifique la marca correcta."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button variant="primary" type="submit" form="add-competitor" loading={saving} disabled={!name.trim()}>Agregar</Button>
        </>
      }
    >
      <form id="add-competitor" onSubmit={handleSubmit} className="space-y-4">
        <Field label="Nombre"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej.: Estudio Norte" data-autofocus className={INPUT} /></Field>
        <Field label="Sitio web"><input value={website} onChange={(event) => setWebsite(event.target.value)} placeholder="competidor.com" inputMode="url" className={INPUT} /></Field>
        <Field label="Tipo">
          <select value={category} onChange={(event) => setCategory(event.target.value as CompetitorCategory)} className={INPUT}>
            {CATEGORY_OPTIONS.map((option) => <option key={option} value={option}>{COMPETITOR_CATEGORY_LABELS[option]}</option>)}
          </select>
        </Field>
        <Field label="Contexto (opcional)">
          <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Qué querés observar o por qué compite con el cliente" rows={3} className={cn(INPUT, "block resize-y leading-5")} />
        </Field>
        {error && !saving ? <p role="alert" className="text-[13px] text-sys-danger">{error}</p> : null}
      </form>
    </Modal>
  )
}

export function ProjectIntelligenceView({
  projectId,
  projectName,
  activeWorkspaceSection,
  onWorkspaceSectionChange,
  onTaskCreated,
}: ProjectIntelligenceViewProps) {
  const [activeTab, setActiveTab] = useState<IntelligenceTab>("overview")
  const [activeDocumentType, setActiveDocumentType] = useState<StrategyDocumentType>("competitor_analysis")
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [researchDialogOpen, setResearchDialogOpen] = useState(false)
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const { brief, loading: briefLoading } = useClientBrief(projectId)
  const {
    competitors,
    documents,
    activeDocuments,
    document: competitorDocument,
    sources,
    opportunities,
    latestRun,
    loading,
    generating,
    error,
    setupRequired,
    addCompetitor,
    removeCompetitor,
    generateAnalysis,
    updateDocumentStatus,
    createTaskFromOpportunity,
    dismissOpportunity,
  } = useProjectIntelligence(projectId)

  const visibleOpportunities = useMemo(
    () => opportunities.filter((opportunity) => opportunity.status !== "dismissed"),
    [opportunities],
  )
  const openOpportunities = useMemo(
    () => visibleOpportunities.filter((opportunity) => !opportunity.linked_task_id),
    [visibleOpportunities],
  )
  const selectedDocument = documents.find((strategyDocument) => strategyDocument.document_type === activeDocumentType) || null
  const selectedActiveDocument = activeDocuments.find((strategyDocument) => strategyDocument.document_type === activeDocumentType) || null
  const selectedDocumentIsActiveInAI = selectedDocument?.id === selectedActiveDocument?.id
  const competitorContent = competitorDocument?.content
  const narrativeContent = activeDocumentType !== "competitor_analysis"
    ? selectedDocument?.content as StrategyNarrativeContent | undefined
    : undefined
  const selectedLimitations = activeDocumentType === "competitor_analysis"
    ? competitorContent?.limitations || []
    : narrativeContent?.limitations || []
  const selectedDocumentContext = activeDocumentType === "competitor_analysis"
    ? competitorContent?.researchContext
    : narrativeContent?.researchContext
  const briefCoverage = brief ? [
    brief.value_proposition,
    brief.objectives,
    brief.target_audience,
    brief.brand_personality,
    brief.tone_of_voice,
    brief.key_messages,
    brief.visual_style_keywords,
    brief.avoid_elements,
  ].filter((value) => Array.isArray(value) ? value.length > 0 : Boolean(value)).length : 0
  const researchContext = useMemo(() => getResearchContext(latestRun?.input), [latestRun])
  const initialResearchContext = useMemo<CompetitorResearchContext>(() => researchContext || ({
    businessDescription: [brief?.brand_description, brief?.industry ? `Rubro: ${brief.industry}` : ""].filter(Boolean).join("\n"),
    marketLocation: "",
    marketScope: "local",
    targetAudience: brief?.target_audience || "",
    exclusions: "",
  }), [brief, researchContext])

  const handleGenerate = () => setResearchDialogOpen(true)

  const handleResearchGenerate = async (context: CompetitorResearchContext) => {
    const generated = await generateAnalysis(context)
    if (generated) {
      setActiveTab("overview")
      toast({ title: "Paquete estratégico generado", description: "La IA creó cinco documentos con fuentes para revisión humana.", variant: "success" })
    }
    return generated
  }

  const handleConfirmCompetitor = async (competitor: CompetitorAnalysisCompetitor) => {
    const saved = await addCompetitor({
      name: competitor.name,
      website: competitor.website,
      category: competitor.category,
      notes: [competitor.location, competitor.inclusionReason].filter(Boolean).join(" · "),
    })
    if (saved) toast({ title: `${competitor.name} quedó confirmado`, description: "Se usará como competidor canónico en próximas investigaciones.", variant: "success" })
  }

  const handleRemoveCompetitor = async (competitor: ProjectCompetitor) => {
    const accepted = await confirm({
      title: `Quitar a ${competitor.name}`,
      description: "Dejará de incluirse en los próximos análisis. Los informes anteriores no cambian.",
      confirmText: "Quitar",
      cancelText: "Cancelar",
      tone: "danger",
    })
    if (!accepted) return
    const removed = await removeCompetitor(competitor.id)
    if (removed) toast({ title: "Competidor quitado", variant: "success" })
  }

  const handleCreateTask = async (opportunity: StrategyOpportunity) => {
    const taskId = await createTaskFromOpportunity(opportunity)
    if (!taskId) return
    onTaskCreated?.()
    toast({ title: "Oportunidad convertida en tarea", description: "La vas a encontrar en la primera columna del tablero.", variant: "success" })
  }

  const handleDismiss = async (opportunity: StrategyOpportunity) => {
    const accepted = await confirm({
      title: "Descartar oportunidad",
      description: `“${opportunity.title}” dejará de mostrarse entre las acciones recomendadas.`,
      confirmText: "Descartar",
      cancelText: "Cancelar",
      tone: "danger",
    })
    if (!accepted) return
    await dismissOpportunity(opportunity.id)
  }

  const handleReview = async () => {
    if (!selectedDocument) return
    const reviewed = await updateDocumentStatus(selectedDocument.id, "reviewed")
    if (reviewed) {
      toast({
        title: "Documento activo en la IA",
        description: "Desde ahora orienta el Copiloto, el Estudio Creativo y los calendarios de este cliente.",
        variant: "success",
      })
    }
  }

  const tabs: Array<{ id: IntelligenceTab; label: string; count?: number }> = activeDocumentType === "competitor_analysis"
    ? [
      { id: "overview", label: "Resumen", count: visibleOpportunities.length },
      { id: "comparison", label: "Comparativa", count: competitorContent?.comparisonDimensions.length },
      { id: "sources", label: "Fuentes", count: sources.length },
    ]
    : [
      { id: "overview", label: "Documento" },
      { id: "sources", label: "Fuentes", count: sources.length },
    ]

  const scrollRef = useRef<HTMLDivElement>(null)
  const handleDocumentChange = (documentType: StrategyDocumentType) => {
    setActiveDocumentType(documentType)
    setActiveTab("overview")
    scrollRef.current?.scrollTo({ top: 0 })
  }

  const documentState = (type: StrategyDocumentType): { label: string; tone: Tone } => {
    const latest = documents.find((candidate) => candidate.document_type === type)
    const inUse = activeDocuments.find((candidate) => candidate.document_type === type)
    if (!latest) return { label: "Sin generar", tone: "dim" }
    if (latest.id === inUse?.id) return { label: `En uso por la IA, v${latest.version}`, tone: "dim" }
    if (inUse) return { label: `Revisar v${latest.version}, la IA usa v${inUse.version}`, tone: "warn" }
    return { label: `Sin revisar, v${latest.version}`, tone: "warn" }
  }
  const openAddDialog = () => setAddDialogOpen(true)
  const competitorManager = <CompetitorManager competitors={competitors} onAdd={openAddDialog} onRemove={handleRemoveCompetitor} disabled={setupRequired} />
  const emptyAnalysis = <EmptyAnalysis hasCompetitors={competitors.length > 0} onAdd={openAddDialog} onGenerate={handleGenerate} generating={generating} disabled={setupRequired} />
  const needsReview = selectedDocument?.status === "draft"

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <ProjectWorkspaceHeader projectName={projectName} activeSection={activeWorkspaceSection} onSectionChange={onWorkspaceSectionChange} />

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 sm:py-6 lg:grid lg:grid-cols-[208px_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Documentos estratégicos" className="-mx-4 mb-5 flex gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:sticky lg:top-6 lg:mx-0 lg:mb-0 lg:flex-col lg:self-start lg:overflow-visible lg:p-0">
            {STRATEGY_DOCUMENTS.map((item) => {
              const state = documentState(item.type)
              const active = activeDocumentType === item.type
              return (
                <button
                  key={item.type}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  title={item.description}
                  onClick={() => handleDocumentChange(item.type)}
                  className={cn("shrink-0 rounded-md px-2.5 py-2 text-left transition-colors", active ? "bg-sys-column" : "hover:bg-sys-column/60")}
                >
                  <span className={cn("block text-[13px]", active ? "font-medium text-sys-strong" : "text-sys-soft")}>{STRATEGY_DOCUMENT_LABELS[item.type]}</span>
                  {!loading ? <Status tone={state.tone} className="font-normal lg:whitespace-normal">{state.label}</Status> : null}
                </button>
              )
            })}
          </nav>

          <main className="min-w-0">
            <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-sys-strong">{STRATEGY_DOCUMENT_LABELS[activeDocumentType]}</h2>
                {selectedDocument ? (
                  <p className="mt-1 text-[13px] text-sys-dim">
                    Versión {selectedDocument.version} · {formatDate(selectedDocument.generated_at || selectedDocument.updated_at)}{" · "}
                    <span className={cn(!selectedDocumentIsActiveInAI && selectedDocument.status === "draft" && "text-sys-warn")} title={selectedDocumentIsActiveInAI ? "Las herramientas de IA del cliente usan este documento como contexto" : undefined}>
                      {selectedDocument.status === "published"
                        ? "Publicado, en uso por la IA"
                        : selectedDocument.status === "reviewed"
                          ? "En uso por la IA"
                          : selectedDocument.status === "archived" ? "Archivado" : "Borrador de la IA, sin revisar"}
                    </span>
                    {!selectedDocumentIsActiveInAI && selectedActiveDocument ? (
                      <span title="La versión aprobada anterior sigue orientando las herramientas de IA">. La IA usa la v{selectedActiveDocument.version}</span>
                    ) : null}
                  </p>
                ) : <p className="mt-1 text-[13px] text-sys-dim">{STRATEGY_DOCUMENTS.find((item) => item.type === activeDocumentType)?.description}</p>}
              </div>
              <div className="flex items-center gap-2">
                {needsReview ? <Button variant="primary" onClick={() => void handleReview()}>Revisar y activar</Button> : null}
                {documents.length > 0 ? (
                  <Button onClick={handleGenerate} loading={generating} disabled={setupRequired} title="Investigar de nuevo y generar otra versión de los cinco documentos">
                    {generating ? "Investigando" : "Actualizar"}
                  </Button>
                ) : null}
                <BoardPopover label="Más opciones de Inteligencia" align="right" triggerClassName="w-8 justify-center px-0 text-sys-dim [@media(pointer:coarse)]:w-10" trigger={<MoreHorizontal className="h-4 w-4" aria-hidden />}>
                  {(close) => (
                    <>
                      <PanelItem disabled={setupRequired} onClick={() => { close(); openAddDialog() }}>Agregar competidor</PanelItem>
                      <PanelItem disabled={generating} onClick={() => { close(); setResearchDialogOpen(true) }}>{researchContext ? "Editar mercado" : "Definir mercado"}</PanelItem>
                    </>
                  )}
                </BoardPopover>
              </div>
            </header>

            {error ? (
              <div role="alert" className={cn("mb-4 rounded-lg border px-3 py-2 text-[13px]", setupRequired ? "border-sys-warn/30 text-sys-warn" : "border-sys-danger/30 text-sys-danger")}>
                <span className="font-medium">{setupRequired ? "Configuración pendiente" : "No se pudo completar la acción"}.</span> {error}
              </div>
            ) : null}
            {latestRun?.status === "failed" && latestRun.error ? (
              <div className="mb-4 rounded-lg border border-sys-warn/30 px-3 py-2 text-[13px] text-sys-warn">
                <span className="font-medium">El último intento no terminó.</span> {latestRun.error}
              </div>
            ) : null}

            {loading ? <Loading label="Cargando inteligencia del proyecto" className="py-20" /> : (
              <>
                {/* Con qué se investigó: una línea si está completo, un aviso si falta algo. */}
                <div className="mb-5 max-w-[80ch] space-y-1 text-[13px] leading-5 text-sys-dim">
                  <p>
                    {researchContext ? (
                      <span title={researchContext.businessDescription}>Mercado {marketScopeLabel(researchContext.marketScope).toLowerCase()}: <span className="text-sys-soft">{researchContext.marketLocation}</span>.</span>
                    ) : (
                      <><span className="font-medium text-sys-warn">Falta definir el mercado.</span>{" "}
                        {documents.length > 0
                          ? "La última investigación se hizo sin ubicación ni alcance y puede haber mezclado empresas con el mismo nombre."
                          : "Antes de buscar competidores, indicá qué ofrece el cliente, dónde está y hasta dónde compite."}</>
                    )}{" "}
                    <button type="button" onClick={() => setResearchDialogOpen(true)} disabled={generating} className="text-sys-accent hover:underline disabled:opacity-40">{researchContext ? "Editar" : "Definir"}</button>
                  </p>
                  <p>
                    {briefLoading ? "Comprobando el brief…" : brief
                      ? <span title="La IA toma el brief como fuente de verdad y lo cruza con la investigación pública">Brief: <span className="tabular-nums text-sys-soft">{briefCoverage} de 8</span> áreas estratégicas completas.</span>
                      : <><span className="font-medium text-sys-warn">Este proyecto no tiene brief.</span> La IA puede investigar el mercado, pero va a marcar como límite lo que dependa de objetivos, público, tono o reglas de marca.</>}
                  </p>
                </div>

                {selectedDocument ? <TabBar label="Vistas del documento" items={tabs} value={activeTab} onChange={setActiveTab} className="mb-6" /> : null}

                <div id="strategy-document-panel">
                  {selectedDocument && !selectedDocumentContext ? (
                    <EmptyState
                      className="py-14"
                      title="Esta versión no tiene un mercado verificable"
                      description="Se generó antes de pedir ubicación y alcance, por lo que puede mezclar ciudades, países o empresas con el mismo nombre. Se conserva en el historial, pero no conviene decidir con ella."
                      action={<Button onClick={handleGenerate} loading={generating}>Generar una versión confiable</Button>}
                    />
                  ) : !selectedDocument ? (
                    <>{emptyAnalysis}{competitorManager}</>
                  ) : activeDocumentType !== "competitor_analysis" && narrativeContent && activeTab === "overview" ? (
                    <NarrativeDocumentView content={narrativeContent} />
                  ) : !competitorContent ? emptyAnalysis : activeTab === "overview" ? (
                    <>
                      <Section first>
                        <p className={cn(PROSE, "text-[15px] leading-[1.7] text-sys-strong")}>{competitorContent.executiveSummary}</p>
                        <p className={cn(PROSE, "mt-3")}>{competitorContent.marketPosition}</p>
                      </Section>

                      <Section title="Oportunidades" count={openOpportunities.length > 0 ? `${openOpportunities.length} por evaluar` : undefined}>
                        {visibleOpportunities.length === 0 ? <p className="text-[13px] text-sys-dim">No quedan oportunidades por evaluar.</p> : (
                          <ul className={cn(SURFACE, "divide-y divide-sys-line/60")}>
                            {visibleOpportunities.map((opportunity) => (
                              <OpportunityRow
                                key={opportunity.id}
                                opportunity={opportunity}
                                onCreateTask={handleCreateTask}
                                onDismiss={handleDismiss}
                                onOpenProduction={() => onWorkspaceSectionChange("production")}
                              />
                            ))}
                          </ul>
                        )}
                      </Section>

                      {competitorContent.recommendedActions.length > 0 ? <Section title="Próximos movimientos"><PointList ordered items={competitorContent.recommendedActions} /></Section> : null}

                      <Section>
                        <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
                          <InsightList title={`Fortalezas de ${projectName}`} items={competitorContent.clientStrengths} />
                          <InsightList title="Riesgos a vigilar" items={competitorContent.clientRisks} />
                        </div>
                      </Section>

                      <Section title="Competidores analizados" count={competitorContent.competitors.length}>
                        <div className={cn(SURFACE, "divide-y divide-sys-line/60 overflow-hidden")}>
                          {competitorContent.competitors.map((competitor) => (
                            <CompetitorDeepDive
                              key={competitor.competitorId || competitor.name}
                              competitor={competitor}
                              onConfirm={(candidate) => void handleConfirmCompetitor(candidate)}
                            />
                          ))}
                        </div>
                      </Section>
                      {competitorManager}
                    </>
                  ) : activeTab === "comparison" ? (
                    <div className={cn(SURFACE, "overflow-x-auto")} tabIndex={0} role="region" aria-label="Comparativa con los competidores">
                      <table className="w-full min-w-[760px] border-collapse text-left text-[13px] leading-5">
                        <thead>
                          <tr className="border-b border-sys-line text-[12px]">
                            <th scope="col" className="sticky left-0 z-10 w-28 bg-sys-column px-3 py-2.5 font-normal text-sys-dim sm:w-40">Dimensión</th>
                            <th scope="col" className="min-w-48 px-3 py-2.5 font-semibold text-sys-strong">{projectName}</th>
                            {competitorContent.competitors.map((competitor) => (
                              <th scope="col" key={competitor.competitorId || competitor.name} className="min-w-48 px-3 py-2.5 font-medium text-sys-soft">{competitor.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-sys-line/60">
                          {competitorContent.comparisonDimensions.map((dimension) => (
                            <tr key={dimension.label}>
                              <th scope="row" className="sticky left-0 z-10 bg-sys-column px-3 py-3 align-top font-medium text-sys-soft">{dimension.label}</th>
                              <td className="px-3 py-3 align-top text-sys-strong">{dimension.clientValue}</td>
                              {competitorContent.competitors.map((competitor) => {
                                const value = dimension.competitorValues.find((item) => item.competitorId === competitor.competitorId)?.value
                                return <td key={competitor.competitorId || competitor.name} className={cn("px-3 py-3 align-top", value ? "text-sys-soft" : "text-sys-dim")}>{value || "Sin evidencia suficiente"}</td>
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <>
                      <p className="mb-3 text-[13px] text-sys-dim">Consultadas el {formatDate(latestRun?.completed_at)}. Abrí la original para validar cada conclusión.</p>
                      {sources.length === 0 ? <EmptyState title="No quedaron fuentes registradas para esta versión" /> : (
                        <ul className={cn(SURFACE, "divide-y divide-sys-line/60")}>
                          {sources.map((source) => (
                            <li key={source.id}>
                              <a href={source.url} target="_blank" rel="noopener noreferrer" className={ROW}>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sys-strong">{source.title || getDomain(source.url)}</span>
                                  <span className="block truncate text-[12px] text-sys-dim">{source.url}</span>
                                </span>
                                <span className="hidden shrink-0 text-[12px] text-sys-dim sm:inline">{SOURCE_LABELS[source.source_type] || "Web"}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-6"><Limitations items={selectedLimitations} /></div>
                    </>
                  )}
                </div>
              </>
            )}
          </main>
        </div>
      </div>

      <ResearchContextDialog
        open={researchDialogOpen}
        onOpenChange={setResearchDialogOpen}
        error={error}
        projectName={projectName}
        initialContext={initialResearchContext}
        generating={generating}
        onSubmit={handleResearchGenerate}
      />
      <AddCompetitorDialog open={addDialogOpen} onOpenChange={setAddDialogOpen} error={error} onSubmit={addCompetitor} />
    </div>
  )
}
