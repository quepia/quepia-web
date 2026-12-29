"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Check, Copy, History, Loader2, X } from "lucide-react"
import type {
  CreativeDirectionsResult,
  CreativeInlineReference,
  CreativePieceContext,
  CreativePromptPack,
  CreativePromptVersion,
  CreativeReview,
  CreativeStudioContextResponse,
  CreativeStudioDraft,
} from "@/lib/ai/creative-studio-types"
import { EMPTY_CREATIVE_PIECE_CONTEXT } from "@/lib/ai/creative-studio-types"
import { readCreativeStudioDraft, saveCreativeStudioDraft } from "@/lib/sistema/creative-studio-draft"
import { cn } from "@/lib/sistema/utils"
import { Button, EmptyState, Field, INPUT, Loading, Modal, ROW, Section, Stats, Status, SURFACE } from "@/components/sistema/ui"
import { BoardPopover, PanelItem } from "./board-popover"
import { Fold } from "./fold"

interface CreativeAIStudioModalProps {
  taskId: string
  isOpen: boolean
  onClose: () => void
  initialAssetId?: string | null
}

type StudioStep = "context" | "directions" | "prompt" | "review"
type BusyAction = "directions" | "prompt" | "review" | "save" | null

const STEPS: Array<{ id: StudioStep; label: string }> = [
  { id: "context", label: "Contexto" },
  { id: "directions", label: "Direcciones" },
  { id: "prompt", label: "Prompt" },
  { id: "review", label: "Revisión" },
]

const MODEL_OPTIONS = [
  ["general", "General"],
  ["chatgpt", "ChatGPT Image"],
  ["midjourney", "Midjourney"],
  ["imagen", "Imagen"],
  ["firefly", "Adobe Firefly"],
] as const

const PRODUCTION_OPTIONS = [
  ["photo-with-overlay", "Imagen base + titular en diseño"],
  ["visual-only", "Solo imagen, sin texto"],
] as const

const LANGUAGE_OPTIONS = [["en", "Inglés"], ["es", "Español"]] as const

const MAX_INLINE_REFERENCES = 4
const MAX_REFERENCE_FILE_SIZE = 12 * 1024 * 1024

function fileToDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error("No se pudo leer la referencia"))
    reader.onload = () => resolve(String(reader.result || ""))
    reader.readAsDataURL(file)
  })
}

async function prepareInlineReference(file: File): Promise<CreativeInlineReference> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error(`${file.name}: formato no compatible`)
  if (file.size > MAX_REFERENCE_FILE_SIZE) throw new Error(`${file.name}: supera 12 MB`)

  const source = await fileToDataUrl(file)
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new window.Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error(`${file.name}: no se pudo procesar`))
    element.src = source
  })
  const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error(`${file.name}: no se pudo preparar`)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const compressed = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.7))
  if (!compressed || compressed.size > 850_000) throw new Error(`${file.name}: no se pudo reducir lo suficiente`)

  return {
    id: crypto.randomUUID(),
    name: file.name || "referencia-pegada.webp",
    mediaType: "image/webp",
    dataUrl: await fileToDataUrl(compressed),
  }
}

function normalizePromptPack(pack: CreativePromptPack): CreativePromptPack {
  return {
    ...pack,
    captionBoundary: pack.captionBoundary || "",
    variations: Array.isArray(pack.variations) ? pack.variations : [],
    publishabilityChecklist: Array.isArray(pack.publishabilityChecklist) ? pack.publishabilityChecklist : [],
  }
}

function normalizeReview(review: CreativeReview | null): CreativeReview | null {
  if (!review) return null
  const legacyScores = review.scores as CreativeReview["scores"] & Record<string, number>
  return {
    ...review,
    verdict: review.verdict || "needs-work",
    scores: {
      brandConsistency: legacyScores.brandConsistency || 1,
      taskAlignment: legacyScores.taskAlignment || legacyScores.messageClarity || 1,
      socialPublishability: legacyScores.socialPublishability || legacyScores.technicalCompliance || 1,
      mobileLegibility: legacyScores.mobileLegibility || legacyScores.composition || 1,
      visualAuthenticity: legacyScores.visualAuthenticity || 1,
    },
    layoutCorrection: review.layoutCorrection || "",
  }
}

function buildInitialPieceContext(context: CreativeStudioContextResponse): CreativePieceContext {
  const task = context.task
  const brief = context.brief
  return {
    ...EMPTY_CREATIVE_PIECE_CONTEXT,
    deliverableType: task.taskType || "Diseño visual",
    platform: brief?.platforms?.[0] || "",
    format: brief?.output_formats?.[0] || "",
    objective: task.title,
  }
}

