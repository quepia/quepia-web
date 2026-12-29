"use client"

import { useAnnounceSaved } from "@/lib/revalidate-public-site-client"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { LoadError } from "./load-error"

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { uploadImage, deleteImage } from '@/lib/storage';
import { Proyecto, ProyectoInsert, CATEGORIES, WorkCategory } from '@/types/database';
import { ImagePlus, Plus, Star, X } from 'lucide-react';
import { getProjectCoverImage, getProjectGalleryImages } from '@/lib/project-images';
import { getCategoryLabel, getProjectCategories, normalizeWorkCategories } from '@/lib/project-categories';
import Image from 'next/image';
import { cn } from '@/lib/sistema/utils';
import { Button, EmptyState, Field, IconButton, INPUT, Loading, Modal, Page, PageHeader, SURFACE } from '../ui';
import { PanelDivider, PanelItem } from './board-popover';
import { CHECKBOX, Count, MAIN, matches, ROW_TITLE, RowMenu, SearchField, TABLE, TD, TH, TR } from './admin-parts';

interface PendingImage {
    id: string;
    file: File;
    previewUrl: string;
}

const DEFAULT_PROJECT_CATEGORY: WorkCategory = CATEGORIES[0]?.id ?? 'branding';

const INITIAL_FORM: ProyectoInsert = {
    titulo: '',
    descripcion: '',
    categoria: DEFAULT_PROJECT_CATEGORY,
    categorias: [DEFAULT_PROJECT_CATEGORY],
    imagen_url: '',
    galeria_urls: [],
    destacado: false,
    orden: 0,
};
const MAX_GALLERY_IMAGES = 15;
const MAX_PARALLEL_UPLOADS = 4;

function dedupeUrls(values: Array<string | null | undefined>): string[] {
    return [...new Set(values.map((value) => value?.trim() ?? '').filter((value) => value.length > 0))];
}

function ensureProjectCategories(values: Array<string | null | undefined>): WorkCategory[] {
    const normalized = normalizeWorkCategories(values);
    return normalized.length > 0 ? normalized : [DEFAULT_PROJECT_CATEGORY];
}

function getStringProperty(value: unknown, key: string): string | null {
    if (!value || typeof value !== 'object' || !(key in value)) return null;
    const property = (value as Record<string, unknown>)[key];
    return typeof property === 'string' && property.trim() ? property.trim() : null;
}

function getErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) return error.message;
    if (typeof error === 'string' && error.trim()) return error;

    const message = getStringProperty(error, 'message') ?? getStringProperty(error, 'error');
    if (message) {
        const details = getStringProperty(error, 'details');
        const hint = getStringProperty(error, 'hint');
        const code = getStringProperty(error, 'code');
        const extra = [details, hint].filter(Boolean).join(' ');
        return `${message}${extra ? ` ${extra}` : ''}${code ? ` (${code})` : ''}`;
    }

    return 'Error desconocido';
}

function isMissingColumnError(error: unknown, columnName: string): boolean {
    const code = getStringProperty(error, 'code');
    const message = getErrorMessage(error).toLowerCase();
    return (code === '42703' || code === 'PGRST204') && message.includes(columnName.toLowerCase());
}

async function saveProyecto(
    supabase: ReturnType<typeof createClient>,
    data: ProyectoInsert,
    editingId: string | null
) {
    const persist = (payload: ProyectoInsert | Omit<ProyectoInsert, 'categorias'>) => (
        editingId
            ? supabase.from('proyectos').update(payload).eq('id', editingId).select('id')
            : supabase.from('proyectos').insert(payload).select('id')
    );

    const { data: saved, error } = await persist(data);
    if (!error) {
        if (!saved?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');
        return;
    }

    if (data.categorias !== undefined && isMissingColumnError(error, 'categorias')) {
        const fallbackData = { ...data };
        delete fallbackData.categorias;

        console.warn(
            'La tabla proyectos no tiene la columna categorias; se guarda solo la categoria principal.',
            error
        );

        const { error: fallbackError } = await persist(fallbackData);
        if (!fallbackError) return;
        throw fallbackError;
    }

    throw error;
}

async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    if (items.length === 0) return [];

    const limit = Math.max(1, Math.min(concurrency, items.length));
    const results = new Array<R>(items.length);
    let nextIndex = 0;

    const runners = Array.from({ length: limit }, async () => {
        while (true) {
            const currentIndex = nextIndex;
            nextIndex += 1;
            if (currentIndex >= items.length) break;
            results[currentIndex] = await worker(items[currentIndex], currentIndex);
        }
    });

    await Promise.all(runners);
    return results;
}

