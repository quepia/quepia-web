"use client"

import { useState } from "react"
import { ChevronRight, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, SURFACE } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"
import { BoardPopover, PanelDivider, PanelItem } from "./board-popover"
import type { ExpenseCategory, ExpenseCategoryInsert, ExpenseCategoryUpdate, ExpenseSubcategory, ExpenseSubcategoryInsert } from "@/types/accounting"

interface AccountingCategoriesViewProps {
    categories: ExpenseCategory[]
    loading: boolean
    subcategories: ExpenseSubcategory[]
    onCreateCategory: (category: ExpenseCategoryInsert) => Promise<any>
    onUpdateCategory: (id: string, updates: ExpenseCategoryUpdate) => Promise<boolean>
    onDeleteCategory: (id: string) => Promise<boolean>
    onCreateSubcategory: (subcategory: ExpenseSubcategoryInsert) => Promise<any>
    onDeleteSubcategory: (id: string) => Promise<boolean>
}

const PRESET_COLORS = [
    '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16',
    '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9',
    '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef',
    '#ec4899', '#f43f5e', '#6b7280',
]

export function AccountingCategoriesView({
    categories,
    loading,
    subcategories,
    onCreateCategory,
    onUpdateCategory,
    onDeleteCategory,
    onCreateSubcategory,
    onDeleteSubcategory,
}: AccountingCategoriesViewProps) {
    const { confirm } = useConfirm()
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [editingCategory, setEditingCategory] = useState<ExpenseCategory | null>(null)
    const [isSubmitting, setIsSubmitting] = useState(false)

    // Form state
    const [formName, setFormName] = useState("")
    const [formDescription, setFormDescription] = useState("")
    const [formColor, setFormColor] = useState("#6366f1")

    // Subcategory state
    const [expandedCategory, setExpandedCategory] = useState<string | null>(null)
    const [newSubcategoryName, setNewSubcategoryName] = useState("")
    const [addingSubcategoryTo, setAddingSubcategoryTo] = useState<string | null>(null)

    // Get subcategories for a category
    const getSubcategoriesForCategory = (categoryId: string) => {
        return subcategories.filter(s => s.category_id === categoryId)
    }

    const resetForm = () => {
        setFormName("")
        setFormDescription("")
        setFormColor("#6366f1")
        setEditingCategory(null)
    }

    const openCreateModal = () => {
        resetForm()
        setIsModalOpen(true)
    }

    const openEditModal = (category: ExpenseCategory) => {
        setEditingCategory(category)
        setFormName(category.name)
        setFormDescription(category.description || "")
        setFormColor(category.color)
        setIsModalOpen(true)
    }

    const handleSubmit = async () => {
        if (!formName.trim()) return

        setIsSubmitting(true)
        try {
            const categoryData = {
                name: formName.trim(),
                description: formDescription.trim() || null,
                color: formColor,
            }

            const saved = editingCategory
                ? await onUpdateCategory(editingCategory.id, categoryData)
                : Boolean(await onCreateCategory(categoryData))
            if (!saved) return

            setIsModalOpen(false)
            resetForm()
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDelete = async (category: ExpenseCategory) => {
        const count = getSubcategoriesForCategory(category.id).length
        const accepted = await confirm({
            title: `¿Eliminar la categoría «${category.name}»?`,
            description: `Los gastos que la usan se conservan, pero quedan sin categoría.${count > 0 ? ` También se borran sus ${count} subcategorías.` : ''}`,
            confirmText: 'Eliminar categoría',
            tone: 'danger',
        })
        if (accepted) await onDeleteCategory(category.id)
    }

    const handleAddSubcategory = async (categoryId: string) => {
        if (!newSubcategoryName.trim()) return
        const created = await onCreateSubcategory({
            category_id: categoryId,
            name: newSubcategoryName.trim()
        })
        if (!created) return
        setNewSubcategoryName("")
        setAddingSubcategoryTo(null)
    }

    const handleDeleteSubcategory = async (subcategory: ExpenseSubcategory) => {
        const accepted = await confirm({
            title: `¿Eliminar la subcategoría «${subcategory.name}»?`,
            description: 'Los gastos que la usan se conservan, pero quedan sin subcategoría.',
            confirmText: 'Eliminar subcategoría',
            tone: 'danger',
        })
        if (accepted) await onDeleteSubcategory(subcategory.id)
    }

    if (loading) return <Page><Loading /></Page>

    const startSubcategory = (categoryId: string) => {
        setExpandedCategory(categoryId)
        setAddingSubcategoryTo(categoryId)
    }

    return (
        <Page>
            <div className="max-w-4xl">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[13px] text-sys-dim">Ordenan los gastos en los listados y en los gráficos.</p>
                    <Button variant="primary" onClick={openCreateModal}><Plus className="h-4 w-4" /> Nueva categoría</Button>
            </div>

            <div className={SURFACE}>
                {categories.length === 0 ? (
                    <EmptyState title="No hay categorías" description="Creá la primera para poder clasificar los gastos." />
                ) : (
                    <ul className="divide-y divide-sys-line">
                        {categories.map((category) => {
                            const subs = getSubcategoriesForCategory(category.id)
                            const expanded = expandedCategory === category.id
                            return (
                                <li key={category.id}>
                                    <div className="flex items-center gap-1 pr-2 transition-colors hover:bg-sys-hover">
                                        <button
                                            type="button"
                                            aria-expanded={expanded}
                                            onClick={() => setExpandedCategory(expanded ? null : category.id)}
                                            className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left text-[13px] focus-visible:!outline-offset-[-2px]"
                                        >
                                            <ChevronRight className={cn("h-4 w-4 shrink-0 text-sys-dim transition-transform", expanded && "rotate-90")} aria-hidden />
                                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: category.color }} aria-hidden />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate font-medium text-sys-strong">
                                                    {category.name}
                                                    {category.is_default && <span className="ml-2 text-[12px] font-normal text-sys-dim">Por defecto</span>}
                                                </span>
                                                {category.description && <span className="block truncate text-[12px] text-sys-dim" title={category.description}>{category.description}</span>}
                                            </span>
                                            <span className="shrink-0 text-[12px] tabular-nums text-sys-dim">
                                                {subs.length}<span className="hidden sm:inline"> {subs.length === 1 ? 'subcategoría' : 'subcategorías'}</span>
                                            </span>
                                        </button>
                                        <BoardPopover
                                            label={`Acciones de ${category.name}`}
                                            align="right"
                                            trigger={<MoreHorizontal className="h-4 w-4" />}
                                            triggerClassName="w-8 justify-center px-0 [@media(pointer:coarse)]:w-10"
                                        >
                                            {(close) => (<>
                                                <PanelItem onClick={() => { close(); openEditModal(category) }}><Pencil className="h-3.5 w-3.5" /> Editar categoría</PanelItem>
                                                <PanelItem onClick={() => { close(); startSubcategory(category.id) }}><Plus className="h-3.5 w-3.5" /> Agregar subcategoría</PanelItem>
                                                <PanelDivider />
                                                <PanelItem danger onClick={() => { close(); void handleDelete(category) }}><Trash2 className="h-3.5 w-3.5" /> Eliminar categoría</PanelItem>
                                            </>)}
                                        </BoardPopover>
                                    </div>

                                    {expanded && (
                                        <div className="pb-2 pl-[52px] pr-2">
                                            {subs.length > 0 && (
                                                <ul>
                                                    {subs.map(sub => (
                                                        <li key={sub.id} className="flex items-center justify-between text-[13px] text-sys-soft">
                                                            <span className="min-w-0 truncate">{sub.name}</span>
                                                            <IconButton label={`Eliminar subcategoría ${sub.name}`} className="hover:text-sys-danger" onClick={() => handleDeleteSubcategory(sub)}>
                                                                <X className="h-3.5 w-3.5" />
                                                            </IconButton>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                            {addingSubcategoryTo === category.id ? (
                                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                                    <input
                                                        type="text"
                                                        aria-label={`Nueva subcategoría de ${category.name}`}
                                                        value={newSubcategoryName}
                                                        onChange={(e) => setNewSubcategoryName(e.target.value)}
                                                        placeholder="Nombre de la subcategoría"
                                                        className={cn(INPUT, "min-w-40 flex-1 sm:max-w-xs")}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') handleAddSubcategory(category.id)
                                                            if (e.key === 'Escape') setAddingSubcategoryTo(null)
                                                        }}
                                                        autoFocus
                                                    />
                                                    <Button onClick={() => handleAddSubcategory(category.id)} disabled={!newSubcategoryName.trim()}>Agregar</Button>
                                                    <Button
                                                        variant="ghost"
                                                        onClick={() => {
                                                            setAddingSubcategoryTo(null)
                                                            setNewSubcategoryName("")
                                                        }}
                                                    >
                                                        Cancelar
                                                    </Button>
                                                </div>
                                            ) : (
                                                <Button variant="ghost" className="-ml-3 text-sys-dim" onClick={() => startSubcategory(category.id)}>
                                                    <Plus className="h-3.5 w-3.5" /> Agregar subcategoría
                                                </Button>
                                            )}
                                        </div>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                )}
            </div>
            </div>

            <Modal
                open={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingCategory ? 'Editar categoría' : 'Nueva categoría'}
                size="sm"
                footer={<>
                    <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Cancelar</Button>
                    <Button variant="primary" onClick={handleSubmit} disabled={!formName.trim()} loading={isSubmitting}>
                        {editingCategory ? 'Guardar cambios' : 'Crear categoría'}
                    </Button>
                </>}
            >
                <div className="space-y-4">
                    <Field label="Nombre">
                        <input data-autofocus type="text" value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="Ej: Marketing" className={INPUT} />
                    </Field>
                    <Field label="Descripción (opcional)">
                        <textarea value={formDescription} onChange={(e) => setFormDescription(e.target.value)} rows={2} className={cn(INPUT, "resize-none")} />
                    </Field>
                    <fieldset>
                        <legend className="mb-1.5 text-[12px] text-sys-dim">Color en listados y gráficos</legend>
                        <div className="grid grid-cols-9 gap-1">
                            {PRESET_COLORS.map((color) => (
                                <button
                                    key={color}
                                    type="button"
                                    aria-label={`Color ${color}`}
                                    aria-pressed={formColor === color}
                                    onClick={() => setFormColor(color)}
                                    className={cn("flex h-9 items-center justify-center rounded-md border hover:bg-sys-line/60", formColor === color ? "border-sys-strong" : "border-transparent")}
                                >
                                    <span className="h-5 w-5 rounded-full" style={{ backgroundColor: color }} />
                                </button>
                            ))}
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                            <input
                                type="color"
                                aria-label="Elegir otro color"
                                value={formColor}
                                onChange={(e) => setFormColor(e.target.value)}
                                className="h-9 w-10 shrink-0 cursor-pointer rounded-md bg-transparent"
                            />
                            <input type="text" aria-label="Código del color" value={formColor} onChange={(e) => setFormColor(e.target.value)} className={INPUT} />
                        </div>
                    </fieldset>
                </div>
            </Modal>
        </Page>
    )
}
