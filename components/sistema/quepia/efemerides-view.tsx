"use client"

import { Fragment, useState, useMemo, useCallback, useEffect } from "react"
import { ChevronLeft, ListFilter, Plus, X } from "lucide-react"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { flattenWorkProjects } from "@/lib/sistema/project-tree"
import { formatDateKey, getLocalDateKey } from "@/lib/sistema/task-deadlines"
import { cn } from "@/lib/sistema/utils"
import { useEfemerides, useEfemeridesProyectos } from "@/lib/sistema/hooks"
import {
  createEfemerideSincronizada,
  deleteEfemerideSincronizada,
  subirAssetEfemeride,
  updateEfemerideSincronizada,
} from "@/lib/sistema/actions/efemerides"
import type {
  ProjectWithChildren,
  Efemeride,
  EfemerideCategoria,
  EfemerideProyectoEstado,
} from "@/types/sistema"
import {
  EFEMERIDE_CATEGORIA_LABELS,
  EFEMERIDE_CATEGORIA_COLORS,
  EFEMERIDE_ESTADO_LABELS,
} from "@/types/sistema"
import { createClient } from "@/lib/sistema/supabase/client"
import { Button, EmptyState, Field, INPUT, Loading, Modal, Section, Status, SURFACE, type Tone } from "@/components/sistema/ui"
import { BoardPopover, PanelItem } from "./board-popover"
import { LoadError } from "./load-error"

interface EfemeridesViewProps {
  projects: ProjectWithChildren[]
  userId?: string
  isAdmin?: boolean
}

function formatDaysLeft(days: number): string {
  if (days === 0) return "Hoy"
  if (days === 1) return "Mañana"
  if (days < 7) return `En ${days} días`
  if (days < 30) {
    const weeks = Math.floor(days / 7)
    return `En ${weeks} ${weeks === 1 ? "semana" : "semanas"}`
  }
  const months = Math.floor(days / 30)
  return `En ${months} ${months === 1 ? "mes" : "meses"}`
}

const ESTADO_TONES: Record<EfemerideProyectoEstado, Tone> = { pendiente: "default", en_progreso: "warn", lista: "ok", publicada: "dim" }
const ESTADOS: EfemerideProyectoEstado[] = ["pendiente", "en_progreso", "lista", "publicada"]