function formatPromptPack(pack: CreativePromptPack) {
  return [
    pack.title,
    pack.rationale ? `RATIONALE\n${pack.rationale}` : "",
    `VISUAL PROMPT\n${pack.visualPrompt}`,
    pack.brandRules ? `BRAND RULES\n${pack.brandRules}` : "",
    pack.negativePrompt ? `NEGATIVE PROMPT\n${pack.negativePrompt}` : "",
    pack.layoutNotes ? `LAYOUT NOTES\n${pack.layoutNotes}` : "",
    pack.exactCopy ? `DESIGN HEADLINE — DO NOT SEND TO IMAGE GENERATOR\n${pack.exactCopy}` : "",
    pack.captionBoundary ? `CAPTION BOUNDARY\n${pack.captionBoundary}` : "",
    pack.technicalSettings ? `TECHNICAL SETTINGS\n${pack.technicalSettings}` : "",
    pack.variations.length ? `VARIATIONS\n${pack.variations.map((variation, index) => `${index + 1}. ${variation}`).join("\n")}` : "",
    pack.publishabilityChecklist.length ? `PUBLISHABILITY CHECKLIST\n${pack.publishabilityChecklist.map((item) => `- ${item}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n")
}

export function CreativeAIStudioModal({ taskId, isOpen, onClose, initialAssetId }: CreativeAIStudioModalProps) {
  const [context, setContext] = useState<CreativeStudioContextResponse | null>(null)
  const [loadingContext, setLoadingContext] = useState(false)
  const [activeStep, setActiveStep] = useState<StudioStep>("context")
  const [pieceContext, setPieceContext] = useState<CreativePieceContext>(EMPTY_CREATIVE_PIECE_CONTEXT)
  const [directionsResult, setDirectionsResult] = useState<CreativeDirectionsResult | null>(null)
  const [selectedDirectionId, setSelectedDirectionId] = useState("")
  const [promptPack, setPromptPack] = useState<CreativePromptPack | null>(null)
  const [review, setReview] = useState<CreativeReview | null>(null)
  const [inlineReferences, setInlineReferences] = useState<CreativeInlineReference[]>([])
  const [referenceAssetIds, setReferenceAssetIds] = useState<string[]>([])
  const [reviewAssetIds, setReviewAssetIds] = useState<string[]>([])
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [referenceBusy, setReferenceBusy] = useState(false)
  const [draftReady, setDraftReady] = useState(false)
  const [draftStatus, setDraftStatus] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [error, setError] = useState("")
  const [copiedField, setCopiedField] = useState("")
  const [assetsUsed, setAssetsUsed] = useState(0)
  const [assetsFailed, setAssetsFailed] = useState(0)
  const copyTimerRef = useRef<number | null>(null)
  const latestDraftRef = useRef<CreativeStudioDraft | null>(null)

  const selectedDirection = directionsResult?.directions.find((direction) => direction.id === selectedDirectionId) || null

  const buildDraft = useCallback((): CreativeStudioDraft => ({
    taskId,
    pieceContext,
    directionsResult,
    selectedDirectionId,
    promptPack,
    review,
    referenceAssetIds,
    reviewAssetIds,
    inlineReferences,
    activeStep,
    updatedAt: new Date().toISOString(),
  }), [activeStep, directionsResult, inlineReferences, pieceContext, promptPack, referenceAssetIds, review, reviewAssetIds, selectedDirectionId, taskId])

  const persistDraft = useCallback(async () => {
    if (!draftReady || !taskId) return
    setDraftStatus("saving")
    try {
      await saveCreativeStudioDraft(buildDraft())
      setDraftStatus("saved")
    } catch (draftError) {
      console.error("[CreativeStudioDraft] Error:", draftError)
      setDraftStatus("error")
    }
  }, [buildDraft, draftReady, taskId])

  useEffect(() => {
    latestDraftRef.current = draftReady ? buildDraft() : null
  }, [buildDraft, draftReady])

  useEffect(() => () => {
    const latest = latestDraftRef.current
    if (latest) void saveCreativeStudioDraft(latest)
  }, [])

  const closeStudio = useCallback(() => {
    void persistDraft()
    onClose()
  }, [onClose, persistDraft])

  const loadContext = useCallback(async (signal?: AbortSignal) => {
    if (!taskId) return
    setLoadingContext(true)
    setDraftReady(false)
    setDraftStatus("idle")
    setError("")
    try {
      const response = await fetch(`/api/ai/creative-studio/context?taskId=${encodeURIComponent(taskId)}`, { signal })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo cargar el Estudio Creativo")
      const next = data as CreativeStudioContextResponse
      let draft: CreativeStudioDraft | null = null
      try {
        draft = await readCreativeStudioDraft(taskId)
      } catch (draftError) {
        console.error("[CreativeStudioDraft] Read error:", draftError)
        setDraftStatus("error")
      }
      if (signal?.aborted) return
      setContext(next)
      const assetId = initialAssetId && next.assets.some((asset) => asset.id === initialAssetId) ? initialAssetId : null
      const validAssetIds = new Set(next.assets.map((asset) => asset.id))
      const savedPiece = draft?.pieceContext as (CreativePieceContext & { exactText?: string }) | undefined
      setPieceContext({
        ...buildInitialPieceContext(next),
        ...(savedPiece || {}),
        headlineText: savedPiece?.headlineText || savedPiece?.exactText || "",
        productionMode: savedPiece?.productionMode || "photo-with-overlay",
      })
      setReviewAssetIds(assetId ? [assetId] : (draft?.reviewAssetIds || []).filter((id) => validAssetIds.has(id)))
      setReferenceAssetIds((draft?.referenceAssetIds || []).filter((id) => validAssetIds.has(id)))
      setInlineReferences((draft?.inlineReferences || [])
        .filter((item) => item.dataUrl?.startsWith("data:image/"))
        .slice(0, MAX_INLINE_REFERENCES))
      setDirectionsResult(draft?.directionsResult || null)
      setSelectedDirectionId(draft?.selectedDirectionId || "")
      setPromptPack(draft?.promptPack ? normalizePromptPack(draft.promptPack) : null)
      setReview(normalizeReview(draft?.review || null))
      setActiveStep(assetId ? "review" : draft?.activeStep || "context")
      setDraftReady(true)
      if (draft) setDraftStatus("saved")
    } catch (loadError) {
      if (loadError instanceof Error && loadError.name === "AbortError") return
      setError(loadError instanceof Error ? loadError.message : "No se pudo cargar el Estudio Creativo")
    } finally {
      if (!signal?.aborted) setLoadingContext(false)
    }
  }, [initialAssetId, taskId])

  useEffect(() => {
    if (!isOpen) return
    const controller = new AbortController()
    void loadContext(controller.signal)
    return () => controller.abort()
  }, [isOpen, loadContext])

  useEffect(() => {
    if (!isOpen || !draftReady) return
    const timer = window.setTimeout(() => void persistDraft(), 450)
    return () => window.clearTimeout(timer)
  }, [draftReady, isOpen, persistDraft])

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
  }, [])

  const callStudio = async (action: Exclude<BusyAction, "save" | null>, extra?: Record<string, unknown>) => {
    setBusyAction(action)
    setError("")
    setAssetsUsed(0)
    setAssetsFailed(0)
    try {
      const selectedAssetIds = action === "review" ? reviewAssetIds : referenceAssetIds
      const response = await fetch("/api/ai/creative-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId,
          action,
          pieceContext,
          selectedAssetIds,
          inlineReferences: action === "review" ? [] : inlineReferences,
          ...extra,
        }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo completar la acción")
      setAssetsUsed(Number(data?.assetsUsed || 0))
      setAssetsFailed(Number(data?.assetsFailed || 0))
      return data?.result
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "No se pudo completar la acción")
      return null
    } finally {
      setBusyAction(null)
    }
  }

  const generateDirections = async () => {
    const result = await callStudio("directions") as CreativeDirectionsResult | null
    if (!result) return
    setDirectionsResult(result)
    setSelectedDirectionId(result.directions[0]?.id || "")
    setPromptPack(null)
    setReview(null)
    setActiveStep("directions")
  }

  const generatePrompt = async () => {
    if (!selectedDirection) {
      setError("Seleccioná una dirección creativa")
      return
    }
    const result = await callStudio("prompt", { selectedDirection }) as CreativePromptPack | null
    if (!result) return
    setPromptPack(result)
    setReview(null)
    setActiveStep("prompt")
  }

  const reviewResult = async () => {
    const result = await callStudio("review", { promptPack }) as CreativeReview | null
    if (!result) return
    setReview(result)
    setActiveStep("review")
  }

  const saveVersion = async () => {
    if (!promptPack) {
      setError("Generá un prompt antes de guardarlo")
      return
    }
    setBusyAction("save")
    setError("")
    try {
      const response = await fetch("/api/ai/creative-studio/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId,
          pieceContext,
          directions: directionsResult?.directions || [],
          selectedDirection,
          promptPack,
          review,
          selectedAssetIds: Array.from(new Set([...referenceAssetIds, ...reviewAssetIds])),
        }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo guardar la versión")
      const version = data.version as CreativePromptVersion
      setContext((current) => current ? {
        ...current,
        versions: [version, ...current.versions.filter((item) => item.id !== version.id)],
      } : current)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "No se pudo guardar la versión")
    } finally {
      setBusyAction(null)
    }
  }

  const loadVersion = (version: CreativePromptVersion) => {
    const savedPiece = version.piece_context as CreativePieceContext & { exactText?: string }
    setPieceContext({
      ...EMPTY_CREATIVE_PIECE_CONTEXT,
      ...savedPiece,
      headlineText: savedPiece.headlineText || savedPiece.exactText || "",
      productionMode: savedPiece.productionMode || "photo-with-overlay",
    })
    setDirectionsResult({ directions: version.directions, contextGaps: [], assumptions: [] })
    setSelectedDirectionId(version.selected_direction?.id || version.directions[0]?.id || "")
    setPromptPack(normalizePromptPack(version.prompt_pack))
    setReview(normalizeReview(version.review))
    setReferenceAssetIds(version.source_asset_ids || [])
    setReviewAssetIds(version.review ? version.source_asset_ids || [] : [])
    setActiveStep(version.review ? "review" : "prompt")
    setError("")
  }

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text)
    setCopiedField(key)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedField(""), 1600)
  }

  const toggleAsset = (assetId: string, mode: "reference" | "review") => {
    const setter = mode === "reference" ? setReferenceAssetIds : setReviewAssetIds
    setter((current) => current.includes(assetId)
      ? current.filter((id) => id !== assetId)
      : current.length >= 6 ? current : [...current, assetId])
  }

  const addInlineReferenceFiles = useCallback(async (files: File[]) => {
    const availableSlots = MAX_INLINE_REFERENCES - inlineReferences.length
    const candidates = files.filter((file) => file.type.startsWith("image/")).slice(0, availableSlots)
    if (!candidates.length) {
      setError(availableSlots <= 0 ? `Podés adjuntar hasta ${MAX_INLINE_REFERENCES} referencias pegadas` : "Pegá o seleccioná archivos de imagen")
      return
    }
    setReferenceBusy(true)
    setError("")
    try {
      const prepared = await Promise.allSettled(candidates.map(prepareInlineReference))
      const accepted = prepared.flatMap((result) => result.status === "fulfilled" ? [result.value] : [])
      const rejected = prepared.flatMap((result) => result.status === "rejected" ? [String(result.reason?.message || result.reason)] : [])
      if (accepted.length) {
        setInlineReferences((current) => [...current, ...accepted].slice(0, MAX_INLINE_REFERENCES))
      }
      if (rejected.length) setError(rejected.join(" · "))
    } finally {
      setReferenceBusy(false)
    }
  }, [inlineReferences.length])

  useEffect(() => {
    if (!isOpen || activeStep !== "context") return
    const handlePaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"))
      if (!files.length) return
      event.preventDefault()
      void addInlineReferenceFiles(files)
    }
    window.addEventListener("paste", handlePaste, true)
    return () => window.removeEventListener("paste", handlePaste, true)
  }, [activeStep, addInlineReferenceFiles, isOpen])

  if (!isOpen) return null

  const lastAvailable = promptPack ? 3 : directionsResult ? 2 : context ? 1 : 0
  const canSave = Boolean(promptPack) && context?.persistenceAvailable !== false
  const saveTitle = context?.persistenceAvailable === false ? "Falta aplicar la migración del Estudio Creativo" : undefined
  const saveButton = (primary: boolean) => promptPack && (
    <Button variant={primary ? "primary" : "secondary"} onClick={() => void saveVersion()} loading={busyAction === "save"} disabled={busyAction !== null || !canSave} title={saveTitle}>
      Guardar versión
    </Button>
  )

  const actions: Record<StudioStep, React.ReactNode> = {
    context: (
      <>
        {saveButton(false)}
        <Button variant="primary" onClick={() => void generateDirections()} loading={busyAction === "directions"} disabled={busyAction !== null || !context?.brief}>
          Crear 3 direcciones
        </Button>
      </>
    ),
    directions: directionsResult ? (
      <>
        {saveButton(false)}
        <Button onClick={() => void generateDirections()} loading={busyAction === "directions"} disabled={busyAction !== null}>Regenerar</Button>
        <Button variant="primary" onClick={() => void generatePrompt()} loading={busyAction === "prompt"} disabled={!selectedDirectionId || busyAction !== null}>Crear prompt</Button>
      </>
    ) : <Button onClick={() => setActiveStep("context")}>Volver al contexto</Button>,
    prompt: promptPack ? (
      <>
        <Button onClick={() => setActiveStep("review")}>Revisar un resultado</Button>
        {saveButton(true)}
      </>
    ) : <Button onClick={() => setActiveStep("directions")}>Volver a direcciones</Button>,
    review: (
      <>
        {saveButton(false)}
        <Button variant="primary" onClick={() => void reviewResult()} loading={busyAction === "review"} disabled={busyAction !== null || reviewAssetIds.length === 0}>
          Analizar resultado
        </Button>
      </>
    ),
  }

  const usage = [
    assetsUsed > 0 && `La IA miró ${assetsUsed} ${assetsUsed === 1 ? "archivo" : "archivos"}.`,
    assetsFailed > 0 && `${assetsFailed} no se ${assetsFailed === 1 ? "pudo" : "pudieron"} analizar.`,
  ].filter(Boolean).join(" ")

  return (
    <Modal
      title="Estudio con IA"
      description={context?.task.title || "Cargando la tarea…"}
      size="xl"
      onClose={closeStudio}
      className="h-[100svh] rounded-t-none sm:h-[90vh]"
      footer={context && (
        <>
          <div className="min-w-0 flex-1 basis-full text-[12px] sm:basis-0" aria-live="polite">
            {error ? <p role="alert" className="text-sys-danger">{error}</p>
              : activeStep === "context" && !context.brief ? <p className="text-sys-warn">Falta el brief del cliente. Crealo para poder generar.</p>
                : !busyAction && usage ? <p className="text-sys-dim">{usage}</p>
                  : <p className={draftStatus === "error" ? "text-sys-warn" : "text-sys-dim"}>
                    {draftStatus === "saving" ? "Guardando borrador…" : draftStatus === "saved" ? "Borrador guardado" : draftStatus === "error" ? "No se pudo guardar el borrador" : ""}
                  </p>}
          </div>
          {actions[activeStep]}
        </>
      )}
    >
      {loadingContext ? <Loading label="Cargando brief y tarea" className="py-24" /> : !context ? (
        <EmptyState className="py-24" title="No se pudo abrir el estudio" description={error || "Reintentá cargar el contexto."} action={<Button onClick={() => void loadContext()}>Reintentar</Button>} />
      ) : (
        <>
          <div className="sticky -top-4 z-10 -mx-5 -mt-4 mb-5 flex items-center justify-between gap-3 border-b border-sys-line bg-sys-panel px-5">
            <nav aria-label="Pasos del estudio" className="flex min-w-0 gap-4 overflow-x-auto [scrollbar-width:none] sm:gap-5">
              {STEPS.map((step, index) => {
                const active = activeStep === step.id
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    disabled={index > lastAvailable && step.id !== "review"}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "flex h-10 shrink-0 items-center border-b-2 text-[13px] transition-colors focus-visible:!outline-offset-[-2px] disabled:cursor-not-allowed disabled:opacity-40",
                      active ? "border-sys-strong font-medium text-sys-strong" : "border-transparent text-sys-dim enabled:hover:text-sys-strong",
                    )}
                  >
                    {step.label}
                  </button>
                )
              })}
            </nav>
            {context.versions.length > 0 && (
              <BoardPopover
                label="Versiones guardadas"
                align="right"
                triggerClassName="-mr-2.5 max-sm:px-2"
                trigger={<><History className="h-3.5 w-3.5" /><span className="max-sm:hidden">Versiones</span><span className="tabular-nums text-sys-dim">{context.versions.length}</span></>}
              >
                {(close) => context.versions.map((version) => (
                  <PanelItem key={version.id} onClick={() => { loadVersion(version); close() }}>
                    <span className="tabular-nums">v{version.version_number}</span>
                    <span className="text-sys-dim">{new Date(version.created_at).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" })}</span>
                  </PanelItem>
                ))}
              </BoardPopover>
            )}
          </div>

          {activeStep === "context" && (
            <ContextStep
              context={context}
              value={pieceContext}
              onChange={setPieceContext}
              selectedAssetIds={referenceAssetIds}
              onToggleAsset={(id) => toggleAsset(id, "reference")}
              inlineReferences={inlineReferences}
              onAddInlineReferences={(files) => void addInlineReferenceFiles(files)}
              onRemoveInlineReference={(id) => setInlineReferences((current) => current.filter((item) => item.id !== id))}
              referenceBusy={referenceBusy}
            />
          )}
          {activeStep === "directions" && (
            <DirectionsStep result={directionsResult} selectedId={selectedDirectionId} onSelect={setSelectedDirectionId} />
          )}
          {activeStep === "prompt" && (
            <PromptStep pack={promptPack} onChange={setPromptPack} onCopy={(key, text) => void copyText(key, text)} copiedField={copiedField} />
          )}
          {activeStep === "review" && (
            <ReviewStep
              assets={context.assets}
              selectedAssetIds={reviewAssetIds}
              onToggleAsset={(id) => toggleAsset(id, "review")}
              review={review}
              onCopy={(text) => void copyText("correction", text)}
              copied={copiedField === "correction"}
              hasPrompt={Boolean(promptPack)}
            />
          )}
        </>
      )}
    </Modal>
  )
}