export function AdminProjectsView() {
    const [proyectos, setProyectos] = useState<Proyecto[]>([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 });
    const { toast } = useToast();
    const { confirm } = useConfirm();
    const announceSaved = useAnnounceSaved();
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');

    // Form state
    const [form, setForm] = useState<ProyectoInsert>(INITIAL_FORM);
    const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
    const previewUrlsRef = useRef<Set<string>>(new Set());

    const rememberPreviewUrl = useCallback((previewUrl: string) => {
        previewUrlsRef.current.add(previewUrl);
    }, []);

    const revokePreviewUrl = useCallback((previewUrl: string) => {
        URL.revokeObjectURL(previewUrl);
        previewUrlsRef.current.delete(previewUrl);
    }, []);

    const clearPendingImages = useCallback(() => {
        setPendingImages((current) => {
            current.forEach((item) => revokePreviewUrl(item.previewUrl));
            return [];
        });
    }, [revokePreviewUrl]);

    const fetchProyectos = useCallback(async () => {
        const supabase = createClient();
        const { data, error } = await supabase
            .from('proyectos')
            .select('*')
            .order('orden', { ascending: true })
            .order('fecha_creacion', { ascending: false });

        if (error) {
            console.error('[proyectos] cargar:', error);
            setLoadError(describeError(error));
        } else {
            setLoadError(null);
            setProyectos(data || []);
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchProyectos();
    }, [fetchProyectos]);

    useEffect(() => {
        const previewUrls = previewUrlsRef.current;
        return () => {
            previewUrls.forEach((previewUrl) => URL.revokeObjectURL(previewUrl));
            previewUrls.clear();
        };
    }, []);

    const resetForm = useCallback(() => {
        setForm({ ...INITIAL_FORM, categorias: [...(INITIAL_FORM.categorias ?? [])] });
        clearPendingImages();
        setEditingId(null);
    }, [clearPendingImages]);

    const openNewModal = () => {
        resetForm();
        setModalOpen(true);
    };

    const openEditModal = (proyecto: Proyecto) => {
        const gallery = getProjectGalleryImages(proyecto);
        const selectedCategories = ensureProjectCategories([proyecto.categoria, ...(proyecto.categorias ?? [])]);
        setForm({
            titulo: proyecto.titulo,
            descripcion: proyecto.descripcion || '',
            categoria: selectedCategories[0],
            categorias: selectedCategories,
            imagen_url: gallery[0] ?? proyecto.imagen_url ?? '',
            galeria_urls: gallery,
            destacado: proyecto.destacado,
            orden: proyecto.orden,
        });
        clearPendingImages();
        setEditingId(proyecto.id);
        setModalOpen(true);
    };

    const updateExistingGallery = useCallback((galleryUrls: string[]) => {
        setForm((current) => ({
            ...current,
            galeria_urls: galleryUrls,
            imagen_url: galleryUrls[0] ?? '',
        }));
    }, []);

    const existingGallery = useMemo(() => dedupeUrls(form.galeria_urls ?? []), [form.galeria_urls]);
    const selectedFormCategories = useMemo(
        () => ensureProjectCategories([form.categoria, ...(form.categorias ?? [])]),
        [form.categoria, form.categorias]
    );

    const toggleCategorySelection = useCallback((categoryId: WorkCategory) => {
        setForm((current) => {
            const currentCategories = ensureProjectCategories([current.categoria, ...(current.categorias ?? [])]);
            const nextCategories = currentCategories.includes(categoryId)
                ? (currentCategories.length === 1
                    ? currentCategories
                    : currentCategories.filter((currentCategory) => currentCategory !== categoryId))
                : [...currentCategories, categoryId];

            return {
                ...current,
                categoria: nextCategories[0],
                categorias: nextCategories,
            };
        });
    }, []);

    const setPrimaryCategory = useCallback((categoryId: WorkCategory) => {
        setForm((current) => {
            const currentCategories = ensureProjectCategories([current.categoria, ...(current.categorias ?? [])]);
            if (!currentCategories.includes(categoryId)) {
                return current;
            }

            const nextCategories = [categoryId, ...currentCategories.filter((currentCategory) => currentCategory !== categoryId)];
            return {
                ...current,
                categoria: nextCategories[0],
                categorias: nextCategories,
            };
        });
    }, []);

    const removeExistingGalleryImage = (indexToRemove: number) => {
        updateExistingGallery(existingGallery.filter((_, index) => index !== indexToRemove));
    };

    const setExistingImageAsCover = (indexToPromote: number) => {
        const selected = existingGallery[indexToPromote];
        if (!selected) return;
        updateExistingGallery([selected, ...existingGallery.filter((_, index) => index !== indexToPromote)]);
    };

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        const currentlySelected = existingGallery.length + pendingImages.length;
        const availableSlots = Math.max(0, MAX_GALLERY_IMAGES - currentlySelected);

        if (availableSlots <= 0) {
            toast({ title: `Máximo ${MAX_GALLERY_IMAGES} imágenes por trabajo`, variant: 'warning' });
            e.target.value = '';
            return;
        }

        const filesToAdd = files.slice(0, availableSlots);
        if (filesToAdd.length < files.length) {
            toast({ title: `Se agregaron ${filesToAdd.length} imágenes`, description: `El máximo por trabajo es ${MAX_GALLERY_IMAGES}.`, variant: 'warning' });
        }

        const nextItems = filesToAdd.map((file) => {
            const previewUrl = URL.createObjectURL(file);
            rememberPreviewUrl(previewUrl);
            return {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${file.name}`,
                file,
                previewUrl,
            };
        });

        setPendingImages((current) => [...current, ...nextItems]);
        e.target.value = '';
    };

    const removePendingImage = (id: string) => {
        setPendingImages((current) => {
            const target = current.find((item) => item.id === id);
            if (target) {
                revokePreviewUrl(target.previewUrl);
            }
            return current.filter((item) => item.id !== id);
        });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        setUploadProgress({ done: 0, total: pendingImages.length });

        try {
            const supabase = createClient();
            const uploadedGalleryUrls = await mapWithConcurrency(
                pendingImages,
                MAX_PARALLEL_UPLOADS,
                async (item) => {
                    const imageUrl = await uploadImage(item.file, 'proyectos');
                    setUploadProgress((current) => ({ ...current, done: current.done + 1 }));
                    return imageUrl;
                }
            );

            const mergedGallery = dedupeUrls([...existingGallery, ...uploadedGalleryUrls]);
            const limitedGallery = mergedGallery.slice(0, MAX_GALLERY_IMAGES);
            const coverImage = limitedGallery[0] ?? null;

            const data = {
                ...form,
                categoria: selectedFormCategories[0],
                categorias: selectedFormCategories,
                descripcion: (form.descripcion || '').trim() || null,
                imagen_url: coverImage,
                galeria_urls: limitedGallery,
                orden: Number.isFinite(Number(form.orden)) ? Number(form.orden) : 0,
            };

            await saveProyecto(supabase, data, editingId);

            setModalOpen(false);
            resetForm();
            void fetchProyectos();
            await announceSaved('Trabajo guardado');
        } catch (error) {
            console.error('[proyectos] guardar:', error);
            toast({ title: 'No se guardó el trabajo', description: describeError(error), variant: 'error' });
        } finally {
            setUploadProgress({ done: 0, total: 0 });
            setSaving(false);
        }
    };

    const handleDelete = async (proyecto: Proyecto) => {
        const accepted = await confirm({
            title: `¿Eliminar «${proyecto.titulo}»?`,
            description: 'Se quita de la web junto con sus imágenes. No se puede deshacer.',
            confirmText: 'Eliminar',
            tone: 'danger',
        });
        if (!accepted) return;

        const supabase = createClient();
        try {
            const { data, error } = await supabase.from('proyectos').delete().eq('id', proyecto.id).select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');
        } catch (error) {
            console.error('[proyectos] eliminar:', error);
            toast({ title: 'No se eliminó el trabajo', description: describeError(error), variant: 'error' });
            return;
        }
        setProyectos((current) => current.filter((other) => other.id !== proyecto.id));

        // Las imágenes van después: si el borrado falla, el trabajo queda completo.
        // Las que usa otro trabajo se conservan.
        const { data: others, error: othersError } = await supabase.from('proyectos').select('*');
        const inUse = new Set((others ?? []).flatMap((other: Proyecto) => [other.imagen_url, ...getProjectGalleryImages(other)]));
        const urls = othersError
            ? []
            : dedupeUrls([proyecto.imagen_url, ...getProjectGalleryImages(proyecto)]).filter((url) => !inUse.has(url));
        const results = await Promise.allSettled(urls.map((url) => deleteImage(url)));
        const leftover = results.filter((result) => result.status === 'rejected');
        if (othersError || leftover.length > 0) {
            // No afecta a quien usa el sistema: solo ocupan espacio.
            console.warn('[proyectos] imágenes sin borrar:', othersError ?? leftover);
        }
        await announceSaved('Trabajo eliminado');
    };

    const toggleDestacado = async (proyecto: Proyecto) => {
        const show = (destacado: boolean) =>
            setProyectos((current) => current.map((other) => (other.id === proyecto.id ? { ...other, destacado } : other)));
        show(!proyecto.destacado);
        try {
            const { data, error } = await createClient()
                .from('proyectos')
                .update({ destacado: !proyecto.destacado })
                .eq('id', proyecto.id)
                .select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');
        } catch (error) {
            show(proyecto.destacado);
            console.error('[proyectos] destacar:', error);
            toast({ title: 'No se cambió el destacado', description: describeError(error), variant: 'error' });
            return;
        }
        await announceSaved(proyecto.destacado ? 'Ya no se muestra en la página principal' : 'Se muestra en la página principal');
    };

    const closeModal = () => {
        if (saving) return;
        setModalOpen(false);
        resetForm();
    };

    const visible = proyectos.filter((proyecto) => matches(query, proyecto.titulo, ...getProjectCategories(proyecto).map(getCategoryLabel)));
    const imageCount = existingGallery.length + pendingImages.length;

    return (
        <Page className="pb-24">
            <PageHeader
                title="Portfolio"
                description="Trabajos que se muestran en la web."
                actions={<Button variant="primary" onClick={openNewModal}><Plus className="h-4 w-4" /> Nuevo trabajo</Button>}
            />

            {loadError && <LoadError message={`No se pudieron cargar los trabajos. ${loadError}`} onRetry={() => void fetchProyectos()} />}

            {loading ? <Loading label="Cargando trabajos" /> : proyectos.length === 0 ? !loadError && (
                <div className={SURFACE}>
                    <EmptyState title="Todavía no hay trabajos" description="Cargá el primero con sus fotos y va a aparecer en la web." />
                </div>
            ) : (
                <>
                    <div className="mb-3 flex items-center gap-3">
                        <SearchField value={query} onChange={setQuery} label="Buscar por título o categoría" />
                        <Count shown={visible.length} total={proyectos.length} unit={proyectos.length === 1 ? 'trabajo' : 'trabajos'} searching={!!query.trim()} />
                    </div>
                    <div className={SURFACE}>
                        {visible.length === 0 ? <EmptyState title="Ningún trabajo coincide con la búsqueda" /> : (
                            <table className={TABLE}>
                                <thead>
                                    <tr>
                                        <th className={TH}>Trabajo</th>
                                        <th className={cn(TH, 'hidden md:table-cell')}>Categorías</th>
                                        <th className={cn(TH, 'hidden text-right sm:table-cell')}>Fotos</th>
                                        <th className={cn(TH, 'hidden text-right sm:table-cell')}>Orden</th>
                                        <th className={cn(TH, 'text-center')}><span className="sm:hidden">Inicio</span><span className="hidden sm:inline">Página principal</span></th>
                                        <th className={TH}><span className="sr-only">Acciones</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visible.map((proyecto) => {
                                        const coverImage = getProjectCoverImage(proyecto);
                                        const galleryCount = getProjectGalleryImages(proyecto).length;
                                        const categories = getProjectCategories(proyecto).map(getCategoryLabel).join(', ');

                                        return (
                                            <tr key={proyecto.id} className={TR}>
                                                <td className={cn(TD, MAIN)}>
                                                    <div className="flex items-center gap-3">
                                                        <div className="relative flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded bg-sys-line">
                                                            {coverImage
                                                                ? <Image src={coverImage} alt="" fill sizes="56px" className="object-cover" />
                                                                : <span className="text-[11px] text-sys-dim">Sin foto</span>}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <button type="button" onClick={() => openEditModal(proyecto)} title={proyecto.titulo} className={ROW_TITLE}>{proyecto.titulo}</button>
                                                            <p className="truncate text-[12px] text-sys-dim md:hidden">{categories}</p>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className={cn(TD, 'hidden md:table-cell')}>
                                                    <p className="w-52 truncate lg:w-72" title={categories}>{categories}</p>
                                                </td>
                                                <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{galleryCount}</td>
                                                <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{proyecto.orden}</td>
                                                <td className={cn(TD, 'text-center')}>
                                                    <IconButton
                                                        label="Mostrar en la página principal"
                                                        aria-pressed={proyecto.destacado}
                                                        onClick={() => toggleDestacado(proyecto)}
                                                        className={proyecto.destacado ? 'text-sys-strong' : undefined}
                                                    >
                                                        <Star className={cn('h-4 w-4', proyecto.destacado && 'fill-current')} />
                                                    </IconButton>
                                                </td>
                                                <td className={cn(TD, 'pl-0')}>
                                                    <RowMenu label={`Acciones de ${proyecto.titulo}`}>
                                                        {(close) => (
                                                            <>
                                                                <PanelItem onClick={() => { close(); openEditModal(proyecto); }}>Editar</PanelItem>
                                                                <PanelDivider />
                                                                <PanelItem danger onClick={() => { close(); void handleDelete(proyecto); }}>Eliminar</PanelItem>
                                                            </>
                                                        )}
                                                    </RowMenu>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </div>
                </>
            )}

            {modalOpen && (
                <Modal
                    title={editingId ? 'Editar trabajo' : 'Nuevo trabajo'}
                    size="lg"
                    onClose={closeModal}
                    footer={
                        <>
                            <Button variant="ghost" onClick={closeModal} disabled={saving}>Cancelar</Button>
                            <Button variant="primary" type="submit" form="project-work-form" loading={saving}>
                                {!saving ? 'Guardar' : uploadProgress.total > 0 ? `Subiendo ${uploadProgress.done} de ${uploadProgress.total}` : 'Guardando'}
                            </Button>
                        </>
                    }
                >
                    <form id="project-work-form" onSubmit={handleSubmit} className="space-y-5">
                        <Field label="Título">
                            <input
                                type="text"
                                required
                                data-autofocus
                                value={form.titulo}
                                onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                                className={INPUT}
                            />
                        </Field>

                        <Field label="Descripción (opcional)">
                            <textarea
                                rows={4}
                                value={form.descripcion || ''}
                                onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
                                className={INPUT}
                            />
                        </Field>

                        <fieldset>
                            <legend className="mb-1 text-[12px] text-sys-dim">Categorías</legend>
                            <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
                                {CATEGORIES.map((cat) => (
                                    <label key={cat.id} className="flex min-h-8 cursor-pointer items-center gap-2 text-[13px] text-sys-soft hover:text-sys-strong [@media(pointer:coarse)]:min-h-10">
                                        <input
                                            type="checkbox"
                                            checked={selectedFormCategories.includes(cat.id)}
                                            onChange={() => toggleCategorySelection(cat.id)}
                                            className={CHECKBOX}
                                        />
                                        {cat.label}
                                    </label>
                                ))}
                            </div>
                        </fieldset>

                        {selectedFormCategories.length > 1 && (
                            <Field label="Categoría principal" hint="Se usa para destacados, enlaces y acentos visuales.">
                                <select
                                    value={selectedFormCategories[0]}
                                    onChange={(e) => setPrimaryCategory(e.target.value as WorkCategory)}
                                    className={cn(INPUT, 'sm:w-64')}
                                >
                                    {CATEGORIES.filter((cat) => selectedFormCategories.includes(cat.id)).map((cat) => (
                                        <option key={cat.id} value={cat.id}>{cat.label}</option>
                                    ))}
                                </select>
                            </Field>
                        )}

                        <section aria-label="Fotos">
                            <div className="mb-1.5 flex items-baseline justify-between text-[12px] text-sys-dim">
                                <span>Fotos</span>
                                <span className="tabular-nums">{imageCount} de {MAX_GALLERY_IMAGES}</span>
                            </div>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {existingGallery.map((imageUrl, index) => (
                                    <div key={`${imageUrl}-${index}`}>
                                        <div className="relative aspect-[4/3] overflow-hidden rounded-md bg-sys-column">
                                            <Image src={imageUrl} alt={`Foto ${index + 1}`} fill sizes="200px" className="object-cover" />
                                        </div>
                                        <div className="mt-1 flex items-center justify-between gap-1 text-[12px]">
                                            {index === 0 ? <span className="font-medium text-sys-strong">Portada</span> : (
                                                <button type="button" onClick={() => setExistingImageAsCover(index)} className="text-sys-soft hover:text-sys-strong hover:underline [@media(pointer:coarse)]:min-h-10">
                                                    Usar de portada
                                                </button>
                                            )}
                                            <IconButton label={`Quitar foto ${index + 1}`} onClick={() => removeExistingGalleryImage(index)} className="h-6 w-6">
                                                <X className="h-3.5 w-3.5" />
                                            </IconButton>
                                        </div>
                                    </div>
                                ))}
                                {pendingImages.map((item) => (
                                    <div key={item.id}>
                                        <div className="relative aspect-[4/3] overflow-hidden rounded-md bg-sys-column">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={item.previewUrl} alt={item.file.name} className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
                                        </div>
                                        <div className="mt-1 flex items-center justify-between gap-1 text-[12px] text-sys-dim">
                                            Se sube al guardar
                                            <IconButton label={`Quitar ${item.file.name}`} onClick={() => removePendingImage(item.id)} className="h-6 w-6">
                                                <X className="h-3.5 w-3.5" />
                                            </IconButton>
                                        </div>
                                    </div>
                                ))}
                                <label className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-sys-line text-[13px] text-sys-soft transition-colors focus-within:border-sys-accent hover:border-sys-dim hover:text-sys-strong">
                                    <ImagePlus className="h-4 w-4" aria-hidden />
                                    Agregar fotos
                                    <input type="file" accept="image/*" multiple onChange={handleImageChange} className="sr-only" />
                                </label>
                            </div>
                            <p className="mt-2 text-[12px] text-sys-dim">La primera foto es la portada.</p>
                        </section>

                        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                            <Field label="Orden en la lista" className="w-28">
                                <input
                                    type="number"
                                    value={form.orden}
                                    onChange={(e) => setForm({ ...form, orden: parseInt(e.target.value, 10) || 0 })}
                                    className={cn(INPUT, 'tabular-nums')}
                                />
                            </Field>
                            <label className="flex min-h-8 cursor-pointer items-center gap-2 text-[13px] text-sys-soft [@media(pointer:coarse)]:min-h-10">
                                <input
                                    type="checkbox"
                                    checked={form.destacado}
                                    onChange={(e) => setForm({ ...form, destacado: e.target.checked })}
                                    className={CHECKBOX}
                                />
                                Mostrar en la página principal
                            </label>
                        </div>
                    </form>
                </Modal>
            )}
        </Page>
    );
}
