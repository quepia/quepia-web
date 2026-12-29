"use client"

import { useState, useEffect, useCallback } from "react"
import { Facebook, FolderOpen, Globe, Instagram, Link2, Linkedin, Palette, Pencil, Plus, Trash2, Twitter, Youtube } from "lucide-react"
import { Button, EmptyState, Field, IconButton, INPUT, Modal, ROW, SURFACE } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { createClient } from "@/lib/sistema/supabase/client"
import type { ProjectResource, ProjectResourceType } from "@/types/sistema"

const RESOURCE_TYPE_OPTIONS: { value: ProjectResourceType; label: string }[] = [
    { value: "social", label: "Red social" },
    { value: "drive", label: "Drive o archivos" },
    { value: "design", label: "Diseño" },
    { value: "link", label: "Enlace" },
    { value: "other", label: "Otro" },
]

const ICON_PRESETS: { label: string; icon: string; type: ProjectResourceType }[] = [
    { label: "Instagram", icon: "instagram", type: "social" },
    { label: "Facebook", icon: "facebook", type: "social" },
    { label: "YouTube", icon: "youtube", type: "social" },
    { label: "LinkedIn", icon: "linkedin", type: "social" },
    { label: "X / Twitter", icon: "twitter", type: "social" },
    { label: "TikTok", icon: "tiktok", type: "social" },
    { label: "Google Drive", icon: "drive", type: "drive" },
    { label: "Canva", icon: "canva", type: "design" },
    { label: "Figma", icon: "figma", type: "design" },
    { label: "Sitio web", icon: "globe", type: "link" },
]

function getResourceIcon(resource: ProjectResource) {
    const iconName = resource.icon || resource.type
    const cls = "h-4 w-4"

    switch (iconName) {
        case "instagram": return <Instagram className={cls} />
        case "facebook": return <Facebook className={cls} />
        case "youtube": return <Youtube className={cls} />
        case "linkedin": return <Linkedin className={cls} />
        case "twitter": return <Twitter className={cls} />
        case "tiktok": return <span className={cn(cls, "text-[11px] font-bold leading-none flex items-center justify-center")}>TT</span>
        case "drive": return <FolderOpen className={cls} />
        case "canva": return <Palette className={cls} />
        case "figma": return <Pencil className={cls} />
        case "globe": return <Globe className={cls} />
        case "social": return <Globe className={cls} />
        case "design": return <Palette className={cls} />
        case "link": return <Link2 className={cls} />
        default: return <Link2 className={cls} />
    }
}

interface ProjectResourcesProps {
    projectId: string
}