function ContextStep({ context, value, onChange, selectedAssetIds, onToggleAsset, inlineReferences, onAddInlineReferences, onRemoveInlineReference, referenceBusy }: {
  context: CreativeStudioContextResponse
  value: CreativePieceContext
  onChange: (value: CreativePieceContext) => void
  selectedAssetIds: string[]
  onToggleAsset: (id: string) => void
  inlineReferences: CreativeInlineReference[]
  onAddInlineReferences: (files: File[]) => void
  onRemoveInlineReference: (id: string) => void
  referenceBusy: boolean
}) {
  const update = <K extends keyof CreativePieceContext>(key: K, next: CreativePieceContext[K]) => onChange({ ...value, [key]: next })
  const advanced = [
    value.deliverableType,
    PRODUCTION_OPTIONS.find(([key]) => key === value.productionMode)?.[1],
    MODEL_OPTIONS.find(([key]) => key === value.modelTarget)?.[1],
    value.promptLanguage === "en" ? "prompt en inglés" : "prompt en español",
    value.campaignExceptions.trim() && "con excepciones",
  ].filter(Boolean).join(", ")

  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <div className="space-y-4">
        <Field label="Qué necesitás ver" hint="Si lo dejás vacío, la IA propone.">
          <textarea rows={4} value={value.visualRequest} onChange={(event) => update("visualRequest", event.target.value)} placeholder="Escena, producto, personaje, metáfora o idea inicial" className={AREA} />
        </Field>
        <Field label="Objetivo de la pieza">
          <textarea rows={2} value={value.objective} onChange={(event) => update("objective", event.target.value)} placeholder="Qué debe comunicar o provocar" className={AREA} />
        </Field>
        <Field label="Titular breve" hint="Se agrega después, en diseño. La imagen se genera sin texto.">
          <textarea rows={2} value={value.headlineText} onChange={(event) => update("headlineText", event.target.value)} placeholder="Ej. Cuando vacacionás y te quedás a vivir" className={AREA} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Plataforma"><input value={value.platform} onChange={(event) => update("platform", event.target.value)} placeholder="Ej. Instagram" className={INPUT} /></Field>
          <Field label="Formato"><input value={value.format} onChange={(event) => update("format", event.target.value)} placeholder="Ej. vertical 4:5, 1080×1350" className={INPUT} /></Field>
        </div>

        <InlineReferenceSelector references={inlineReferences} onAdd={onAddInlineReferences} onRemove={onRemoveInlineReference} busy={referenceBusy} />
        {context.assets.length > 0 && (
          <AssetSelector title="Usar archivos de la tarea como referencia" assets={context.assets} selectedIds={selectedAssetIds} onToggle={onToggleAsset} />
        )}
        <Field label="Qué tomar de las referencias y qué no copiar">
          <textarea rows={2} value={value.referenceNotes} onChange={(event) => update("referenceNotes", event.target.value)} className={AREA} />
        </Field>

        <Fold title="Más opciones" summary={advanced}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tipo de entregable"><input value={value.deliverableType} onChange={(event) => update("deliverableType", event.target.value)} placeholder="Ej. post, portada, foto de producto" className={INPUT} /></Field>
            <SelectField label="Modo de producción" value={value.productionMode} onChange={(next) => update("productionMode", next as CreativePieceContext["productionMode"])} options={PRODUCTION_OPTIONS} />
            <SelectField label="Modelo destino" value={value.modelTarget} onChange={(next) => update("modelTarget", next as CreativePieceContext["modelTarget"])} options={MODEL_OPTIONS} />
            <SelectField label="Idioma del prompt" value={value.promptLanguage} onChange={(next) => update("promptLanguage", next as CreativePieceContext["promptLanguage"])} options={LANGUAGE_OPTIONS} />
          </div>
          <Field label="Excepciones de campaña">
            <textarea rows={2} value={value.campaignExceptions} onChange={(event) => update("campaignExceptions", event.target.value)} placeholder="Reglas que pesan más que la guía de marca, solo para esta pieza" className={AREA} />
          </Field>
        </Fold>
      </div>
      <KnownContext context={context} />
    </div>
  )
}

