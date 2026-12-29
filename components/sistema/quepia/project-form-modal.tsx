"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { useToast } from "@/components/ui/toast-provider"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { collectProjectIds } from "@/lib/sistema/project-tree"
import { cn } from "@/lib/sistema/utils"
import type { ProjectIcon, ProjectTemplate, ProjectWithChildren } from "@/types/sistema"
import { LogoPicker } from "./logo-picker"

const COLORS = [
  { value: "#dc4a3e", label: "Rojo" },
  { value: "#f97316", label: "Naranja" },
  { value: "#eab308", label: "Amarillo" },
  { value: "#22c55e", label: "Verde" },
  { value: "#14b8a6", label: "Turquesa" },
  { value: "#3b82f6", label: "Azul" },
  { value: "#8b5cf6", label: "Violeta" },
  { value: "#ec4899", label: "Rosa" },
]

export interface ProjectFormValues {
  nombre: string
  color: string
  icon: ProjectIcon
  parent_id: string | null
  logo_url: string | null
  templateId: string | null
}

interface ProjectFormModalProps {
  /** El proyecto a editar, o null para crear uno. */
  project: ProjectWithChildren | null
  projects: ProjectWithChildren[]
  templates: ProjectTemplate[]
  /** Devuelve si se guardó; si no, el formulario queda abierto con lo escrito. */
  onSave: (values: ProjectFormValues) => Promise<boolean>
  onClose: () => void
}

export function ProjectFormModal({ project, projects, templates, onSave, onClose }: ProjectFormModalProps) {
  const { toast } = useToast()
  const [name, setName] = useState(project?.nombre || "")
  const [logo, setLogo] = useState<string | null>(project?.logo_url || null)
  const [color, setColor] = useState(project?.color || COLORS[0].value)
  // «hash» es un cliente sin ícono elegido y «folder» una carpeta: un solo dato para todo.
  const [icon, setIcon] = useState<ProjectIcon>(project?.icon || "hash")
  const [parentId, setParentId] = useState<string | null>(project?.parent_id || null)
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const close = () => {
    if (!saving) onClose()
  }
  const dialogRef = useDialog<HTMLFormElement>(true, close)

  // Un proyecto no puede colgar de sí mismo ni de algo que ya cuelga de él.
  const excluded = new Set(project ? collectProjectIds(project) : [])
  const parentOptions = (function walk(list: ProjectWithChildren[], depth: number): { id: string; label: string }[] {
    return list.flatMap((item) => excluded.has(item.id) ? [] : [
      { id: item.id, label: `${"— ".repeat(depth)}${item.nombre}` },
      ...walk(item.children || [], depth + 1),
    ])
  })(projects, 0)

  const isFolder = icon === "folder"
  const colors = COLORS.some((item) => item.value === color) ? COLORS : [{ value: color, label: "Color actual" }, ...COLORS]

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    const saved = await onSave({ nombre: name.trim(), color, icon, parent_id: parentId, logo_url: logo, templateId: isFolder ? null : templateId })
    setSaving(false)
    if (saved) {
      toast({ title: project ? "Cambios guardados" : isFolder ? "Carpeta creada" : "Cliente creado", description: name.trim(), variant: "success" })
      onClose()
      return
    }
    toast({
      title: project ? "No se pudieron guardar los cambios" : "No se pudo crear",
      description: "Puede ser la conexión o que no tengas permiso. Lo que escribiste sigue acá.",
      variant: "error",
    })
  }

  const labelClass = "mb-2 block text-sm text-white/70"
  const choiceClass = (active: boolean) => cn(
    "min-h-10 rounded-lg border px-3 py-1.5 text-sm transition-colors",
    active ? "border-quepia-cyan/60 text-white" : "border-white/10 text-white/60 hover:border-white/20"
  )

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/60" onClick={close} />
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-form-title"
        onSubmit={submit}
        className="relative flex max-h-[100svh] w-full flex-col border-white/10 bg-[#141414] sm:max-h-[90svh] sm:max-w-md sm:rounded-xl sm:border"
      >
        <h2 id="project-form-title" className="px-4 pb-2 pt-5 text-lg font-semibold text-white sm:px-6">
          {project ? `Editar ${project.nombre}` : isFolder ? "Nueva carpeta" : "Nuevo cliente"}
        </h2>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-3 sm:px-6">
          <div>
            <label htmlFor="project-name" className={labelClass}>Nombre</label>
            <input
              id="project-name"
              data-autofocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="h-11 w-full rounded-lg border border-white/10 bg-white/[0.03] px-3 text-white outline-none transition-colors focus:border-quepia-cyan/60"
            />
          </div>

          <fieldset>
            <legend className={labelClass}>Tipo</legend>
            <div className="flex gap-2">
              <button type="button" aria-pressed={!isFolder} onClick={() => isFolder && setIcon("hash")} className={cn(choiceClass(!isFolder), "flex-1")}>Cliente</button>
              <button type="button" aria-pressed={isFolder} onClick={() => setIcon("folder")} className={cn(choiceClass(isFolder), "flex-1")}>Carpeta</button>
            </div>
            {isFolder && !project && <p className="mt-1.5 text-xs text-white/40">Sirve para agrupar clientes. Se crea sin columnas de tareas.</p>}
          </fieldset>

          <div>
            <span className={labelClass}>Logo o ícono</span>
            <LogoPicker currentLogo={logo} currentIcon={icon} onLogoChange={setLogo} onIconChange={(value) => setIcon(value as ProjectIcon)} />
          </div>

          {!project && !isFolder && templates.length > 0 && (
            <fieldset>
              <legend className={labelClass}>Plantilla</legend>
              <div className="flex flex-wrap gap-2">
                <button type="button" aria-pressed={!templateId} onClick={() => setTemplateId(null)} className={choiceClass(!templateId)}>En blanco</button>
                {templates.map((template) => (
                  <button key={template.id} type="button" aria-pressed={templateId === template.id} onClick={() => setTemplateId(template.id)} className={choiceClass(templateId === template.id)}>
                    {template.nombre}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <fieldset>
            <legend className={labelClass}>Color</legend>
            <div className="flex flex-wrap gap-2">
              {colors.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-label={item.label}
                  aria-pressed={color === item.value}
                  onClick={() => setColor(item.value)}
                  className={cn("h-9 w-9 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-quepia-cyan", color === item.value && "ring-2 ring-white")}
                  style={{ backgroundColor: item.value }}
                />
              ))}
            </div>
          </fieldset>

          {parentOptions.length > 0 && (
            <div>
              <label htmlFor="project-parent" className={labelClass}>Dentro de</label>
              <select
                id="project-parent"
                value={parentId || ""}
                onChange={(event) => setParentId(event.target.value || null)}
                className="h-11 w-full rounded-lg border border-white/10 bg-[#141414] px-3 text-white outline-none focus:border-quepia-cyan/60"
              >
                <option value="">Ninguno</option>
                {parentOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-white/[0.08] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <button type="button" onClick={close} disabled={saving} className="min-h-11 rounded-lg px-4 text-sm text-white/70 hover:bg-white/[0.06] disabled:opacity-50">Cancelar</button>
          <button type="submit" disabled={!name.trim() || saving} className="flex min-h-11 min-w-24 items-center justify-center rounded-lg bg-quepia-cyan px-4 text-sm font-medium text-black hover:bg-quepia-cyan/90 disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Guardando" /> : project ? "Guardar" : "Crear"}
          </button>
        </div>
      </form>
    </div>
  )
}