export function ProjectResources({ projectId }: ProjectResourcesProps) {
    const [resources, setResources] = useState<ProjectResource[]>([])
    const [loading, setLoading] = useState(true)
    const [showManager, setShowManager] = useState(false)
    const [showAddForm, setShowAddForm] = useState(false)
    const [saving, setSaving] = useState(false)

    // Add form state
    const [newTitle, setNewTitle] = useState("")
    const [newUrl, setNewUrl] = useState("")
    const [newType, setNewType] = useState<ProjectResourceType>("link")
    const [newIcon, setNewIcon] = useState<string>("")

    // Edit state
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editTitle, setEditTitle] = useState("")
    const [editUrl, setEditUrl] = useState("")
    const [editType, setEditType] = useState<ProjectResourceType>("link")
    const [editIcon, setEditIcon] = useState("")

    const fetchResources = useCallback(async () => {
        try {
            const supabase = createClient()
            const { data, error } = await supabase
                .from("sistema_projects")
                .select("resources")
                .eq("id", projectId)
                .single()

            if (error) throw error
            setResources(data?.resources || [])
        } catch (err) {
            console.error("Error fetching resources:", err)
        } finally {
            setLoading(false)
        }
    }, [projectId])

    useEffect(() => {
        fetchResources()
    }, [fetchResources])

    const saveResources = async (updated: ProjectResource[]) => {
        setSaving(true)
        try {
            const supabase = createClient()
            const { error } = await supabase
                .from("sistema_projects")
                .update({ resources: updated })
                .eq("id", projectId)

            if (error) throw error
            setResources(updated)
        } catch (err) {
            console.error("Error saving resources:", err)
        } finally {
            setSaving(false)
        }
    }

    const handleAdd = async () => {
        if (!newTitle.trim() || !newUrl.trim()) return

        const resource: ProjectResource = {
            id: crypto.randomUUID(),
            title: newTitle.trim(),
            url: newUrl.trim().startsWith("http") ? newUrl.trim() : `https://${newUrl.trim()}`,
            type: newType,
            icon: newIcon || undefined,
        }

        await saveResources([...resources, resource])
        setNewTitle("")
        setNewUrl("")
        setNewType("link")
        setNewIcon("")
        setShowAddForm(false)
    }

    const handleDelete = async (id: string) => {
        await saveResources(resources.filter(r => r.id !== id))
    }

    const handleStartEdit = (resource: ProjectResource) => {
        setEditingId(resource.id)
        setEditTitle(resource.title)
        setEditUrl(resource.url)
        setEditType(resource.type)
        setEditIcon(resource.icon || "")
    }

    const handleSaveEdit = async () => {
        if (!editTitle.trim() || !editUrl.trim() || !editingId) return

        const updated = resources.map(r =>
            r.id === editingId
                ? {
                    ...r,
                    title: editTitle.trim(),
                    url: editUrl.trim().startsWith("http") ? editUrl.trim() : `https://${editUrl.trim()}`,
                    type: editType,
                    icon: editIcon || undefined,
                }
                : r
        )
        await saveResources(updated)
        setEditingId(null)
    }

    const closeManager = () => {
        setShowManager(false)
        setShowAddForm(false)
        setEditingId(null)
    }

    if (loading) return null

    return (
        <>
            <div className="flex items-center gap-0.5">
                {resources.slice(0, 6).map((resource) => (
                    <a
                        key={resource.id}
                        href={resource.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={resource.title}
                        aria-label={resource.title}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                    >
                        {getResourceIcon(resource)}
                    </a>
                ))}
                {resources.length > 6 && (
                    <Button variant="ghost" onClick={() => setShowManager(true)} aria-label={`Ver ${resources.length - 6} enlaces más`} className="px-2 tabular-nums text-sys-dim">
                        +{resources.length - 6}
                    </Button>
                )}
                <IconButton label={resources.length === 0 ? "Agregar enlaces del proyecto" : "Editar enlaces del proyecto"} onClick={() => setShowManager(true)}>
                    {resources.length === 0 ? <Plus className="h-4 w-4" /> : <Pencil className="h-3.5 w-3.5" />}
                </IconButton>
            </div>

            <Modal
                open={showManager}
                onClose={closeManager}
                title="Enlaces del proyecto"
                description="Los seis primeros quedan a mano arriba del tablero."
                footer={!showAddForm && editingId === null && <Button variant="primary" onClick={() => setShowAddForm(true)}><Plus className="h-3.5 w-3.5" aria-hidden /> Agregar enlace</Button>}
            >
                {resources.length === 0 && !showAddForm && (
                    <EmptyState title="Todavía no hay enlaces" description="Sumá las redes, la carpeta de Drive o el Canva del cliente para abrirlos desde el tablero." />
                )}
                {resources.length > 0 && (
                    <ul className={cn(SURFACE, "divide-y divide-sys-line/60")}>
                        {resources.map((resource) => editingId === resource.id ? (
                            <li key={resource.id} className="p-3">
                                <ResourceForm
                                    title={editTitle}
                                    url={editUrl}
                                    type={editType}
                                    onTitle={setEditTitle}
                                    onUrl={setEditUrl}
                                    onType={setEditType}
                                    onCancel={() => setEditingId(null)}
                                    onSubmit={() => void handleSaveEdit()}
                                    submitLabel="Guardar"
                                    saving={saving}
                                />
                            </li>
                        ) : (
                            <li key={resource.id} className={cn(ROW, "pr-1.5")}>
                                <span className="shrink-0 text-sys-dim">{getResourceIcon(resource)}</span>
                                <a href={resource.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 hover:underline">
                                    <span className="block truncate text-sys-strong">{resource.title}</span>
                                    <span className="block truncate text-[12px] text-sys-dim">{resource.url.replace(/^https?:\/\//, "")}</span>
                                </a>
                                <div className="flex shrink-0">
                                    <IconButton label={`Editar ${resource.title}`} onClick={() => handleStartEdit(resource)}><Pencil className="h-3.5 w-3.5" /></IconButton>
                                    <IconButton label={`Eliminar ${resource.title}`} disabled={saving} onClick={() => void handleDelete(resource.id)} className="hover:text-sys-danger"><Trash2 className="h-3.5 w-3.5" /></IconButton>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}

                {showAddForm && (
                    <div className={cn(resources.length > 0 && "mt-5 border-t border-sys-line pt-4")}>
                        <h3 className="mb-3 text-[13px] font-semibold text-sys-strong">Nuevo enlace</h3>
                        <div role="group" aria-label="Completar con un servicio conocido" className="mb-4 flex flex-wrap gap-1.5">
                            {ICON_PRESETS.map((preset) => (
                                <button
                                    key={preset.icon}
                                    type="button"
                                    aria-pressed={newIcon === preset.icon}
                                    onClick={() => {
                                        setNewTitle(preset.label)
                                        setNewType(preset.type)
                                        setNewIcon(preset.icon)
                                    }}
                                    className={cn(
                                        "h-7 rounded-md px-2.5 text-[12px] transition-colors [@media(pointer:coarse)]:h-10",
                                        newIcon === preset.icon ? "bg-sys-strong font-medium text-sys-column" : "bg-sys-column text-sys-soft hover:bg-sys-line hover:text-sys-strong",
                                    )}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                        <ResourceForm
                            title={newTitle}
                            url={newUrl}
                            type={newType}
                            onTitle={setNewTitle}
                            onUrl={setNewUrl}
                            onType={setNewType}
                            onCancel={() => {
                                setShowAddForm(false)
                                setNewTitle("")
                                setNewUrl("")
                                setNewIcon("")
                            }}
                            onEscape={() => setShowAddForm(false)}
                            onSubmit={() => void handleAdd()}
                            submitLabel="Agregar"
                            saving={saving}
                        />
                    </div>
                )}
            </Modal>
        </>
    )
}

function ResourceForm({ title, url, type, onTitle, onUrl, onType, onCancel, onEscape = onCancel, onSubmit, submitLabel, saving }: {
    title: string
    url: string
    type: ProjectResourceType
    onTitle: (value: string) => void
    onUrl: (value: string) => void
    onType: (value: ProjectResourceType) => void
    onCancel: () => void
    onEscape?: () => void
    onSubmit: () => void
    submitLabel: string
    saving: boolean
}) {
    return (
        <div
            className="space-y-3"
            onKeyDown={(event) => {
                if (event.key === "Escape") { event.preventDefault(); onEscape() }
                if (event.key === "Enter" && event.target instanceof HTMLInputElement && !saving) onSubmit()
            }}
        >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
                <Field label="Título"><input autoFocus value={title} onChange={(event) => onTitle(event.target.value)} placeholder="Ej.: Instagram" className={INPUT} /></Field>
                <Field label="Tipo">
                    <select value={type} onChange={(event) => onType(event.target.value as ProjectResourceType)} className={INPUT}>
                        {RESOURCE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                </Field>
            </div>
            <Field label="Dirección"><input type="url" value={url} onChange={(event) => onUrl(event.target.value)} placeholder="https://instagram.com/…" className={INPUT} /></Field>
            <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
                <Button variant="primary" onClick={onSubmit} disabled={!title.trim() || !url.trim()} loading={saving}>{submitLabel}</Button>
            </div>
        </div>
    )
}