/** Lo que la IA ya recibe sin que nadie lo escriba. */
function KnownContext({ context }: { context: CreativeStudioContextResponse }) {
  const { brief, briefCoverage } = context
  const traits = [...(brief?.brand_personality || []).slice(0, 5), ...(brief?.visual_style_keywords || []).slice(0, 5)]
  return (
    <aside className="space-y-5 border-t border-sys-line pt-5 text-[12px] leading-5 text-sys-dim lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
      <h3 className="text-[13px] font-semibold text-sys-strong">Lo que la IA ya sabe</h3>
      <div>
        <p className="font-medium text-sys-soft">Tarea</p>
        <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap">{context.task.description || "No tiene descripción."}</p>
      </div>
      <div>
        <p className="font-medium text-sys-soft">Brief de {brief?.brand_name || context.task.projectName || "la marca"}</p>
        {brief ? (
          <>
            <p className="mt-1 tabular-nums">{briefCoverage.completed} de {briefCoverage.total} áreas completas</p>
            {briefCoverage.missing.length > 0 && <p className="mt-1">Falta: {briefCoverage.missing.join(", ")}.</p>}
            {traits.length > 0 && <p className="mt-1">{traits.join(", ")}</p>}
            {(brief.color_palette || []).length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                {(brief.color_palette || []).slice(0, 5).map((color, index) => (
                  <li key={`${color.hex}-${index}`} className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full ring-1 ring-sys-line" style={{ backgroundColor: color.hex }} />{color.name || color.hex}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : <p className="mt-1 text-sys-warn">Todavía no hay brief.</p>}
      </div>
      <div>
        <p className="font-medium text-sys-soft">Estrategia</p>
        <p className="mt-1">
          {context.activeStrategyCount > 0
            ? `${context.activeStrategyCount} ${context.activeStrategyCount === 1 ? "documento activo" : "documentos activos"} de Inteligencia.`
            : "Sin documentos activos. Se activan desde Inteligencia."}
        </p>
      </div>
    </aside>
  )
}

function DirectionsStep({ result, selectedId, onSelect }: {
  result: CreativeDirectionsResult | null
  selectedId: string
  onSelect: (id: string) => void
}) {
  if (!result) return <EmptyState className="py-20" title="Todavía no hay direcciones" description="Completá el contexto y generá tres rutas visuales." />
  const selected = result.directions.find((direction) => direction.id === selectedId)
  const details = selected ? ([
    ["Gancho", selected.socialHook],
    ["Imagen base", selected.imagePlan],
    ["Metáfora", selected.visualMetaphor],
    ["Composición", selected.composition],
    ["Lectura en el celular", selected.mobileRead],
    ["Estilo", selected.styleMood],
    ["Relación con la marca", selected.brandConnection],
    ["Riesgo", selected.risk],
  ] as const).filter(([, text]) => text) : []

  return (
    <div>
      <div role="group" aria-label="Direcciones creativas" className="grid gap-3 lg:grid-cols-3">
        {result.directions.map((direction) => {
          const active = selectedId === direction.id
          return (
            <button
              key={direction.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelect(direction.id)}
              className={cn("flex flex-col rounded-lg border bg-sys-column p-4 text-left transition-colors", active ? "border-sys-accent" : "border-transparent hover:bg-sys-hover")}
            >
              <span className="flex w-full items-start justify-between gap-3 text-[15px] font-semibold text-sys-strong">
                {direction.title}
                <Check className={cn("mt-0.5 h-4 w-4 shrink-0 text-sys-accent", !active && "invisible")} aria-hidden />
              </span>
              <span className="mt-2 text-[13px] leading-5 text-sys-soft">{direction.concept}</span>
              {direction.headline && <span className="mt-3 text-[13px] text-sys-strong">«{direction.headline}»</span>}
            </button>
          )
        })}
      </div>

      {selected && (
        <Section title={selected.title} className="mt-6 pb-0">
          <dl className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
            {details.map(([label, text]) => (
              <div key={label}>
                <dt className={cn("text-[12px]", label === "Riesgo" ? "text-sys-warn" : "text-sys-dim")}>{label}</dt>
                <dd className="mt-0.5 text-[13px] leading-5 text-sys-soft">{text}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {(result.contextGaps.length > 0 || result.assumptions.length > 0) && (
        <div className="mt-6 grid gap-x-10 gap-y-5 border-t border-sys-line pt-6 sm:grid-cols-2">
          <TextList title="Datos que faltaron" items={result.contextGaps} />
          <TextList title="Lo que la IA supuso" items={result.assumptions} />
        </div>
      )}
    </div>
  )
}

function PromptStep({ pack, onChange, onCopy, copiedField }: {
  pack: CreativePromptPack | null
  onChange: (pack: CreativePromptPack) => void
  onCopy: (key: string, text: string) => void
  copiedField: string
}) {
  if (!pack) return <EmptyState className="py-20" title="Todavía no hay prompt" description="Elegí una dirección creativa para producirlo." />
  const update = <K extends keyof CreativePromptPack>(key: K, value: CreativePromptPack[K]) => onChange({ ...pack, [key]: value })
  const lines = (value: string) => value.split("\n").map((item) => item.trim()).filter(Boolean)
  const field = (id: string, label: string, value: string, change: (value: string) => void, rows = 4) => (
    <PromptField label={label} value={value} onChange={change} onCopy={() => onCopy(id, value)} copied={copiedField === id} rows={rows} />
  )
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="text-[15px] font-semibold text-sys-strong">{pack.title}</h3>
          {pack.rationale && <p className="mt-1 max-w-[70ch] text-[13px] leading-5 text-sys-dim">{pack.rationale}</p>}
        </div>
        <CopyButton label="Copiar todo" copied={copiedField === "all"} onClick={() => onCopy("all", formatPromptPack(pack))} />
      </div>
      <div>
        {field("visual", "Prompt de la imagen, sin texto", pack.visualPrompt, (value) => update("visualPrompt", value), 10)}
        <p className="mt-1.5 text-[12px] text-sys-dim">Es lo único que va al generador. El titular y el caption quedan aparte para que no aparezcan escritos en la imagen.</p>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {field("negative", "Qué evitar (negative prompt)", pack.negativePrompt, (value) => update("negativePrompt", value))}
        {field("copy", "Titular para agregar en diseño", pack.exactCopy, (value) => update("exactCopy", value))}
      </div>
      <Fold title="Más indicaciones" summary="Marca, layout, caption, ajustes técnicos, variaciones y checklist">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {field("brand", "Reglas de marca", pack.brandRules, (value) => update("brandRules", value))}
          {field("layout", "Layout y lectura en el celular", pack.layoutNotes, (value) => update("layoutNotes", value))}
          {field("caption", "Qué va solo en el caption", pack.captionBoundary, (value) => update("captionBoundary", value))}
          {field("technical", "Ajustes técnicos", pack.technicalSettings, (value) => update("technicalSettings", value))}
          {field("variations", "Variaciones, una por línea", pack.variations.join("\n"), (value) => update("variations", lines(value)), 5)}
          {field("checklist", "Checklist antes de publicar, uno por línea", pack.publishabilityChecklist.join("\n"), (value) => update("publishabilityChecklist", lines(value)), 5)}
        </div>
      </Fold>
    </div>
  )
}

const VERDICTS = {
  publishable: { label: "Se puede publicar", tone: "ok" },
  "needs-work": { label: "Necesita ajustes", tone: "warn" },
  reject: { label: "Hay que rehacerlo", tone: "danger" },
} as const

function ReviewStep({ assets, selectedAssetIds, onToggleAsset, review, onCopy, copied, hasPrompt }: {
  assets: CreativeStudioContextResponse["assets"]
  selectedAssetIds: string[]
  onToggleAsset: (id: string) => void
  review: CreativeReview | null
  onCopy: (text: string) => void
  copied: boolean
  hasPrompt: boolean
}) {
  const verdict = review && VERDICTS[review.verdict]
  return (
    <div>
      {review && verdict && (
        <div className="mb-6 border-b border-sys-line pb-6">
          <h3 className="text-[15px] font-semibold"><Status tone={verdict.tone} className="text-[15px] font-semibold">{verdict.label}</Status></h3>
          <p className="mt-1.5 max-w-[70ch] text-[13px] leading-5 text-sys-soft">{review.summary}</p>
          <Stats
            className="mt-4 [grid-template-columns:repeat(auto-fit,minmax(110px,1fr))]"
            items={([
              ["Marca", review.scores.brandConsistency],
              ["Tarea", review.scores.taskAlignment],
              ["Redes", review.scores.socialPublishability],
              ["Celular", review.scores.mobileLegibility],
              ["Naturalidad", review.scores.visualAuthenticity],
            ] as const).map(([label, value]) => ({ label, value: <>{value}<span className="text-[12px] font-normal text-sys-dim"> de 5</span></>, tone: value <= 2 ? "danger" as const : "default" as const }))}
          />
          <div className="mt-6 grid gap-x-10 gap-y-5 sm:grid-cols-2">
            <TextList title="Qué corregir" items={review.issues} />
            <TextList title="Qué funciona" items={review.strengths} />
          </div>
          <div className="mt-6">
            <div className="mb-1.5 flex min-h-8 items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold text-sys-strong">Prompt de corrección</h4>
              <CopyButton label="Copiar" copied={copied} onClick={() => onCopy(review.correctionPrompt)} />
            </div>
            <p className={cn(SURFACE, "whitespace-pre-wrap p-4 text-[13px] leading-6 text-sys-soft")}>{review.correctionPrompt}</p>
          </div>
          {(review.layoutCorrection || review.nextSteps.length > 0) && (
            <div className="mt-6 grid gap-x-10 gap-y-5 sm:grid-cols-2">
              {review.layoutCorrection && (
                <div>
                  <h4 className="text-[13px] font-semibold text-sys-strong">Titular y layout</h4>
                  <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-5 text-sys-soft">{review.layoutCorrection}</p>
                </div>
              )}
              <TextList title="Próximos pasos" items={review.nextSteps} />
            </div>
          )}
        </div>
      )}
      {assets.length > 0 ? (
        <AssetSelector title={review ? "Analizar de nuevo" : "Qué querés revisar"} hint="En un carrusel podés marcar todas las imágenes." assets={assets} selectedIds={selectedAssetIds} onToggle={onToggleAsset} />
      ) : (
        <EmptyState title="La tarea no tiene archivos" description="Subí el resultado a la tarea y volvé a abrir el estudio." />
      )}
      <p className="mt-3 text-[12px] text-sys-dim">
        {hasPrompt ? "Se compara con la guía del cliente, la tarea y el prompt actual." : "Se compara con la guía del cliente y la tarea. Si generás un prompt, también se compara con sus instrucciones."}
      </p>
    </div>
  )
}

function InlineReferenceSelector({ references, onAdd, onRemove, busy }: {
  references: CreativeInlineReference[]
  onAdd: (files: File[]) => void
  onRemove: (id: string) => void
  busy: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div>
      <p className="mb-1.5 flex justify-between gap-3 text-[12px] text-sys-dim">
        Referencias visuales <span className="tabular-nums">{references.length}/{MAX_INLINE_REFERENCES}</span>
      </p>
      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault()
          onAdd(Array.from(event.dataTransfer.files))
        }}
        className="flex flex-wrap gap-2"
      >
        {references.map((reference) => (
          <div key={reference.id} className="relative h-28 w-28 overflow-hidden rounded-md bg-sys-column">
            <div role="img" aria-label={reference.name} title={reference.name} className="h-full w-full bg-cover bg-center" style={{ backgroundImage: `url("${reference.dataUrl}")` }} />
            <button type="button" onClick={() => onRemove(reference.id)} aria-label={`Quitar ${reference.name}`} className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-md bg-black/70 text-[#fff] hover:bg-black [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={(event) => {
            onAdd(Array.from(event.target.files || []))
            event.target.value = ""
          }}
        />
        {references.length < MAX_INLINE_REFERENCES && (
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={cn("flex min-w-40 flex-1 items-center justify-center gap-2 rounded-md border border-dashed border-sys-line px-3 text-[13px] text-sys-dim transition-colors hover:border-sys-dim hover:text-sys-strong disabled:opacity-40", references.length ? "h-28" : "h-16")}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {busy ? "Preparando…" : "Pegá con ⌘V, arrastrá o elegí imágenes"}
          </button>
        )}
      </div>
    </div>
  )
}

function AssetSelector({ title, hint, assets, selectedIds, onToggle }: {
  title: string
  hint?: string
  assets: CreativeStudioContextResponse["assets"]
  selectedIds: string[]
  onToggle: (id: string) => void
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 flex w-full justify-between gap-3 text-[12px] text-sys-dim">
        {title} <span className="tabular-nums">{selectedIds.length}/6</span>
      </legend>
      <div className={cn(SURFACE, "max-h-56 divide-y divide-sys-line overflow-y-auto")}>
        {assets.map((asset) => {
          const selected = selectedIds.includes(asset.id)
          return (
            <label key={asset.versionId} className={cn(ROW, "cursor-pointer", !selected && selectedIds.length >= 6 && "cursor-not-allowed opacity-50")}>
              <input type="checkbox" checked={selected} disabled={!selected && selectedIds.length >= 6} onChange={() => onToggle(asset.id)} className="h-4 w-4 shrink-0 accent-sys-accent" />
              <span className={cn("min-w-0 flex-1 truncate", selected && "text-sys-strong")}>{asset.name}</span>
              {asset.assetType === "carousel" && <span className="shrink-0 text-[12px] tabular-nums text-sys-dim">Imagen {asset.groupOrder + 1}</span>}
              {asset.analysisStatus !== "ready" && <span className="shrink-0 text-[12px] text-sys-dim">Sin analizar</span>}
            </label>
          )
        })}
      </div>
      {hint && <p className="mt-1.5 text-[12px] text-sys-dim">{hint}</p>}
    </fieldset>
  )
}

const AREA = cn(INPUT, "resize-y leading-5")

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={INPUT}>
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </Field>
  )
}

function CopyButton({ label, copied, onClick }: { label: string; copied: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" onClick={onClick} className="px-2 text-[12px]">
      {copied ? <Check className="h-3.5 w-3.5 text-sys-ok" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copiado" : label}
    </Button>
  )
}

function PromptField({ label, value, onChange, onCopy, copied, rows }: { label: string; value: string; onChange: (value: string) => void; onCopy: () => void; copied: boolean; rows: number }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[12px] text-sys-dim">
        {label}
        <CopyButton label="Copiar" copied={copied} onClick={onCopy} />
      </div>
      <textarea aria-label={label} rows={rows} value={value} onChange={(event) => onChange(event.target.value)} className={cn(INPUT, "resize-y leading-6")} />
    </div>
  )
}

function TextList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <h4 className="text-[13px] font-semibold text-sys-strong">{title}</h4>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13px] leading-5 text-sys-soft marker:text-sys-dim">
        {items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}
      </ul>
    </div>
  )
}
