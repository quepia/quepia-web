"use client"

import { useRef, useState } from "react"
import type { ClientBrief, Task } from "@/types/sistema"
import { STORY_FORMATS, readStorySettings, type StorySettings } from "@/lib/ai/stories"
import { uploadAssetFile, compressStoryReference } from "@/lib/sistema/asset-upload"
import { cn } from "@/lib/sistema/utils"
import { Button, Field, INPUT, Modal, Section } from "@/components/sistema/ui"
import { Fold } from "./fold"
import { StoryImageBank } from "./story-image-bank"

const AREA = cn(INPUT, "resize-y leading-5")
const CHECK = "h-4 w-4 shrink-0 accent-sys-accent"
const DESIGN_COLORS = [["primaryColor","Principal"],["accentColor","Acento"],["panelColor","Placas"],["textColor","Texto"],["backgroundColor","Fondo"]] as const
const QUALITY_LABELS = { low: "Económica (recomendada)", medium: "Estándar", high: "Alta, cuesta más" }

export async function storyRequest<T = Record<string, unknown>>(input: object): Promise<T> {
  const response = await fetch("/api/ai/stories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || "No se pudo completar el pedido")
  return data as T
}

export function StoryFields({ settings, onChange }: { settings: StorySettings; onChange: (settings: StorySettings) => void }) {
  const set = <K extends keyof StorySettings>(key: K, value: StorySettings[K]) => onChange({ ...settings, [key]: value, ...(["request","rules","headline","cta","kicker","supportingText","backgroundSource","format","includeLogo"].includes(key) ? {prompt:""} : {}), ...(["design","primaryColor","accentColor","panelColor"].includes(key) ? {autoDesign:false} : {}) })
  const bank = settings.backgroundSource === "bank"
  const folded = [
    settings.autoDesign ? "Estilo según el brief" : "Estilo elegido a mano",
    settings.headlinePosition === "bottom" ? "texto abajo" : "texto arriba",
    settings.includeLogo ? "con logo" : "sin logo",
    settings.rules.trim() && "con reglas propias",
  ].filter(Boolean).join(", ")

  return <div className="space-y-4">
    <Field label="Qué querés comunicar">
      <textarea rows={4} className={AREA} value={settings.request} onChange={e => set("request", e.target.value)} maxLength={4000} placeholder="La idea y qué debería verse" />
    </Field>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Titular exacto"><textarea rows={2} className={AREA} value={settings.headline} onChange={e => set("headline", e.target.value)} maxLength={120} placeholder="Tal como tiene que aparecer en la imagen" /></Field>
      <Field label="Llamado a la acción"><input className={INPUT} value={settings.cta} onChange={e => set("cta", e.target.value)} maxLength={70} placeholder="Consultanos por reservas" /></Field>
      <Field label="Fecha"><input type="date" className={INPUT} value={settings.date} onChange={e => set("date", e.target.value)} /></Field>
      <Field label="Formato"><select className={INPUT} value={settings.format} onChange={e => set("format", e.target.value as StorySettings["format"])}>{Object.entries(STORY_FORMATS).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select></Field>
      <Field label="Foto" hint={bank ? "La foto queda intacta. La IA diseña textos, logo y gráficos encima." : "La IA genera la pieza entera, también la foto."}>
        <select className={INPUT} value={settings.backgroundSource} onChange={e => onChange({...settings,backgroundSource:e.target.value as StorySettings["backgroundSource"],mode:"creative",renderMode:e.target.value==="bank"?"ai-overlay":"full-ai",prompt:""})}><option value="bank">Usar una foto original</option><option value="ai">Generar todo con IA</option></select>
      </Field>
      <Field label="Calidad" hint="Cada generación tiene costo."><select className={INPUT} value={settings.quality} onChange={e => set("quality", e.target.value as StorySettings["quality"])}>{Object.entries(QUALITY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
    </div>

    <Fold title="Diseño y textos secundarios" summary={folded}>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-sys-soft">
        <label className="flex min-h-8 items-center gap-2"><input type="checkbox" className={CHECK} checked={settings.autoDesign} onChange={e=>set("autoDesign",e.target.checked)}/>Que la IA siga el estilo del brief y las referencias</label>
        <label className="flex min-h-8 items-center gap-2"><input type="checkbox" className={CHECK} checked={settings.includeLogo} onChange={e => set("includeLogo", e.target.checked)} />Incluir el logo</label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Etiqueta superior"><input className={INPUT} maxLength={60} value={settings.kicker} onChange={e=>set("kicker",e.target.value)}/></Field>
        <Field label="Información secundaria"><textarea rows={2} className={AREA} maxLength={180} value={settings.supportingText} onChange={e=>set("supportingText",e.target.value)}/></Field>
        <Field label="Dirección sugerida"><select className={INPUT} value={settings.design} onChange={e=>set("design",e.target.value as StorySettings["design"])}><option value="editorial">Editorial</option><option value="outdoor">Turismo</option></select></Field>
        <Field label="Ubicación del texto"><select className={INPUT} value={settings.headlinePosition} onChange={e => set("headlinePosition",e.target.value as "top" | "bottom")}><option value="bottom">Abajo</option><option value="top">Arriba</option></select></Field>
        {bank && <Field label="Encuadre de la foto"><select className={INPUT} value={settings.photoFit} onChange={e=>set("photoFit",e.target.value as StorySettings["photoFit"])}><option value="cover">Cubrir y recortar bordes</option><option value="contain">Mostrar la foto completa</option></select></Field>}
      </div>
      <div className="flex flex-wrap gap-4">{DESIGN_COLORS.map(([key, label]) => (
        <label key={key} className="text-[12px] text-sys-dim">{label}<input type="color" className="mt-1.5 block h-8 w-14 cursor-pointer rounded-md border border-sys-line bg-sys-column p-0.5 [@media(pointer:coarse)]:h-10" value={settings[key]} onChange={e=>set(key,e.target.value)}/></label>
      ))}</div>
      <Field label="Reglas de esta historia"><textarea rows={2} className={AREA} value={settings.rules} onChange={e => set("rules",e.target.value)} maxLength={3000} placeholder="Qué conservar, qué evitar y cómo usar las referencias" /></Field>
    </Fold>
  </div>
}

export function StoryEditor({ task, projectId, userId, brief, canGenerate = true, onClose, onSaved, onTaskClick }: {
  task: Task; projectId: string; userId: string; brief: ClientBrief | null; canGenerate?: boolean; onClose: () => void; onSaved: () => void; onTaskClick?: (task: Task) => void
}) {
  const [title,setTitle] = useState(task.titulo)
  const [settings,setSettings] = useState(() => readStorySettings(task.type_metadata, task))
  const [referenceRevision,setReferenceRevision] = useState(0)
  const [busy,setBusy] = useState("")
  const [error,setError] = useState("")
  const fileInput = useRef<HTMLInputElement>(null)
  const generationKey = useRef<string | null>(null)
  async function save(apply = false) {
    if (busy) return
    setBusy(apply ? "apply" : "save"); setError("")
    try {
      await storyRequest({ action: "save", projectId, taskId: task.id, title, settings })
      onSaved()
      if (apply) {
        const batchKey = generationKey.current || crypto.randomUUID()
        generationKey.current = batchKey
        await storyRequest({ action: "generate", projectId, taskIds: [task.id], batchKey })
        generationKey.current = null
        onSaved()
      }
      onClose()
    }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudo guardar") }
    finally { setBusy("") }
  }
  async function prompt() {
    setBusy("prompt"); setError("")
    try {
      const result = await storyRequest<{ result: StorySettings }>({ action: "prompt", projectId, taskId: task.id, settings })
      setSettings(current => ({ ...current, ...result.result, headline: current.headline || result.result.headline, cta: current.cta || result.result.cta }))
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo preparar") }
    finally { setBusy("") }
  }
  async function upload(files: FileList | null) {
    if (!files?.length) return
    setBusy("upload"); setError("")
    try {
      for (const original of Array.from(files).slice(0, Math.max(0,(settings.backgroundSource === "bank" ? 1 : 4)-settings.referenceAssetIds.length-settings.referenceDriveFileIds.length))) {
        const file = await compressStoryReference(original)
        const result = await uploadAssetFile({ file, taskId: task.id, projectId, userId, notes: "Referencia de historia", assetName: file.name, isReference: true })
        setReferenceRevision(current=>current+1)
        setSettings(current => ({ ...current, prompt: "", referenceAssetIds: [...current.referenceAssetIds,result.assetId] }))
      }
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo subir") }
    finally { setBusy(""); if(fileInput.current) fileInput.current.value = "" }
  }
  const referenceCount = settings.referenceAssetIds.length + settings.referenceDriveFileIds.length
  const referenceLimit = settings.backgroundSource === "bank" ? 1 : 4
  const working = busy === "upload" ? "Subiendo referencias…" : busy === "prompt" ? "Preparando el prompt…" : ""

  return <Modal
    title="Editar historia"
    description={task.titulo}
    size="lg"
    onClose={() => { if (!busy) onClose() }}
    footer={<>
      <Button variant="ghost" className="-ml-3 mr-auto" disabled={Boolean(busy)} onClick={()=>{onClose();onTaskClick?.(task)}}>Abrir la tarea</Button>
      <Button disabled={Boolean(busy)||!title.trim()} loading={busy==="save"} onClick={()=>void save()}>Guardar</Button>
      <Button variant="primary" disabled={Boolean(busy)||!title.trim()||!brief||!canGenerate} loading={busy==="apply"} onClick={()=>void save(true)}>{busy==="apply"?"Generando…":"Guardar y generar"}</Button>
      <p aria-live="polite" className="basis-full text-right text-[12px] text-sys-dim">
        {error ? <span role="alert" className="text-sys-danger">{error}</span>
          : working || (!brief ? <span className="text-sys-warn">Falta el brief del cliente para generar con IA.</span>
            : canGenerate ? "Generar consume saldo. La versión nueva aparece al terminar." : "Por ahora no se puede generar: la historia está en proceso o falta configurar la IA.")}
      </p>
    </>}
  >
    <fieldset disabled={Boolean(busy)} className="min-w-0 disabled:opacity-60">
      <div className="space-y-4 pb-2">
        <Field label="Nombre"><input className={INPUT} value={title} onChange={e=>setTitle(e.target.value)} maxLength={200}/></Field>
        <StoryFields settings={settings} onChange={setSettings}/>
      </div>
      <Section
        className="py-4"
        title={settings.backgroundSource === "bank" ? "Foto de fondo" : "Referencias"}
        count={`${referenceCount}/${referenceLimit}`}
        actions={<Button disabled={referenceCount>=referenceLimit} onClick={()=>fileInput.current?.click()}>Subir {referenceLimit === 1 ? "foto" : "fotos"}</Button>}
      >
        <StoryImageBank key={referenceRevision} projectId={projectId} maxSelected={referenceLimit} selected={[...settings.referenceAssetIds.map(id=>`asset:${id}`),...settings.referenceDriveFileIds.map(id=>`drive:${id}`)]} onToggle={(item,checked)=>setSettings(current=>{
          const key=item.source==="drive"?"referenceDriveFileIds":"referenceAssetIds"
          return {...current,prompt:"",[key]:checked?[...current[key],item.id]:current[key].filter(id=>id!==item.id)}
        })}/>
        <label className="mt-3 flex min-h-8 items-center gap-2 text-[13px] text-sys-soft"><input type="checkbox" className={CHECK} checked={settings.autoReferences} onChange={e=>setSettings(current=>({...current,autoReferences:e.target.checked}))}/>Si no elijo ninguna, que la IA busque en el banco</label>
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden" onChange={e=>void upload(e.target.files)}/>
        <p className="mt-1 text-[12px] text-sys-dim">Las fotos de más de 12 MB se comprimen solas. Las referencias de diseño se cargan en el brief.</p>
      </Section>
      {settings.mode === "creative" && <Fold title="Prompt de imagen" summary={settings.prompt.trim() ? "Escrito" : "Opcional, se prepara solo al generar"}>
        <textarea id="story-prompt" aria-label="Prompt de imagen" rows={7} className={AREA} value={settings.prompt} onChange={e=>setSettings(current=>({...current,prompt:e.target.value}))} maxLength={16000}/>
        <Button disabled={!brief||!settings.request.trim()} loading={busy==="prompt"} onClick={()=>void prompt()}>Preparar con IA</Button>
      </Fold>}
    </fieldset>
  </Modal>
}
