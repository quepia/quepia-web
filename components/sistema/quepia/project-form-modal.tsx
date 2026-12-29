"use client"

import { useState } from "react"
import { useToast } from "@/components/ui/toast-provider"
import { collectProjectIds } from "@/lib/sistema/project-tree"
import { cn } from "@/lib/sistema/utils"
import type { ProjectIcon, ProjectTemplate, ProjectWithChildren } from "@/types/sistema"
import { Button, Field, INPUT, Modal, Segmented } from "../ui"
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

  const legendClass = "mb-1.5 text-[12px] text-sys-dim"

  return (
    <Modal
      title={project ? `Editar ${project.nombre}` : isFolder ? "Nueva carpeta" : "Nuevo cliente"}
      size="sm"
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="project-form" disabled={!name.trim()} loading={saving}>
            {saving ? "Guardando" : project ? "Guardar" : isFolder ? "Crear carpeta" : "Crear cliente"}
          </Button>
        </>
      }
    >
      <form id="project-form" onSubmit={submit} className="space-y-5">
        <Field label="Nombre">
          <input data-autofocus value={name} onChange={(event) => setName(event.target.value)} className={INPUT} />
        </Field>

        <div>
          <p className={legendClass}>Tipo</p>
          <Segmented
            label="Tipo"
            items={[{ id: "client", label: "Cliente" }, { id: "folder", label: "Carpeta" }]}
            value={isFolder ? "folder" : "client"}
            onChange={(type) => {
              if (type === "folder") setIcon("folder")
              else if (isFolder) setIcon("hash")
            }}
          />
          {isFolder && !project && <p className="mt-1.5 text-[12px] text-sys-dim">Sirve para agrupar clientes. Se crea sin columnas de tareas.</p>}
        </div>

        {!project && !isFolder && templates.length > 0 && (
          <Field label="Plantilla">
            <select value={templateId || ""} onChange={(event) => setTemplateId(event.target.value || null)} className={INPUT}>
              <option value="">En blanco</option>
              {templates.map((template) => <option key={template.id} value={template.id}>{template.nombre}</option>)}
            </select>
          </Field>
        )}

        {parentOptions.length > 0 && (
          <Field label="Dentro de">
            <select value={parentId || ""} onChange={(event) => setParentId(event.target.value || null)} className={INPUT}>
              <option value="">Ninguna carpeta</option>
              {parentOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </Field>
        )}

        <LogoPicker currentLogo={logo} currentIcon={icon} onLogoChange={setLogo} onIconChange={(value) => setIcon(value as ProjectIcon)} />

        <fieldset>
          <legend className={legendClass}>Color</legend>
          <div className="flex flex-wrap gap-1">
            {colors.map((item) => (
              <button
                key={item.value}
                type="button"
                title={item.label}
                aria-label={item.label}
                aria-pressed={color === item.value}
                onClick={() => setColor(item.value)}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-md border transition-colors [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10",
                  color === item.value ? "border-sys-strong" : "border-transparent hover:bg-sys-line/60",
                )}
              >
                <span className="h-4 w-4 rounded-full" style={{ backgroundColor: item.value }} />
              </button>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  )
}