/** Solo toma color si falta poco y todavía hay clientes sin la pieza. */
function daysTone(days: number, done: boolean): Tone {
  if (done || days > 14) return "dim"
  return days <= 3 ? "danger" : "warn"
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("es-AR") + text.slice(1)
const monthLabel = (dateKey: string) => capitalize(formatDateKey(dateKey, { month: "long" })) + ` ${dateKey.slice(0, 4)}`

const CATEGORIAS: EfemerideCategoria[] = ["patria", "comercial", "conmemorativa", "otro", "general"]

export function EfemeridesView({ projects, userId, isAdmin }: EfemeridesViewProps) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const {
    loading,
    error: loadError,
    proximasEfemerides,
    fetchEfemerides,
  } = useEfemerides()

  const flatProjects = useMemo(() => flattenWorkProjects(projects), [projects])
  const projectIds = useMemo(() => flatProjects.map((p) => p.id), [flatProjects])
  const { asignaciones, fetchAsignaciones } = useEfemeridesProyectos(projectIds)

  const [selectedEfemeride, setSelectedEfemeride] = useState<string | null>(null)
  const [filterCategoria, setFilterCategoria] = useState<EfemerideCategoria | "all">("all")
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploadProjectId, setUploadProjectId] = useState<string>("")
  const [editingEfemeride, setEditingEfemeride] = useState<Efemeride | null>(null)

  // Create/edit form state
  const [formNombre, setFormNombre] = useState("")
  const [formDescripcion, setFormDescripcion] = useState("")
  const [formMes, setFormMes] = useState(1)
  const [formDia, setFormDia] = useState(1)
  const [formCategoria, setFormCategoria] = useState<EfemerideCategoria>("general")
  const [formDiasAnticipacion, setFormDiasAnticipacion] = useState(7)
  const [formSaving, setFormSaving] = useState(false)

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadPreview, setUploadPreview] = useState<string | null>(null)
  const [uploadNotas, setUploadNotas] = useState("")
  const [uploading, setUploading] = useState(false)

  // AI / JSON import state
  const [showAIModal, setShowAIModal] = useState(false)
  const [aiJson, setAiJson] = useState("")
  const [aiImporting, setAiImporting] = useState(false)
  const [aiCopied, setAiCopied] = useState(false)
  const [aiInputs, setAiInputs] = useState({
    pais: "Argentina",
    industria: "",
    anio: getLocalDateKey().slice(0, 4),
    extras: "",
  })

  const closeCreateModal = useCallback(() => setShowCreateModal(false), [])
  const closeUploadModal = useCallback(() => setShowUploadModal(false), [])
  const closeAIModal = useCallback(() => setShowAIModal(false), [])

  useEffect(() => {
    if (!uploadPreview) return
    return () => URL.revokeObjectURL(uploadPreview)
  }, [uploadPreview])

  const refreshEfemeridesData = useCallback(async () => {
    await Promise.all([fetchEfemerides(), fetchAsignaciones()])
  }, [fetchAsignaciones, fetchEfemerides])

  const filteredEfemerides = useMemo(() => {
    if (filterCategoria === "all") return proximasEfemerides
    return proximasEfemerides.filter((e) => e.categoria === filterCategoria)
  }, [proximasEfemerides, filterCategoria])

  const selectedEf = useMemo(() => {
    return proximasEfemerides.find((e) => e.id === selectedEfemeride) || null
  }, [proximasEfemerides, selectedEfemeride])

  // Cada efeméride se sigue por el año en que ocurre: en diciembre, la del
  // 1 de enero ya es la del año que viene.
  const asignacionByKey = useMemo(
    () => new Map(asignaciones.map((item) => [`${item.efemeride_id}:${item.project_id}:${item.anio}`, item])),
    [asignaciones]
  )

  const getProjectAsignacion = useCallback(
    (efemeride: { id: string; nextYear: number }, projectId: string) =>
      asignacionByKey.get(`${efemeride.id}:${projectId}:${efemeride.nextYear}`),
    [asignacionByKey]
  )

  const getProjectStatus = useCallback(
    (efemeride: { id: string; nextYear: number }, projectId: string): EfemerideProyectoEstado =>
      getProjectAsignacion(efemeride, projectId)?.estado || "pendiente",
    [getProjectAsignacion]
  )

  const resetForm = () => {
    setFormNombre("")
    setFormDescripcion("")
    setFormMes(1)
    setFormDia(1)
    setFormCategoria("general")
    setFormDiasAnticipacion(7)
    setEditingEfemeride(null)
  }

  const openCreateModal = () => {
    resetForm()
    setShowCreateModal(true)
  }

  const openEditModal = (ef: Efemeride) => {
    setFormNombre(ef.nombre)
    setFormDescripcion(ef.descripcion || "")
    setFormMes(ef.fecha_mes)
    setFormDia(ef.fecha_dia)
    setFormCategoria(ef.categoria)
    setFormDiasAnticipacion(ef.dias_anticipacion)
    setEditingEfemeride(ef)
    setShowCreateModal(true)
  }

  const handleSaveEfemeride = async () => {
    if (!formNombre.trim()) return
    // 2024 es bisiesto, así que acepta el 29 de febrero.
    if (!Number.isInteger(formDia) || formDia < 1 || formDia > new Date(2024, formMes, 0).getDate()) {
      toast({ title: "Esa fecha no existe", description: "Revisá el día y el mes.", variant: "error" })
      return
    }
    setFormSaving(true)
    try {
      let result: { success: boolean; error?: string }

      if (editingEfemeride) {
        result = await updateEfemerideSincronizada(editingEfemeride.id, {
          nombre: formNombre.trim(),
          descripcion: formDescripcion.trim() || null,
          fecha_mes: formMes,
          fecha_dia: formDia,
          categoria: formCategoria,
          dias_anticipacion: formDiasAnticipacion,
        })
      } else {
        result = await createEfemerideSincronizada({
          nombre: formNombre.trim(),
          descripcion: formDescripcion.trim() || null,
          fecha_mes: formMes,
          fecha_dia: formDia,
          categoria: formCategoria,
          dias_anticipacion: formDiasAnticipacion,
          global: true,
          created_by: userId,
        })
      }

      if (!result.success) {
        throw new Error(result.error || "No se pudo guardar la efeméride.")
      }

      await refreshEfemeridesData()
      setShowCreateModal(false)
      resetForm()
    } catch (err) {
      console.error("Error saving efemeride:", err)
      toast({
        title: "No se pudo guardar la efeméride",
        description: err instanceof Error ? err.message : undefined,
        variant: "error",
      })
    }
    setFormSaving(false)
  }

  const handleDeleteEfemeride = async (id: string) => {
    const nombre = proximasEfemerides.find((item) => item.id === id)?.nombre || "esta efeméride"
    const accepted = await confirm({
      title: `¿Eliminar «${nombre}»?`,
      description: "Se borra de todos los clientes junto con su seguimiento. No se puede deshacer.",
      confirmText: "Eliminar",
      tone: "danger",
    })
    if (!accepted) return
    const result = await deleteEfemerideSincronizada(id)
    if (!result.success) {
      toast({ title: "No se pudo eliminar la efeméride", description: result.error, variant: "error" })
      return
    }
    await refreshEfemeridesData()
    if (selectedEfemeride === id) setSelectedEfemeride(null)
  }

  const openUploadModal = (efemerideId: string, projectId?: string) => {
    setSelectedEfemeride(efemerideId)
    setUploadProjectId(projectId || "")
    setUploadFile(null)
    setUploadPreview(null)
    setUploadNotas("")
    setShowUploadModal(true)
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadFile(file)
    if (file.type.startsWith("image/")) {
      const url = URL.createObjectURL(file)
      setUploadPreview(url)
    } else {
      setUploadPreview(null)
    }
  }

  const handleUploadAsset = async () => {
    if (!uploadFile || !selectedEf || !uploadProjectId) return
    setUploading(true)
    try {
      const supabase = createClient()
      const ext = uploadFile.name.split(".").pop() || "file"
      const path = `efemerides/${uploadProjectId}/${selectedEf.id}/${Date.now()}.${ext}`

      const { error: storageError } = await supabase.storage
        .from("sistema-assets")
        .upload(path, uploadFile, { upsert: true })

      if (storageError) throw storageError

      const { data: urlData } = supabase.storage
        .from("sistema-assets")
        .getPublicUrl(path)

      const result = await subirAssetEfemeride({
        efemeride_id: selectedEf.id,
        project_id: uploadProjectId,
        anio: selectedEf.nextYear,
        asset_url: urlData.publicUrl,
        asset_storage_path: path,
        notas: uploadNotas.trim() || undefined,
      })

      if (!result.success) {
        throw new Error(result.error || "Error subiendo asset")
      }

      setShowUploadModal(false)
      toast(result.warning
        ? { title: "Archivo guardado sin tarea", description: result.warning, variant: "warning" }
        : { title: "Archivo subido y tarea creada", variant: "success" })
      await refreshEfemeridesData()
    } catch (err) {
      console.error("Error uploading:", err)
      toast({
        title: "No se pudo completar la subida",
        description: err instanceof Error ? err.message : undefined,
        variant: "error",
      })
      await refreshEfemeridesData()
    }
    setUploading(false)
  }

  const buildAIPrompt = () => {
    return `Actuá como un community manager senior de una agencia creativa. Necesito que generes un JSON con efemérides y fechas importantes para planificar contenido en redes sociales.

Contexto:
- País: ${aiInputs.pais || "Argentina"}
- Industria / rubro del cliente: ${aiInputs.industria || "[general, todas las industrias]"}
- Año: ${aiInputs.anio || new Date().getFullYear()}
- Notas adicionales: ${aiInputs.extras || "[ninguna]"}

Requisitos:
- Incluir fechas patrias, comerciales (Día de la Madre, San Valentín, etc.), conmemorativas y de la industria indicada.
- Cada efeméride debe tener: nombre, descripción breve, día, mes, categoría y días de anticipación sugeridos para preparar el contenido.
- Las categorías válidas son: "patria", "comercial", "conmemorativa", "otro".
- Los días de anticipación deben ser realistas (7-21 días según importancia).
- No incluir efemérides que ya existan comúnmente (Año Nuevo, Navidad, etc.) a menos que sean relevantes para la industria.
- Generar entre 15 y 40 efemérides.

Devuelve SOLO JSON válido, sin texto extra. Usar este formato exacto:
{
  "efemerides": [
    {
      "nombre": "Día del Trabajador",
      "descripcion": "Día Internacional del Trabajador",
      "fecha_dia": 1,
      "fecha_mes": 5,
      "categoria": "patria",
      "dias_anticipacion": 7
    }
  ]
}`
  }

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAIPrompt())
    } catch {
      toast({ title: "No se pudo copiar", description: "Seleccioná el texto y copialo a mano.", variant: "error" })
      return
    }
    setAiCopied(true)
    setTimeout(() => setAiCopied(false), 2000)
  }

  const applyAIJson = async () => {
    if (!aiJson.trim()) return
    setAiImporting(true)
    try {
      // Try to extract JSON from markdown code blocks if present
      let jsonStr = aiJson.trim()
      const codeBlockMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/)
      if (codeBlockMatch) {
        jsonStr = codeBlockMatch[1].trim()
      }

      const parsed = JSON.parse(jsonStr)
      const items = parsed.efemerides || parsed
      if (!Array.isArray(items)) {
        toast({ title: "El JSON no tiene el formato esperado", description: "Tiene que incluir una lista «efemerides».", variant: "error" })
        setAiImporting(false)
        return
      }

      const validCategorias = ["patria", "comercial", "conmemorativa", "otro", "general"]
      let created = 0
      let skipped = 0

      for (const item of items) {
        if (!item.nombre || !item.fecha_dia || !item.fecha_mes) {
          skipped++
          continue
        }

        const categoria = validCategorias.includes(item.categoria) ? item.categoria : "otro"

        try {
          const result = await createEfemerideSincronizada({
            nombre: item.nombre,
            descripcion: item.descripcion || null,
            fecha_dia: Number(item.fecha_dia),
            fecha_mes: Number(item.fecha_mes),
            categoria,
            dias_anticipacion: Number(item.dias_anticipacion) || 7,
            global: true,
            created_by: userId,
          })
          if (!result.success) {
            skipped++
            continue
          }

          created++
        } catch {
          skipped++
        }
      }

      toast({
        title: created === 1 ? "Se creó 1 efeméride" : `Se crearon ${created} efemérides`,
        description: skipped > 0 ? `${skipped} no se pudieron importar.` : undefined,
        variant: created === 0 ? "error" : skipped > 0 ? "warning" : "success",
      })
      if (created > 0) {
        setShowAIModal(false)
        setAiJson("")
      }
      await refreshEfemeridesData()
    } catch {
      toast({ title: "No se pudo leer el JSON", description: "Revisá que esté completo.", variant: "error" })
    }
    setAiImporting(false)
  }

  const countStatuses = (efemeride: { id: string; nextYear: number }) => {
    const counts: Record<EfemerideProyectoEstado, number> = { pendiente: 0, en_progreso: 0, lista: 0, publicada: 0 }
    for (const project of flatProjects) counts[getProjectStatus(efemeride, project.id)] += 1
    const ready = counts.lista + counts.publicada
    return { counts, ready, done: flatProjects.length > 0 && ready === flatProjects.length }
  }

  if (loading) return <Loading label="Cargando efemérides" />

  const selectedStatus = selectedEf && countStatuses(selectedEf)
  const uploadProject = flatProjects.find((project) => project.id === uploadProjectId)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn("flex shrink-0 flex-wrap items-center gap-1 px-3 py-2 sm:px-5 md:border-b md:border-sys-line", selectedEf && "max-md:hidden")}>
        <h1 className="mr-1 text-[15px] font-semibold text-sys-strong">Efemérides</h1>
        <BoardPopover
          label="Filtrar por categoría"
          triggerClassName={filterCategoria !== "all" ? "text-sys-accent hover:text-sys-accent" : undefined}
          trigger={<><ListFilter className="h-3.5 w-3.5" />{filterCategoria === "all" ? "Filtrar" : EFEMERIDE_CATEGORIA_LABELS[filterCategoria]}</>}
        >
          {(close) => (
            <>
              <PanelItem checked={filterCategoria === "all"} count={proximasEfemerides.length} onClick={() => { setFilterCategoria("all"); close() }}>Todas</PanelItem>
              {CATEGORIAS.map((cat) => (
                <PanelItem
                  key={cat}
                  checked={filterCategoria === cat}
                  count={proximasEfemerides.filter((ef) => ef.categoria === cat).length}
                  onClick={() => { setFilterCategoria(cat); close() }}
                >
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: EFEMERIDE_CATEGORIA_COLORS[cat] }} />
                  {EFEMERIDE_CATEGORIA_LABELS[cat]}
                </PanelItem>
              ))}
            </>
          )}
        </BoardPopover>
        {isAdmin && (
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" onClick={() => setShowAIModal(true)} className="px-2.5">Importar</Button>
            <Button variant="primary" aria-label="Nueva efeméride" onClick={openCreateModal}>
              <Plus className="h-3.5 w-3.5" />
              <span className="max-sm:hidden">Nueva efeméride</span>
            </Button>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Próximas, por mes */}
        <div className={cn("w-full shrink-0 overflow-y-auto px-2 pb-4 sm:px-3 md:block md:w-[340px] md:border-r md:border-sys-line lg:w-[380px]", selectedEf && "hidden")}>
          {loadError && filteredEfemerides.length === 0 ? (
            <div className="pt-3"><LoadError message="No se pudieron cargar las efemérides." onRetry={() => void refreshEfemeridesData()} /></div>
          ) : filteredEfemerides.length === 0 ? (
            <EmptyState
              title={filterCategoria === "all" ? "Todavía no hay efemérides" : "Ninguna en esta categoría"}
              description={filterCategoria === "all" && isAdmin ? "Creá la primera o importá una lista." : undefined}
              action={filterCategoria !== "all" ? <Button onClick={() => setFilterCategoria("all")}>Ver todas</Button> : undefined}
            />
          ) : filteredEfemerides.map((ef, index) => {
            const { ready, done } = countStatuses(ef)
            const month = ef.nextDateKey.slice(0, 7)
            const startsMonth = month !== filteredEfemerides[index - 1]?.nextDateKey.slice(0, 7)
            return (
              <Fragment key={ef.id}>
                {startsMonth && <h2 className="px-2 pb-1 pt-4 text-[12px] font-medium text-sys-dim">{monthLabel(ef.nextDateKey)}</h2>}
                <button
                  type="button"
                  onClick={() => setSelectedEfemeride(ef.id)}
                  aria-current={selectedEfemeride === ef.id || undefined}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-[13px] transition-colors focus-visible:!outline-offset-[-2px]",
                    selectedEfemeride === ef.id ? "bg-sys-card" : "hover:bg-sys-column",
                  )}
                >
                  <span className="w-6 shrink-0 text-right text-[15px] font-medium tabular-nums text-sys-soft">{ef.fecha_dia}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-sys-strong" title={ef.nombre}>{ef.nombre}</span>
                    <span className="flex items-center gap-1.5 text-[12px] text-sys-dim">
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: EFEMERIDE_CATEGORIA_COLORS[ef.categoria] }} />
                      {EFEMERIDE_CATEGORIA_LABELS[ef.categoria]}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end">
                    <Status tone={daysTone(ef.daysUntil, done)}>{formatDaysLeft(ef.daysUntil)}</Status>
                    {flatProjects.length > 0 && <span className="text-[12px] tabular-nums text-sys-dim">{ready} de {flatProjects.length} listas</span>}
                  </span>
                </button>
              </Fragment>
            )
          })}
        </div>

        {/* Estado por cliente */}
        <div className={cn("min-w-0 flex-1 overflow-y-auto md:block", !selectedEf && "hidden")}>
          {!selectedEf || !selectedStatus ? (
            <EmptyState className="pt-24" title="Elegí una efeméride" description="Vas a ver qué clientes ya tienen la pieza y cuáles faltan." />
          ) : (
            <div className="mx-auto max-w-3xl px-4 py-4 sm:px-6 sm:py-6">
              <Button variant="ghost" onClick={() => setSelectedEfemeride(null)} className="-ml-2 mb-2 px-2 md:hidden">
                <ChevronLeft className="h-4 w-4" />
                Todas las efemérides
              </Button>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl font-semibold text-sys-strong">{selectedEf.nombre}</h2>
                  <p className="mt-1 text-[13px] text-sys-soft">
                    {capitalize(formatDateKey(selectedEf.nextDateKey, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))}
                    {" · "}
                    <Status tone={daysTone(selectedEf.daysUntil, selectedStatus.done)} className="text-[13px]">{formatDaysLeft(selectedEf.daysUntil)}</Status>
                  </p>
                  <p className="mt-0.5 text-[13px] text-sys-dim">
                    {EFEMERIDE_CATEGORIA_LABELS[selectedEf.categoria]}. Avisa {selectedEf.dias_anticipacion === 1 ? "1 día" : `${selectedEf.dias_anticipacion} días`} antes.
                  </p>
                  {selectedEf.descripcion && <p className="mt-3 max-w-[65ch] text-[13px] leading-relaxed text-sys-soft">{selectedEf.descripcion}</p>}
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <Button onClick={() => openEditModal(selectedEf)} aria-label="Editar efeméride">Editar</Button>
                    <Button variant="ghost" className="text-sys-danger hover:text-sys-danger" onClick={() => handleDeleteEfemeride(selectedEf.id)} aria-label="Eliminar efeméride">Eliminar</Button>
                  </div>
                )}
              </div>

              <Section
                first
                title="Clientes"
                count={flatProjects.length}
                actions={flatProjects.length > 0 && (
                  <p className="text-[12px] tabular-nums text-sys-dim">
                    {ESTADOS.filter((estado) => selectedStatus.counts[estado] > 0).map((estado) => `${EFEMERIDE_ESTADO_LABELS[estado]} ${selectedStatus.counts[estado]}`).join(" · ")}
                  </p>
                )}
              >
                {flatProjects.length === 0 ? <EmptyState title="No hay proyectos activos" /> : (
                  <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
                    {flatProjects.map((project) => {
                      const estado = getProjectStatus(selectedEf, project.id)
                      const asig = getProjectAsignacion(selectedEf, project.id)
                      return (
                        <li key={project.id} className="flex min-h-12 items-center gap-3 px-3 py-1.5 text-[13px]">
                          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sys-strong" title={project.nombre}>{project.nombre}</span>
                            {asig?.asset_url && asig.notas && <span className="block truncate text-[12px] text-sys-dim" title={asig.notas}>{asig.notas}</span>}
                            <Status tone={ESTADO_TONES[estado]} className="font-normal sm:hidden">{EFEMERIDE_ESTADO_LABELS[estado]}</Status>
                          </span>
                          <Status tone={ESTADO_TONES[estado]} className="font-normal max-sm:hidden">{EFEMERIDE_ESTADO_LABELS[estado]}</Status>
                          {asig?.asset_url ? (
                            <a
                              href={asig.asset_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex w-[120px] shrink-0 items-center justify-end gap-2 text-sys-soft hover:text-sys-strong"
                            >
                              Ver archivo
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={asig.thumbnail_url || asig.asset_url} alt="" className="h-9 w-9 rounded-md bg-sys-line object-cover" />
                            </a>
                          ) : (
                            <span className="flex w-[120px] shrink-0 justify-end">
                              <Button onClick={() => openUploadModal(selectedEf.id, project.id)} aria-label={`Subir archivo de ${project.nombre}`}>Subir archivo</Button>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </Section>
            </div>
          )}
        </div>
      </div>

      {/* Create/Edit Modal */}
      <Modal
        open={showCreateModal}
        size="sm"
        title={editingEfemeride ? "Editar efeméride" : "Nueva efeméride"}
        onClose={closeCreateModal}
        footer={
          <>
            <Button variant="ghost" onClick={closeCreateModal}>Cancelar</Button>
            <Button variant="primary" onClick={handleSaveEfemeride} loading={formSaving} disabled={!formNombre.trim()}>
              {editingEfemeride ? "Guardar" : "Crear"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Nombre">
            <input type="text" data-autofocus value={formNombre} onChange={(e) => setFormNombre(e.target.value)} placeholder="Ej.: Día de la Madre" className={INPUT} />
          </Field>
          <div className="grid grid-cols-[96px_1fr] gap-3">
            <Field label="Día">
              <input type="number" min={1} max={31} value={formDia} onChange={(e) => setFormDia(Number(e.target.value))} className={cn(INPUT, "tabular-nums")} />
            </Field>
            <Field label="Mes">
              <select value={formMes} onChange={(e) => setFormMes(Number(e.target.value))} className={INPUT}>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{capitalize(new Date(2024, i, 1).toLocaleDateString("es-AR", { month: "long" }))}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Categoría">
            <select value={formCategoria} onChange={(e) => setFormCategoria(e.target.value as EfemerideCategoria)} className={INPUT}>
              {CATEGORIAS.map((cat) => <option key={cat} value={cat}>{EFEMERIDE_CATEGORIA_LABELS[cat]}</option>)}
            </select>
          </Field>
          <Field label="Avisar con cuántos días de anticipación">
            <input
              type="number"
              min={1}
              max={60}
              value={formDiasAnticipacion}
              onChange={(e) => setFormDiasAnticipacion(Number(e.target.value))}
              className={cn(INPUT, "w-24 tabular-nums")}
            />
          </Field>
          <Field label="Descripción">
            <textarea value={formDescripcion} onChange={(e) => setFormDescripcion(e.target.value)} placeholder="Opcional" rows={2} className={cn(INPUT, "resize-none")} />
          </Field>
        </div>
      </Modal>

      {/* AI / JSON Import Modal */}
      <Modal
        open={showAIModal}
        size="lg"
        title="Importar efemérides con IA"
        description="Copiá el pedido, pegalo en tu asistente de IA y traé la respuesta."
        onClose={closeAIModal}
        footer={
          <>
            <Button variant="ghost" onClick={closeAIModal}>Cancelar</Button>
            <Button variant="primary" onClick={applyAIJson} loading={aiImporting} disabled={!aiJson.trim()}>
              {aiImporting ? "Importando…" : "Importar efemérides"}
            </Button>
          </>
        }
      >
        <Section first title="1. Copiá el pedido" actions={<Button onClick={handleCopyPrompt}>{aiCopied ? "Copiado" : "Copiar pedido"}</Button>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="País"><input value={aiInputs.pais} onChange={(e) => setAiInputs((prev) => ({ ...prev, pais: e.target.value }))} className={INPUT} /></Field>
            <Field label="Año"><input value={aiInputs.anio} onChange={(e) => setAiInputs((prev) => ({ ...prev, anio: e.target.value }))} className={INPUT} /></Field>
            <Field label="Rubro"><input value={aiInputs.industria} onChange={(e) => setAiInputs((prev) => ({ ...prev, industria: e.target.value }))} placeholder="Todos" className={INPUT} /></Field>
            <Field label="Notas"><input value={aiInputs.extras} onChange={(e) => setAiInputs((prev) => ({ ...prev, extras: e.target.value }))} placeholder="Opcional" className={INPUT} /></Field>
          </div>
          <textarea readOnly aria-label="Pedido para la IA" value={buildAIPrompt()} rows={6} className={cn(INPUT, "mt-3 resize-none leading-relaxed text-sys-soft")} />
        </Section>
        <Section title="2. Pegá la respuesta" className="pb-0">
          <textarea
            aria-label="Respuesta de la IA en JSON"
            value={aiJson}
            onChange={(e) => setAiJson(e.target.value)}
            rows={6}
            className={cn(INPUT, "resize-none font-mono text-[12px]")}
            placeholder='{"efemerides": [{"nombre": "...", "fecha_dia": 1, "fecha_mes": 1, "categoria": "comercial", "dias_anticipacion": 7}]}'
          />
        </Section>
      </Modal>

      {/* Upload Asset Modal */}
      {selectedEf && (
        <Modal
          open={showUploadModal}
          size="sm"
          title="Subir archivo"
          description={[`${selectedEf.nombre} ${selectedEf.nextYear}`, uploadProject?.nombre].filter(Boolean).join(" · ")}
          onClose={closeUploadModal}
          footer={
            <>
              <Button variant="ghost" onClick={closeUploadModal}>Cancelar</Button>
              <Button variant="primary" onClick={handleUploadAsset} loading={uploading} disabled={!uploadFile || !uploadProjectId}>Subir y crear tarea</Button>
            </>
          }
        >
          <div className="space-y-4">
            {!uploadProjectId && (
              <Field label="Cliente">
                <select value={uploadProjectId} onChange={(e) => setUploadProjectId(e.target.value)} className={INPUT}>
                  <option value="">Elegir cliente…</option>
                  {flatProjects.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              </Field>
            )}
            {uploadPreview ? (
              <div className="relative overflow-hidden rounded-lg bg-sys-column">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={uploadPreview} alt={uploadFile?.name || "Vista previa"} className="h-56 w-full object-contain" />
                <button
                  type="button"
                  aria-label="Quitar archivo"
                  title="Quitar archivo"
                  onClick={() => {
                    setUploadFile(null)
                    setUploadPreview(null)
                  }}
                  className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-md bg-black/70 text-[#fff] [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-sys-line px-4 text-center text-[13px] transition-colors focus-within:border-sys-accent hover:bg-sys-column">
                <span className="max-w-full truncate font-medium text-sys-strong">{uploadFile ? uploadFile.name : "Elegir archivo"}</span>
                <span className="text-[12px] text-sys-dim">{uploadFile ? "Tocá para cambiarlo" : "Imagen o video"}</span>
                <input type="file" accept="image/*,video/*" onChange={handleFileSelect} className="sr-only" />
              </label>
            )}
            <Field label="Notas">
              <textarea value={uploadNotas} onChange={(e) => setUploadNotas(e.target.value)} placeholder="Opcional" rows={2} className={cn(INPUT, "resize-none")} />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}
