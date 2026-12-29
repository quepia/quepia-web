"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Image from "next/image"
import { Check, Copy, Plus, Upload, X } from "lucide-react"
import { Button, Field, IconButton, INPUT, Loading, Modal, SURFACE } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { createClient } from "@/lib/sistema/supabase/client"
import type { BriefColor, BriefReference } from "@/types/sistema"

import { changedBriefFields } from "@/lib/sistema/hooks/useClientBrief"
import { StoryImageBank } from "./story-image-bank"

function readDraft(key: string): Partial<BriefingData> | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null")
    return saved && typeof saved === "object" ? saved : null
  } catch { return null }
}

export interface BriefingData {
  project_type: string
  objectives: string
  target_audience: string
  tone_of_voice: string
  references: string
  budget?: string
  timeline?: string
  includes_ads?: boolean
  ad_budget?: string
  platforms?: string[]
  keep_existing_brand?: boolean
  existing_elements?: string
  content_frequency?: string
  key_messages?: string
  brand_name?: string
  industry?: string
  brand_description?: string
  value_proposition?: string
  brand_personality?: string[]
  visual_style_keywords?: string[]
  color_palette?: BriefColor[]
  typography?: string
  logo_storage_path?: string
  logo_file_name?: string
  image_direction?: string
  photography_style?: string
  composition_guidelines?: string
  must_include?: string
  avoid_elements?: string
  reference_links?: BriefReference[]
  output_formats?: string[]
  ai_generation_notes?: string
}

interface BriefingFormProps {
  projectId: string
  projectType?: string
  initialData?: BriefingData | null
  /** Mientras se lee lo guardado no se edita: un formulario vacío pisaría el brief. */
  loading?: boolean
  loadError?: string | null
  isOpen: boolean
  onClose: () => void
  onSave: (data: BriefingData) => Promise<boolean | void> | boolean | void
}

const PROJECT_TYPES = [
  ["campana_redes", "Campaña de redes"],
  ["rebranding", "Rebranding"],
  ["web_corporativa", "Web corporativa"],
  ["contenido_marca", "Contenido de marca"],
  ["otro", "Otro"],
] as const

const PERSONALITY_OPTIONS = ["Cercana", "Audaz", "Elegante", "Innovadora", "Humana", "Premium", "Minimalista", "Divertida"]
const STYLE_OPTIONS = ["Editorial", "Minimalista", "Orgánico", "Tecnológico", "Retro", "Cinematográfico", "3D", "Ilustrado"]
const OUTPUT_OPTIONS = ["Post 1:1", "Story 9:16", "Horizontal 16:9", "Banner web", "Impresión", "Fondo transparente"]
const PLATFORM_OPTIONS = ["Instagram", "Facebook", "TikTok", "LinkedIn", "X", "YouTube", "Pinterest"]
const STEPS = [
  { id: "context", label: "Contexto", description: "Qué se necesita crear, para quién y con qué objetivo." },
  { id: "brand", label: "Marca", description: "La base que se respeta en cualquier pieza." },
  { id: "visual", label: "Dirección visual", description: "La identidad traducida en decisiones visuales concretas." },
  { id: "delivery", label: "Entregables", description: "Dónde se publica, con qué material y con qué referencias." },
  { id: "ai", label: "Contexto para la IA", description: "Lo que recibe el generador de imágenes, armado con las otras secciones." },
] as const

type StepId = (typeof STEPS)[number]["id"]

const EMPTY_FORM: BriefingData = {
  project_type: "", objectives: "", target_audience: "", tone_of_voice: "", references: "",
  budget: "", timeline: "", includes_ads: false, ad_budget: "", platforms: [],
  keep_existing_brand: false, existing_elements: "", content_frequency: "", key_messages: "",
  brand_name: "", industry: "", brand_description: "", value_proposition: "", brand_personality: [],
  visual_style_keywords: [], color_palette: [{ name: "Principal", hex: "#22D3D1", usage: "Color dominante" }],
  typography: "", logo_storage_path: "", logo_file_name: "", image_direction: "", photography_style: "",
  composition_guidelines: "", must_include: "", avoid_elements: "", reference_links: [{ url: "", note: "" }],
  output_formats: [], ai_generation_notes: "",
}

const filled = (value?: string | string[]) => Array.isArray(value) ? value.length > 0 : Boolean(value?.trim())

