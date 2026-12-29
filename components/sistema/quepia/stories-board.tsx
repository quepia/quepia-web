"use client"

import Image from "next/image"
import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"
import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Plus, RefreshCw } from "lucide-react"
import type { ClientBrief, ColumnWithTasks, Task } from "@/types/sistema"
import { EMPTY_STORY, readStorySettings, storyReservation, STORY_JOB_LABELS, type StoryJob, type StorySettings } from "@/lib/ai/stories"
import { StoryEditor, StoryFields, storyRequest } from "./story-editor"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Status, type Tone } from "@/components/sistema/ui"
import { useConfirm } from "@/components/ui/confirm-provider"
import { BoardPopover } from "./board-popover"
import { Fold } from "./fold"
import { ZernioPublishingPanel } from "./zernio-publishing-panel"
import { cn } from "@/lib/sistema/utils"

type BoardJob = StoryJob & { recoverable: boolean; approved: boolean }
type StoriesData = { monthly: { limit: number; spent: number; reserved: number; remaining: number }; tasks: Task[]; jobs: BoardJob[]; brief: ClientBrief | null; configured: boolean; model: string; userId: string; canPublish: boolean }
type Draft = { title: string; settings: StorySettings }
const JOB_TONES: Record<StoryJob["status"], Tone> = { queued:"dim", running:"dim", succeeded:"warn", failed:"danger", needs_attention:"danger", cancelled:"dim" }
const usd = (value: number) => `USD ${value.toFixed(2).replace(".",",")}`
const storyDate = (value: string) => value ? new Date(`${value}T12:00:00Z`).toLocaleDateString("es-AR",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"}) : "Sin fecha"
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Cordoba", year:"numeric",month:"2-digit",day:"2-digit" }).format(new Date())

export function StoriesBoard({ projectId, columns, onTaskClick, onChanged }: {
  projectId: string; columns: ColumnWithTasks[]; onTaskClick?: (task: Task) => void; onChanged: () => void
}) {
  const { confirm } = useConfirm()
  const [data,setData] = useState<StoriesData | null>(null)
  const [error,setError] = useState("")
  const [busy,setBusy] = useState("")
  const [selected,setSelected] = useState<string[]>([])
  const [editor,setEditor] = useState<Task | null>(null)
  const [publishing,setPublishing] = useState<{ task: Task; job: BoardJob } | null>(null)
  const [creating,setCreating] = useState(false)
  const [drafts,setDrafts] = useState<Draft[]>([])
  const [request,setRequest] = useState("")
  const [count,setCount] = useState(5)
  const [date,setDate] = useState(today)
  const [columnId,setColumnId] = useState(columns[0]?.id || "")
  const [rulesOpen,setRulesOpen] = useState(false)
  const [rules,setRules] = useState("")
  const [filter,setFilter] = useState("all")
  const mounted = useRef(true)
  const publishingTouched = useRef(false)
  const loadingRef = useRef(false)
  const generationKey = useRef<string | null>(null)
  const load = useCallback(async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    try {
      const response = await fetch(`/api/ai/stories?projectId=${projectId}`, { cache:"no-store" })
      const next = await response.json()
      if (!response.ok) throw new Error(next.error || "No se pudieron cargar las historias")
      if (!mounted.current) return
      setData(next)
      setSelected(current=>current.filter(id=>next.tasks.some((task: Task)=>task.id===id && !task.completed)))
      setError("")
    } catch(err) { if(mounted.current) setError(err instanceof Error?err.message:"No se pudo cargar") }
    finally { loadingRef.current = false }
  },[projectId])
  useEffect(()=>{ mounted.current=true; void load(); return ()=>{mounted.current=false} },[load])
  const pending = data?.jobs.some(job=>["queued","running"].includes(job.status)) || false
  useVisiblePolling(load, 15_000, pending)
  // The persisted queue can resume after reload. Atomic claims cap concurrency.
  const queueAvailable = data?.jobs.some(job=>job.status==="queued") && (data?.jobs.filter(job=>job.status==="running").length || 0)<2
  useEffect(()=>{
    if(!queueAvailable) return
    void storyRequest({action:"process",projectId}).catch(()=>{})
  },[queueAvailable,projectId,data?.jobs])

  async function action(name: string, operation: () => Promise<unknown>, refresh = true) {
    if(busy) return
    setBusy(name); setError("")
    try { await operation(); if(refresh) { await load(); onChanged() } }
    catch(err){ setError(err instanceof Error?err.message:"No se pudo completar") }
    finally{ setBusy("") }
  }
  const latest = (taskId: string) => data?.jobs.find(job=>job.task_id===taskId)
  const completedTaskIds = new Set(columns.flatMap(column=>column.tasks.filter(task=>task.completed).map(task=>task.id)))
  const activeTasks = data?.tasks.filter(task=>!task.completed && !completedTaskIds.has(task.id)) || []
  const selectedTasks = activeTasks.filter(task=>selected.includes(task.id))
  const reservation = selectedTasks.reduce((sum,task)=>sum+storyReservation(readStorySettings(task.type_metadata, task)),0)
  const selectedReady = selectedTasks.length>0 && selectedTasks.every(task=>{
    const settings=readStorySettings(task.type_metadata, task)
    return !["queued","running"].includes(latest(task.id)?.status || "") && Boolean(data?.configured && data?.brief) && (settings.backgroundSource !== "bank" || settings.autoReferences || settings.referenceAssetIds.length + settings.referenceDriveFileIds.length > 0)
  })
  const visibleTasks = activeTasks.filter(task=>filter==="all" || (filter==="today"?readStorySettings(task.type_metadata, task).date===today():latest(task.id)?.status===filter)) || []

  function updateDraft(index: number, update: Partial<Draft>) { setDrafts(current=>current.map((draft,i)=>i===index?{...draft,...update}:draft)) }
  async function plan() {
    const result=await storyRequest<{ drafts:Draft[] }>({action:"plan",projectId,request,count,date})
    setDrafts(result.drafts)
  }
  async function createDrafts(){
    await storyRequest({action:"create",projectId,columnId,drafts})
    setCreating(false); setDrafts([]); setRequest("")
  }
  async function generate(){
    const batchKey=generationKey.current || crypto.randomUUID(); generationKey.current=batchKey
    await storyRequest({action:"generate",projectId,taskIds:selectedTasks.map(task=>task.id),batchKey})
    generationKey.current=null; setSelected([])
  }

  // La ventana se cierra también con Escape o tocando afuera: antes de perder algo escrito, preguntamos.
  async function closeKeeping(dirty: boolean, description: string, close: () => void) {
    if (busy) return
    if (dirty && !await confirm({ title:"¿Cerrar sin guardar?", description, confirmText:"Cerrar", cancelText:"Seguir acá", tone:"danger" })) return
    close()
  }
  const closeCreating = () => void closeKeeping(Boolean(drafts.length || request.trim()),"Se pierde lo que preparaste en este lote.",()=>setCreating(false))
  const closeRules = () => void closeKeeping(rules!==(data?.brief?.ai_generation_notes || ""),"Se pierden los cambios en las reglas.",()=>setRulesOpen(false))
  const closePublishing = () => void closeKeeping(publishingTouched.current,"Se pierde lo que cambiaste y todavía no programaste.",()=>setPublishing(null))

  const clearSelection = () => { setSelected([]); generationKey.current=null }
  const cantAfford = reservation>(data?.monthly.remaining ?? 0)

  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-2 sm:px-5">
      <select aria-label="Filtrar historias" className={cn(INPUT,"mr-1 w-auto")} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Todas las historias</option><option value="today">Hoy</option><option value="queued">En cola</option><option value="running">Generando</option><option value="succeeded">Para revisar</option><option value="failed">Fallidas</option><option value="needs_attention">Requieren revisión</option></select>
      <Button variant="ghost" className="px-2.5" disabled={Boolean(busy)||!visibleTasks.length} onClick={()=>{setSelected(visibleTasks.slice(0,20).map(task=>task.id));generationKey.current=null}}>Seleccionar{visibleTasks.length>20?" 20":" todas"}</Button>
      {pending&&<span role="status" className="flex items-center gap-2 px-2 text-[12px] text-sys-dim"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden/>Generando historias</span>}
      <div className="flex flex-1 flex-wrap items-center justify-end gap-1">
        {data&&<BoardPopover label="Saldo mensual de IA" align="right" trigger={<>Saldo <span className={cn("tabular-nums",data.monthly.remaining<=0?"text-sys-warn":"text-sys-dim")}>{usd(data.monthly.remaining)}</span></>}>
          {()=><div className="p-2 text-[12px] leading-5 text-sys-dim">
            <dl className="space-y-1 tabular-nums">{([["Límite del mes",data.monthly.limit],["Consumido",data.monthly.spent],["Reservado",data.monthly.reserved],["Disponible",data.monthly.remaining]] as const).map(([label,value])=><div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd className="text-sys-strong">{usd(value)}</dd></div>)}</dl>
            <p className="mt-2 border-t border-sys-line pt-2">Se comparte entre todos los clientes. No es el saldo de la cuenta de OpenAI.</p>
          </div>}
        </BoardPopover>}
        <Button variant="ghost" className="px-2.5" onClick={()=>{setRules(data?.brief?.ai_generation_notes || "");setRulesOpen(true)}}>Reglas del cliente</Button>
        <IconButton label="Actualizar historias" onClick={()=>void load()} disabled={Boolean(busy)}><RefreshCw className="h-3.5 w-3.5"/></IconButton>
        <Button className="ml-1" variant={selectedTasks.length?"secondary":"primary"} disabled={!data||!columns.length} onClick={()=>{setCreating(true);setColumnId(columns[0]?.id || "");setDrafts([])}}><Plus className="h-3.5 w-3.5"/>Crear historias</Button>
      </div>
    </div>

    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 pt-1 sm:px-5">
      {error&&<p role="alert" className="mb-3 text-[13px] text-sys-danger">{error}</p>}
      {data&&!data.configured&&<p className="mb-3 text-[13px] text-sys-warn">Falta configurar OpenAI para generar. Mientras tanto, podés preparar las historias.</p>}
      {data&&!data.brief&&<p className="mb-3 text-[13px] text-sys-warn">Este cliente no tiene brief. Hace falta para generar con su identidad.</p>}
      {!data&&!error&&<Loading label="Cargando historias" className="py-20"/>}
      {data&&(visibleTasks.length===0?(
        <EmptyState className="py-20" title={filter==="all"?"Todavía no hay historias":"No hay historias en esta vista"} description={filter==="all"?"Creá una a mano o prepará un lote con IA a partir de una descripción.":"Probá con otro filtro."} action={filter==="all"?undefined:<Button onClick={()=>setFilter("all")}>Ver todas</Button>}/>
      ):<ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">{visibleTasks.map(task=>{
        const settings=readStorySettings(task.type_metadata, task),job=latest(task.id)
        const blocked=job&&["queued","running"].includes(job.status)
        const checked=selected.includes(task.id)
        const versions=data.jobs.filter(j=>j.task_id===task.id).length
        return <li key={task.id} className="flex min-w-0 flex-col">
          <div className={cn("relative aspect-[9/16] overflow-hidden rounded-lg bg-sys-column",checked&&"ring-2 ring-sys-accent")}>
            {job?.previewUrl
              ?<a href={job.previewUrl} target="_blank" rel="noreferrer" aria-label={`Ver la imagen de ${task.titulo}`} className="absolute inset-0"><Image unoptimized fill sizes="(max-width:768px) 45vw, 240px" className="object-contain" src={job.previewUrl} alt={task.titulo}/></a>
              :<div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-[13px] leading-5 text-sys-dim">
                {blocked?<><Loader2 className="h-4 w-4 animate-spin" aria-hidden/>{STORY_JOB_LABELS[job.status]}</>:<span className="line-clamp-6">{settings.headline||settings.request||"Sin imagen todavía"}</span>}
              </div>}
            <label className="absolute left-0 top-0 flex h-11 w-11 cursor-pointer items-center justify-center"><span className="flex h-7 w-7 items-center justify-center rounded-md bg-black/60"><input type="checkbox" className="h-4 w-4 accent-sys-accent" aria-label={`Seleccionar ${task.titulo}`} disabled={Boolean(busy)||Boolean(blocked)} checked={checked} onChange={e=>{generationKey.current=null;setSelected(current=>e.target.checked?[...current,task.id]:current.filter(id=>id!==task.id))}}/></span></label>
          </div>
          <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-[1.35] text-sys-strong" title={task.titulo}>{task.titulo}</p>
          <p className="mt-1 flex flex-wrap gap-x-2 text-[12px] tabular-nums text-sys-dim">
            <span>{storyDate(settings.date)}</span>
            <Status tone={job?.approved?"ok":job?JOB_TONES[job.status]:"dim"}>{job?.approved?"Aprobada":job?STORY_JOB_LABELS[job.status]:"Borrador"}</Status>
          </p>
          {job&&<p className="mt-0.5 text-[12px] tabular-nums text-sys-dim">{job.settings.renderMode==="ai-overlay"?"Foto original":job.settings.renderMode!=="full-ai"?(job.settings.mode==="faithful"?"Foto original, sistema anterior":"IA, sistema anterior"):"Todo con IA"}{job.cost_usd!=null?`, USD ${Number(job.cost_usd).toFixed(3).replace(".",",")}`:""}</p>}
          {job?.error_message&&<p className="mt-1 text-[12px] text-sys-danger">{job.error_message}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {job?.status==="succeeded"&&!job.approved&&<Button className={SMALL} disabled={Boolean(busy)} onClick={()=>void action("approve",()=>storyRequest({action:"approve",projectId,jobId:job.id}))}>Aprobar</Button>}
            {job?.approved&&data.canPublish&&<Button className={SMALL} onClick={()=>{publishingTouched.current=false;setPublishing({task,job})}}>Publicar</Button>}
            {job?.status==="queued"&&<Button className={SMALL} disabled={Boolean(busy)} onClick={()=>void action("cancel",()=>storyRequest({action:"cancel",projectId,jobId:job.id}))}>Cancelar</Button>}
            {job?.recoverable&&["failed","needs_attention"].includes(job.status)&&<Button className={SMALL} title="Recupera la imagen ya generada, sin pagar otra" disabled={Boolean(busy)} onClick={()=>void action("recover",()=>storyRequest({action:"recover",projectId,jobId:job.id}))}>Recuperar</Button>}
            <Button variant={job?"ghost":"secondary"} className={SMALL} disabled={Boolean(busy)} onClick={()=>setEditor(task)}>Editar</Button>
            {versions>1&&<Button variant="ghost" className={SMALL} onClick={()=>onTaskClick?.(task)}>{versions} versiones</Button>}
          </div>
        </li>
      })}</ul>)}
    </div>

    {data&&selectedTasks.length>0&&<div className="shrink-0 border-t border-sys-line bg-sys-panel px-3 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64 text-[12px] text-sys-dim">
          <p className="text-[13px] font-medium text-sys-strong">{selectedTasks.length===1?"1 historia seleccionada":`${selectedTasks.length} historias seleccionadas`}</p>
          {cantAfford?<p role="status" className="text-sys-warn">El saldo no alcanza: este lote reserva {usd(reservation)}. Elegí menos o esperá a que se libere.</p>
            :!selectedReady?<p className="text-sys-warn">No se puede generar todavía: revisá que haya brief, una foto elegida y que ninguna esté en proceso.</p>
            :selected.length>20?<p className="text-sys-warn">Se pueden generar hasta 20 por vez.</p>
            :<p>Reserva {usd(reservation)}. Es una estimación: el costo real depende de OpenAI y cada intento se cobra.</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={clearSelection}>Limpiar</Button>
          <Button variant="primary" disabled={Boolean(busy)||!selectedReady||cantAfford||selected.length>20} loading={busy==="generate"} onClick={()=>void action("generate",generate)}>{selectedTasks.length===1?"Generar historia":`Generar ${selectedTasks.length} historias`}</Button>
        </div>
      </div>
    </div>}

    {editor&&data&&<StoryEditor key={editor.id} task={editor} projectId={projectId} userId={data.userId} brief={data.brief} canGenerate={data.configured && !["queued","running"].includes(latest(editor.id)?.status || "")} onClose={()=>setEditor(null)} onSaved={()=>{void load();onChanged()}} onTaskClick={onTaskClick}/>}

    {creating&&<Modal title="Crear historias" size="lg" onClose={closeCreating} footer={<>
      {error&&<p role="alert" className="basis-full text-[12px] text-sys-danger">{error}</p>}
      {drafts.length===0&&!data?.brief&&<p className="basis-full text-[12px] text-sys-warn">Sin brief no se puede preparar con IA. Podés crear una a mano.</p>}
      <Button disabled={Boolean(busy)} onClick={()=>setDrafts([{title:request.slice(0,100)||"Nueva historia",settings:{...EMPTY_STORY,request,date,referenceAssetIds:[]}}])}>Crear una a mano</Button>
      <Button variant={drafts.length?"secondary":"primary"} disabled={Boolean(busy)||!request.trim()||!data?.brief||count<1||count>20||!date} loading={busy==="plan"} onClick={()=>void action("plan",plan,false)}>{busy==="plan"?"Preparando propuestas…":drafts.length?"Preparar de nuevo":"Preparar con IA"}</Button>
      {drafts.length>0&&<Button variant="primary" disabled={Boolean(busy)||!columnId||drafts.some(d=>!d.title.trim())} loading={busy==="create"} onClick={()=>void action("create",createDrafts)}>{drafts.length===1?"Guardar historia":`Guardar ${drafts.length} historias`}</Button>}
    </>}>
      <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-4 disabled:opacity-60">
        <Field label="Qué querés comunicar"><textarea className={cn(INPUT,"resize-y leading-5")} rows={3} value={request} onChange={e=>setRequest(e.target.value)} maxLength={4000} placeholder="Cinco historias para esta semana, con foco en las reservas y la experiencia del camping"/></Field>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Cantidad"><input type="number" min={1} max={20} className={INPUT} value={count} onChange={e=>setCount(Number(e.target.value))}/></Field>
          <Field label="Desde"><input type="date" className={INPUT} value={date} onChange={e=>setDate(e.target.value)}/></Field>
          <Field label="Columna" className="max-sm:col-span-2"><select className={INPUT} value={columnId} onChange={e=>setColumnId(e.target.value)}>{columns.map(column=><option key={column.id} value={column.id}>{column.nombre}</option>)}</select></Field>
        </div>
        {drafts.length>0&&<div>
          {drafts.map((draft,i)=><Fold key={i} title={`${i+1}. ${draft.title}`} summary={storyDate(draft.settings.date)} defaultOpen={drafts.length===1}>
            <Field label="Nombre"><input className={INPUT} value={draft.title} onChange={e=>updateDraft(i,{title:e.target.value})}/></Field>
            <StoryFields settings={draft.settings} onChange={settings=>updateDraft(i,{settings})}/>
            <Field label="Prompt"><textarea className={cn(INPUT,"resize-y leading-5")} rows={5} value={draft.settings.prompt} onChange={e=>updateDraft(i,{settings:{...draft.settings,prompt:e.target.value}})}/></Field>
          </Fold>)}
          <p className="border-t border-sys-line pt-3 text-[12px] text-sys-dim">Guardar no genera imágenes. Después elegís las fotos de cada una y tocás Generar.</p>
        </div>}
      </fieldset>
    </Modal>}

    {rulesOpen&&<Modal title="Reglas visuales del cliente" description="Se guardan en el brief y valen para las próximas generaciones, junto con la paleta y el logo." onClose={closeRules} footer={<>
      {error&&<p role="alert" className="mr-auto text-[12px] text-sys-danger">{error}</p>}
      {data&&!data.brief&&<p className="mr-auto text-[12px] text-sys-warn">Primero hay que crear el brief.</p>}
      <Button variant="primary" disabled={Boolean(busy)||!data?.brief} loading={busy==="profile"} onClick={()=>void action("profile",async()=>{await storyRequest({action:"profile",projectId,rules});setRulesOpen(false)})}>Guardar reglas</Button>
    </>}>
      <textarea aria-label="Reglas visuales" rows={10} className={cn(INPUT,"resize-y leading-5")} maxLength={8000} value={rules} onChange={e=>setRules(e.target.value)} placeholder="Estética, restricciones y qué debe conservar siempre esta marca"/>
    </Modal>}

    {publishing&&<Modal title="Publicar historia" description={publishing.task.titulo} size="lg" onClose={closePublishing}>
      <div onChange={()=>{publishingTouched.current=true}}>
        <ZernioPublishingPanel key={publishing.job.id} taskId={publishing.task.id} projectId={projectId} socialCopy={publishing.task.social_copy||""} initialAssetId={publishing.job.asset_id || undefined} initialPublicationType={publishing.job.settings.format==="story"?"story":"feed"} onPublished={()=>{publishingTouched.current=false;void load();onChanged()}}/>
      </div>
    </Modal>}
  </div>
}

const SMALL = "h-7 px-2.5 text-[12px]"