/** Los datos que cuentan para saber qué falta. Los enlaces y las notas para la IA son opcionales. */
function briefProgress(form: BriefingData): Record<StepId, { id: string; label: string; done: boolean }[]> {
  const field = (id: keyof BriefingData, label: string, done = filled(form[id] as string | string[])) => ({ id, label, done })
  const colors = form.color_palette || []
  // El color que trae el formulario vacío no es un dato de la marca.
  const sample = EMPTY_FORM.color_palette![0]
  const onlySample = colors.length === 1 && colors[0].hex === sample.hex && colors[0].name === sample.name
  return {
    context: [
      field("project_type", "Tipo de proyecto"), field("brand_name", "Nombre"), field("industry", "Rubro"),
      field("objectives", "Objetivo"), field("target_audience", "Público"), field("key_messages", "Mensajes clave"),
    ],
    brand: [
      field("logo_file_name", "Logotipo", Boolean(form.logo_storage_path || form.logo_file_name)), field("brand_description", "Descripción"),
      field("value_proposition", "Propuesta de valor"), field("brand_personality", "Personalidad"), field("tone_of_voice", "Tono"),
      field("typography", "Tipografías"), ...(form.keep_existing_brand ? [field("existing_elements", "Elementos a conservar")] : []),
    ],
    visual: [
      field("color_palette", "Colores", !onlySample && colors.some((color) => filled(color.hex))), field("visual_style_keywords", "Estilos"),
      field("image_direction", "Dirección de arte"), field("photography_style", "Fotografía"), field("composition_guidelines", "Composición"),
      field("must_include", "Siempre incluir"), field("avoid_elements", "Evitar"),
    ],
    delivery: [
      field("output_formats", "Formatos"), field("platforms", "Plataformas"),
      ...(form.project_type === "campana_redes" || form.project_type === "contenido_marca" ? [field("content_frequency", "Frecuencia")] : []),
      ...(form.project_type === "campana_redes" && form.includes_ads ? [field("ad_budget", "Presupuesto de pauta")] : []),
      field("references", "Lectura de referencias"), field("timeline", "Plazo"), field("budget", "Presupuesto"),
    ],
    ai: [],
  }
}

export function BriefingForm({ projectId, projectType, initialData, loading = false, loadError, isOpen, onClose, onSave }: BriefingFormProps) {
  const [form, setForm] = useState<BriefingData>({ ...EMPTY_FORM })
  const [base, setBase] = useState<BriefingData | null>(null)
  const [oldDraft, setOldDraft] = useState<BriefingData | null>(null)
  const [activeStep, setActiveStep] = useState<StepId>("context")
  const [saving, setSaving] = useState(false)
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState("")
  const [saveError, setSaveError] = useState("")
  const [copied, setCopied] = useState(false)
  const storageKey = `briefing_changes_${projectId}`
  // Las versiones anteriores guardaban el formulario entero, aunque nadie lo hubiera tocado.
  const oldStorageKey = `briefing_draft_${projectId}`
  const initialJson = JSON.stringify(initialData || null)
  const hasChanges = Boolean(base && (logoFile || Object.keys(changedBriefFields(form, base)).length > 0))

  useEffect(() => {
    if (!isOpen) {
      setBase(null)
      setLogoFile(null)
      setLogoPreview("")
      setActiveStep("context")
      setSaveError("")
      return
    }
    if (loading || loadError) return
    const saved = JSON.parse(initialJson) as BriefingData | null
    const nextBase = { ...EMPTY_FORM, ...(saved || {}), project_type: saved?.project_type || projectType || "" }
    setBase(nextBase)
    setForm({ ...nextBase, ...readDraft(storageKey) })
    const previous = readDraft(oldStorageKey)
    setOldDraft(previous && Object.keys(changedBriefFields(previous, nextBase)).length > 0 ? { ...nextBase, ...previous } : null)
  }, [initialJson, isOpen, loadError, loading, oldStorageKey, projectType, storageKey])

  useEffect(() => {
    if (!isOpen || !base) return
    try {
      const changes = changedBriefFields(form, base)
      if (Object.keys(changes).length > 0) localStorage.setItem(storageKey, JSON.stringify(changes))
      else localStorage.removeItem(storageKey)
    } catch { /* El navegador puede bloquear el almacenamiento. */ }
  }, [base, form, isOpen, storageKey])

  const dismissOldDraft = () => {
    setOldDraft(null)
    try { localStorage.removeItem(oldStorageKey) } catch { /* Igual se cierra el aviso. */ }
  }

  useEffect(() => {
    if (!isOpen || !form.logo_storage_path || logoFile) return
    let cancelled = false
    createClient().storage.from("sistema-assets").createSignedUrl(form.logo_storage_path, 3600).then(({ data }) => {
      if (!cancelled && data?.signedUrl) setLogoPreview(data.signedUrl)
    })
    return () => { cancelled = true }
  }, [form.logo_storage_path, isOpen, logoFile])

  useEffect(() => () => {
    if (logoPreview.startsWith("blob:")) URL.revokeObjectURL(logoPreview)
  }, [logoPreview])

  const updateField = useCallback(<K extends keyof BriefingData>(key: K, value: BriefingData[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }, [])

  const toggleListValue = (key: "brand_personality" | "visual_style_keywords" | "output_formats" | "platforms", value: string) => {
    setForm((prev) => {
      const values = prev[key] || []
      return { ...prev, [key]: values.includes(value) ? values.filter((item) => item !== value) : [...values, value] }
    })
  }

  const promptContext = useMemo(() => buildPromptContext(form), [form])

  const handleLogo = (file?: File) => {
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
      setSaveError("El logotipo debe ser una imagen de hasta 8 MB.")
      return
    }
    setSaveError("")
    setLogoFile(file)
    setLogoPreview(URL.createObjectURL(file))
    updateField("logo_file_name", file.name)
  }

  const handleSubmit = async () => {
    if (!base || saving) return
    if (!form.project_type) { setSaveError("Elegí el tipo de proyecto para guardar el brief."); return }
    setSaving(true)
    setSaveError("")
    try {
      let data = form
      if (logoFile) {
        const safeName = logoFile.name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g, "-").toLowerCase()
        const path = `briefs/${projectId}/logo-${Date.now()}-${safeName}`
        const { error } = await createClient().storage.from("sistema-assets").upload(path, logoFile, { contentType: logoFile.type })
        if (error) throw error
        data = { ...form, logo_storage_path: path, logo_file_name: logoFile.name }
        setForm(data)
        setLogoFile(null)
      }
      const result = await onSave(data)
      if (result === false) throw new Error("No se pudo guardar el brief.")
      try { localStorage.removeItem(storageKey) } catch { /* Ya quedó guardado en la base. */ }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No se pudo guardar el brief.")
    } finally { setSaving(false) }
  }

  const topRef = useRef<HTMLDivElement>(null)
  const goTo = (step: StepId) => {
    setActiveStep(step)
    requestAnimationFrame(() => topRef.current?.parentElement?.scrollTo({ top: 0 }))
  }
  const goToField = (id: string) => {
    const target = document.getElementById(`brief-${id}`)
    target?.scrollIntoView({ block: "center" })
    const control = target?.matches("input, textarea") ? target : target?.querySelector<HTMLElement>("input, textarea, button")
    control?.focus({ preventScroll: true })
  }

  if (!isOpen) return null

  const progress = briefProgress(form)
  const stepIndex = STEPS.findIndex((step) => step.id === activeStep)
  const step = STEPS[stepIndex]
  const nextStep = STEPS[stepIndex + 1]
  const missing = progress[activeStep].filter((item) => !item.done)
  const all = Object.values(progress).flat()
  const isBank = (ref: BriefReference) => /^Banco de imágenes$/i.test(ref.note.trim())
  const isDesign = (ref: BriefReference) => /^Referencia de diseño(?:\s*:|$)/i.test(ref.note.trim())
  const links = form.reference_links || []
  const bankUrl = links.find(isBank)?.url || ""

  return (
    <Modal
      title="Brief"
      description={base ? `${all.filter((item) => item.done).length} de ${all.length} datos completos` : "Lo que el equipo y la IA tienen que saber de la marca"}
      size="xl"
      onClose={onClose}
      className="h-[100svh] sm:h-[90vh]"
      footer={
        <>
          <div className="mr-auto min-w-0 basis-full sm:basis-0 sm:grow">
            {saveError ? <p role="alert" className="text-[13px] text-sys-danger">{saveError}</p>
              : hasChanges ? <p className="text-[12px] text-sys-dim">Cambios sin guardar. Quedan en este navegador.</p> : null}
          </div>
          <Button variant="ghost" onClick={onClose}>Cerrar</Button>
          <Button variant="primary" loading={saving} disabled={!base} onClick={() => void handleSubmit()}>{saving ? "Guardando" : "Guardar brief"}</Button>
        </>
      }
    >
      {!base ? (loadError
        ? <p role="alert" className="py-10 text-center text-[13px] text-sys-danger">No se pudo cargar el brief: {loadError}</p>
        : <Loading label="Cargando el brief" />
      ) : (
        <div ref={topRef} className="sm:grid sm:grid-cols-[192px_minmax(0,1fr)] sm:gap-10">
          <nav aria-label="Secciones del brief" className="sticky -top-4 z-10 -mx-5 -mt-4 mb-5 flex gap-1 overflow-x-auto border-b border-sys-line bg-sys-panel px-4 py-2 [scrollbar-width:none] sm:top-0 sm:mx-0 sm:mb-0 sm:mt-0 sm:flex-col sm:self-start sm:overflow-visible sm:border-0 sm:p-0">
            {STEPS.map((item) => {
              const active = activeStep === item.id
              const left = progress[item.id].filter((entry) => !entry.done).length
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "step" : undefined}
                  onClick={() => goTo(item.id)}
                  className={cn(
                    "flex min-h-9 shrink-0 items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors [@media(pointer:coarse)]:min-h-10",
                    active ? "bg-sys-line font-medium text-sys-strong" : "text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong",
                  )}
                >
                  <span className="flex-1">{item.label}</span>
                  {progress[item.id].length > 0 && (left > 0
                    ? <span className="text-[12px] font-normal tabular-nums text-sys-dim" >{left === 1 ? "falta" : "faltan"} {left}</span>
                    : <Check className="h-3.5 w-3.5 text-sys-ok" aria-label="Completa" />)}
                </button>
              )
            })}
          </nav>

          <div className="min-w-0 max-w-[680px] pb-4">
            {oldDraft && (
              <div className={cn(SURFACE, "mb-5 flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px] text-sys-soft")}>
                <span>Este navegador tiene un borrador anterior distinto de lo guardado.</span>
                <span className="flex gap-1">
                  <Button onClick={() => { setForm(oldDraft); dismissOldDraft() }}>Recuperarlo</Button>
                  <Button variant="ghost" onClick={dismissOldDraft}>Descartarlo</Button>
                </span>
              </div>
            )}
            <h3 className="text-[15px] font-semibold text-sys-strong">{step.label}</h3>
            <p className="mt-0.5 text-[13px] text-sys-dim">{step.description}</p>
            {progress[activeStep].length > 0 && (
              <p className="mt-3 text-[13px] leading-6 text-sys-dim">
                {missing.length === 0 ? <span className="text-sys-ok">Sección completa.</span> : <>
                  Falta:{" "}
                  {missing.map((item, index) => (
                    <span key={item.id}>
                      <button type="button" onClick={() => goToField(item.id)} className="text-sys-soft underline decoration-sys-dim/50 underline-offset-4 hover:text-sys-strong">{item.label}</button>
                      {index < missing.length - 1 ? ", " : ""}
                    </span>
                  ))}
                </>}
              </p>
            )}

            <div className="mt-6 space-y-6">
              {activeStep === "context" && <>
                <Choices id="project_type" label="Tipo de proyecto (obligatorio)" options={PROJECT_TYPES} isOn={(value) => form.project_type === value} onToggle={(value) => updateField("project_type", value)} />
                <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2">
                  <FormInput id="brand_name" label="Nombre de la marca" value={form.brand_name} onChange={(v) => updateField("brand_name", v)} placeholder="Ej.: Quepia" />
                  <FormInput id="industry" label="Rubro" value={form.industry} onChange={(v) => updateField("industry", v)} placeholder="Ej.: gastronomía, turismo" />
                </div>
                <FormTextArea id="objectives" label="Objetivo de las piezas" value={form.objectives} onChange={(v) => updateField("objectives", v)} placeholder="Qué resultado tienen que conseguir y qué acción deberían provocar" />
                <FormTextArea id="target_audience" label="Público objetivo" value={form.target_audience} onChange={(v) => updateField("target_audience", v)} placeholder="Edad, ubicación, intereses, necesidades y cuánto conoce la marca" />
                <FormTextArea id="key_messages" label="Mensajes clave" value={form.key_messages} onChange={(v) => updateField("key_messages", v)} placeholder="Ideas, beneficios o frases que tienen que quedar claras" />
              </>}

              {activeStep === "brand" && <>
                <div id="brief-logo_file_name">
                  <p className="mb-1.5 text-[12px] text-sys-dim">Logotipo</p>
                  <label className="flex cursor-pointer items-center gap-4 rounded-lg bg-sys-column p-3 transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-sys-accent hover:bg-sys-hover">
                    <span className="flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-md bg-sys-line">
                      {logoPreview
                        ? <Image src={logoPreview} alt="Vista previa del logotipo" width={128} height={80} unoptimized className="h-full w-full object-contain p-2" />
                        : <Upload className="h-4 w-4 text-sys-dim" aria-hidden />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-sys-strong">{form.logo_file_name || "Subir logotipo"}</span>
                      <span className="mt-0.5 block text-[12px] text-sys-dim">{form.logo_file_name ? "Tocá para cambiarlo. " : ""}PNG, JPG, WEBP o SVG, hasta 8 MB</span>
                    </span>
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="sr-only" onChange={(e) => handleLogo(e.target.files?.[0])} />
                  </label>
                </div>
                <FormTextArea id="brand_description" label="Descripción de la marca" value={form.brand_description} onChange={(v) => updateField("brand_description", v)} placeholder="Qué hace, qué historia tiene y qué lugar ocupa en la vida de sus clientes" />
                <FormTextArea id="value_proposition" label="Propuesta de valor" value={form.value_proposition} onChange={(v) => updateField("value_proposition", v)} placeholder="Qué la hace diferente y por qué deberían elegirla" />
                <TagSelector id="brand_personality" label="Personalidad de marca" options={PERSONALITY_OPTIONS} values={form.brand_personality} onToggle={(v) => toggleListValue("brand_personality", v)} />
                <FormTextArea id="tone_of_voice" label="Tono de comunicación" value={form.tone_of_voice} onChange={(v) => updateField("tone_of_voice", v)} placeholder="Ej.: directa, optimista y experta, sin tecnicismos" />
                <FormTextArea id="typography" label="Tipografías y reglas de uso" value={form.typography} onChange={(v) => updateField("typography", v)} placeholder="Familias, pesos, jerarquías y alternativas permitidas" />
                <CheckField label="Conservar elementos de la identidad actual" value={!!form.keep_existing_brand} onChange={(value) => updateField("keep_existing_brand", value)} />
                {form.keep_existing_brand && <FormTextArea id="existing_elements" label="Elementos que hay que conservar" value={form.existing_elements} onChange={(v) => updateField("existing_elements", v)} placeholder="Símbolos, recursos gráficos, eslóganes, patrones" />}
              </>}

              {activeStep === "visual" && <>
                <ColorEditor colors={form.color_palette || []} onChange={(colors) => updateField("color_palette", colors)} />
                <TagSelector id="visual_style_keywords" label="Estilos visuales" options={STYLE_OPTIONS} values={form.visual_style_keywords} onToggle={(v) => toggleListValue("visual_style_keywords", v)} />
                <FormTextArea id="image_direction" label="Dirección de arte" value={form.image_direction} onChange={(v) => updateField("image_direction", v)} placeholder="Iluminación, materiales, texturas, nivel de realismo, ambiente, época y emoción" />
                <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2">
                  <FormTextArea id="photography_style" label="Fotografía o ilustración" value={form.photography_style} onChange={(v) => updateField("photography_style", v)} placeholder="Lente, encuadre, tratamiento, técnica" />
                  <FormTextArea id="composition_guidelines" label="Composición" value={form.composition_guidelines} onChange={(v) => updateField("composition_guidelines", v)} placeholder="Jerarquía, espacio libre, ubicación del producto o el texto" />
                  <FormTextArea id="must_include" label="Siempre incluir" value={form.must_include} onChange={(v) => updateField("must_include", v)} placeholder="Logo, producto, gesto, elementos de marca" />
                  <FormTextArea id="avoid_elements" label="Evitar" value={form.avoid_elements} onChange={(v) => updateField("avoid_elements", v)} placeholder="Colores, clichés, objetos o estilos que no deben aparecer" />
                </div>
                <ReferenceEditor
                  design
                  references={links.filter(isDesign).map((ref) => ({ ...ref, note: ref.note.replace(/^Referencia de diseño\s*:?\s*/i, "") }))}
                  onChange={(refs) => updateField("reference_links", [...links.filter((ref) => !isDesign(ref)), ...refs.map((ref) => ({ ...ref, note: `Referencia de diseño: ${ref.note}` }))])}
                />
              </>}

              {activeStep === "delivery" && <>
                <TagSelector id="output_formats" label="Formatos de salida" options={OUTPUT_OPTIONS} values={form.output_formats} onToggle={(v) => toggleListValue("output_formats", v)} />
                <TagSelector id="platforms" label="Plataformas" options={PLATFORM_OPTIONS} values={form.platforms} onToggle={(v) => toggleListValue("platforms", v)} />
                {(form.project_type === "campana_redes" || form.project_type === "contenido_marca") && <FormInput id="content_frequency" label="Frecuencia de contenido" value={form.content_frequency} onChange={(v) => updateField("content_frequency", v)} placeholder="Ej.: 3 veces por semana" />}
                {form.project_type === "campana_redes" && <>
                  <CheckField label="Incluye pauta publicitaria" value={!!form.includes_ads} onChange={(value) => updateField("includes_ads", value)} />
                  {form.includes_ads && <FormInput id="ad_budget" label="Presupuesto de pauta" value={form.ad_budget} onChange={(v) => updateField("ad_budget", v)} placeholder="Ej.: $50.000 ARS mensuales" />}
                </>}
                <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2">
                  <FormInput id="timeline" label="Plazo estimado" value={form.timeline} onChange={(v) => updateField("timeline", v)} placeholder="Ej.: 3 semanas" />
                  <FormInput id="budget" label="Presupuesto" value={form.budget} onChange={(v) => updateField("budget", v)} placeholder="Ej.: $200.000" />
                </div>
                <div className="space-y-3 border-t border-sys-line pt-5">
                  <Field label="Banco de imágenes en Google Drive" hint="Compartí la carpeta con la cuenta de servicio de Drive ya configurada y guardá el brief para actualizar el banco. Un nombre descriptivo en cada foto ayuda a elegirla.">
                    <input
                      type="url"
                      className={INPUT}
                      placeholder="https://drive.google.com/drive/folders/…"
                      value={bankUrl}
                      onChange={(e) => updateField("reference_links", [...links.filter((ref) => !isBank(ref)), ...(e.target.value ? [{ url: e.target.value, note: "Banco de imágenes" }] : [])])}
                    />
                  </Field>
                  {bankUrl && <a className="inline-block text-[13px] text-sys-accent hover:underline" href={bankUrl} target="_blank" rel="noreferrer">Abrir la carpeta</a>}
                  <StoryImageBank projectId={projectId} />
                </div>
                <div className="space-y-6 border-t border-sys-line pt-5">
                  <ReferenceEditor references={links.filter((ref) => !isBank(ref) && !isDesign(ref))} onChange={(refs) => updateField("reference_links", [...links.filter((ref) => isBank(ref) || isDesign(ref)), ...refs])} />
                  <FormTextArea id="references" label="Lectura general de las referencias" value={form.references} onChange={(v) => updateField("references", v)} placeholder="Qué tienen en común, qué tomar de ellas y qué no copiar" />
                </div>
              </>}

              {activeStep === "ai" && <>
                <FormTextArea id="ai_generation_notes" label="Instrucciones adicionales" value={form.ai_generation_notes} onChange={(v) => updateField("ai_generation_notes", v)} placeholder="Reglas técnicas, consistencia entre piezas, variantes deseadas" />
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-[12px] text-sys-dim">Texto que recibe la IA</p>
                    <Button variant="ghost" onClick={async () => { await navigator.clipboard.writeText(promptContext); setCopied(true); setTimeout(() => setCopied(false), 1800) }}>
                      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}{copied ? "Copiado" : "Copiar"}
                    </Button>
                  </div>
                  <pre className={cn(SURFACE, "whitespace-pre-wrap break-words px-4 py-3 font-sans text-[13px] leading-6 text-sys-soft")}>{promptContext}</pre>
                </div>
              </>}
            </div>

            {nextStep && (
              <div className="mt-8 border-t border-sys-line pt-4">
                <Button onClick={() => goTo(nextStep.id)}>Seguir con {nextStep.label}</Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

function FormInput({ id, label, value, onChange, placeholder }: { id: keyof BriefingData; label: string; value?: string; onChange: (value: string) => void; placeholder: string }) {
  return <Field label={label}><input id={`brief-${id}`} value={value || ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={INPUT} /></Field>
}

/** Crece con el texto: lo escrito se lee entero, sin desplazarse adentro del campo. */
function FormTextArea({ id, label, value, onChange, placeholder }: { id: keyof BriefingData; label: string; value?: string; onChange: (value: string) => void; placeholder: string }) {
  return <Field label={label}><textarea id={`brief-${id}`} rows={3} value={value || ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn(INPUT, "block resize-y py-2 leading-5 [field-sizing:content] min-h-[76px]")} /></Field>
}

function Choices({ id, label, options, isOn, onToggle }: { id: keyof BriefingData; label: string; options: readonly (readonly [string, string])[]; isOn: (value: string) => boolean; onToggle: (value: string) => void }) {
  return (
    <fieldset id={`brief-${id}`}>
      <legend className="mb-1.5 text-[12px] text-sys-dim">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([value, text]) => (
          <button
            key={value}
            type="button"
            aria-pressed={isOn(value)}
            onClick={() => onToggle(value)}
            className={cn(
              "h-8 rounded-md px-3 text-[13px] transition-colors [@media(pointer:coarse)]:h-10",
              isOn(value) ? "bg-sys-strong font-medium text-sys-column" : "bg-sys-column text-sys-soft hover:bg-sys-line hover:text-sys-strong",
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function TagSelector({ id, label, options, values = [], onToggle }: { id: keyof BriefingData; label: string; options: string[]; values?: string[]; onToggle: (value: string) => void }) {
  return <Choices id={id} label={label} options={options.map((option) => [option, option] as const)} isOn={(value) => values.includes(value)} onToggle={onToggle} />
}

function CheckField({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13px] text-sys-soft [@media(pointer:coarse)]:min-h-10">
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-sys-accent" />
      {label}
    </label>
  )
}

function ColorEditor({ colors, onChange }: { colors: BriefColor[]; onChange: (colors: BriefColor[]) => void }) {
  const update = (index: number, patch: Partial<BriefColor>) => onChange(colors.map((color, i) => i === index ? { ...color, ...patch } : color))
  return (
    <fieldset id="brief-color_palette">
      <legend className="mb-1.5 text-[12px] text-sys-dim">Paleta de colores</legend>
      <div className="space-y-2">
        {colors.map((color, index) => (
          <div key={index} className="grid grid-cols-[20px_minmax(0,1fr)_92px_32px] items-center gap-2 sm:grid-cols-[20px_minmax(0,1fr)_92px_minmax(0,1.5fr)_32px]">
            <span aria-hidden className="h-5 w-5 rounded border border-sys-line" style={{ backgroundColor: color.hex }} />
            <input aria-label={`Nombre del color ${index + 1}`} value={color.name} onChange={(e) => update(index, { name: e.target.value })} placeholder="Nombre" className={INPUT} />
            <input aria-label={`HEX del color ${index + 1}`} value={color.hex} onChange={(e) => update(index, { hex: e.target.value.toUpperCase() })} placeholder="#000000" className={cn(INPUT, "tabular-nums")} />
            <input aria-label={`Uso del color ${index + 1}`} value={color.usage} onChange={(e) => update(index, { usage: e.target.value })} placeholder="Uso: fondos, acentos, texto" className={cn(INPUT, "max-sm:order-last max-sm:col-span-2 max-sm:col-start-2")} />
            <IconButton label={`Quitar el color ${color.name || index + 1}`} onClick={() => onChange(colors.filter((_, i) => i !== index))}><X className="h-4 w-4" /></IconButton>
          </div>
        ))}
      </div>
      <Button variant="ghost" className="-ml-2 mt-1 px-2" onClick={() => onChange([...colors, { name: "", hex: "#000000", usage: "" }])}><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar color</Button>
    </fieldset>
  )
}

function ReferenceEditor({ references, onChange, design = false }: { references: BriefReference[]; design?: boolean; onChange: (references: BriefReference[]) => void }) {
  const update = (index: number, patch: Partial<BriefReference>) => onChange(references.map((ref, i) => i === index ? { ...ref, ...patch } : ref))
  return (
    <fieldset>
      <legend className="text-[12px] text-sys-dim">{design ? "Referencias de diseño (opcional)" : "Otras referencias visuales (opcional)"}</legend>
      <p className="mb-2 mt-0.5 text-[12px] leading-5 text-sys-dim">
        {design
          ? "Enlaces a imágenes o carpetas de Drive con diseños que te gusten, compartidos con la misma cuenta que el banco de fotos. La IA mira hasta cuatro para componer, no los usa como fondo. Guardá el brief antes de generar."
          : "Además del enlace, explicá qué aspecto sirve."}
      </p>
      <div className="space-y-2">
        {references.map((ref, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_32px] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px]">
            <input type="url" aria-label={`Enlace de la referencia ${index + 1}`} value={ref.url} onChange={(e) => update(index, { url: e.target.value })} placeholder="https://…" className={INPUT} />
            <input aria-label={`Qué tomar de la referencia ${index + 1}`} value={ref.note} onChange={(e) => update(index, { note: e.target.value })} placeholder={design ? "Qué tomar: titulares grandes, placas crema" : "Qué tomar: luz, textura, paleta"} className={cn(INPUT, "max-sm:order-last max-sm:col-span-2")} />
            <IconButton label={`Quitar la referencia ${index + 1}`} onClick={() => onChange(references.filter((_, i) => i !== index))}><X className="h-4 w-4" /></IconButton>
          </div>
        ))}
      </div>
      <Button variant="ghost" className="-ml-2 mt-1 px-2" onClick={() => onChange([...references, { url: "", note: "" }])}><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar referencia</Button>
    </fieldset>
  )
}

function buildPromptContext(form: BriefingData) {
  const colors = (form.color_palette || []).filter((c) => c.hex || c.name).map((c) => `${c.name || "Color"} ${c.hex}${c.usage ? ` (${c.usage})` : ""}`).join(", ")
  const refs = (form.reference_links || []).filter((r) => r.url).map((r) => `${r.url}${r.note ? ` — ${r.note}` : ""}`).join("\n")
  return [
    `MARCA: ${form.brand_name || "Sin definir"}`,
    `RUBRO: ${form.industry || "Sin definir"}`,
    `DESCRIPCIÓN: ${form.brand_description || "Sin definir"}`,
    `PROPUESTA DE VALOR: ${form.value_proposition || "Sin definir"}`,
    `OBJETIVO: ${form.objectives || "Sin definir"}`,
    `PÚBLICO: ${form.target_audience || "Sin definir"}`,
    `PERSONALIDAD: ${(form.brand_personality || []).join(", ") || "Sin definir"}`,
    `TONO: ${form.tone_of_voice || "Sin definir"}`,
    `MENSAJES CLAVE: ${form.key_messages || "Sin definir"}`,
    `ELEMENTOS DE IDENTIDAD A CONSERVAR: ${form.keep_existing_brand ? form.existing_elements || "Indicados, sin detalle" : "No aplica"}`,
    `PALETA: ${colors || "Sin definir"}`,
    `TIPOGRAFÍA: ${form.typography || "Sin definir"}`,
    `ESTILO VISUAL: ${(form.visual_style_keywords || []).join(", ") || "Sin definir"}`,
    `DIRECCIÓN DE ARTE: ${form.image_direction || "Sin definir"}`,
    `FOTOGRAFÍA / ILUSTRACIÓN: ${form.photography_style || "Sin definir"}`,
    `COMPOSICIÓN: ${form.composition_guidelines || "Sin definir"}`,
    `INCLUIR: ${form.must_include || "Sin definir"}`,
    `EVITAR: ${form.avoid_elements || "Sin definir"}`,
    `FORMATOS: ${(form.output_formats || []).join(", ") || "Sin definir"}`,
    `REFERENCIAS:\n${refs || "Sin definir"}`,
    `NOTAS PARA IA: ${form.ai_generation_notes || "Sin definir"}`,
  ].join("\n")
}
