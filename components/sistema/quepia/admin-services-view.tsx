"use client"

import { useAnnounceSaved } from "@/lib/revalidate-public-site-client"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { LoadError } from "./load-error"

import React, { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Servicio, ServicioInsert, SERVICE_ICONS, CATEGORIES } from '@/types/database';
import { Plus } from 'lucide-react';
import * as Icons from 'lucide-react';
import { cn } from '@/lib/sistema/utils';
import { Button, EmptyState, Field, INPUT, Loading, Modal, Page, PageHeader, SURFACE } from '../ui';
import { PanelDivider, PanelItem } from './board-popover';
import { Count, MAIN, matches, ROW_TITLE, RowMenu, SearchField, TABLE, TD, TH, TR } from './admin-parts';

const ICON_LABELS: Record<(typeof SERVICE_ICONS)[number], string> = {
    Palette: 'Paleta',
    Layout: 'Diagramación',
    Megaphone: 'Megáfono',
    Layers: 'Capas',
    PenTool: 'Lapicera',
    Video: 'Video',
    Camera: 'Cámara',
    Package: 'Caja',
    Image: 'Imagen',
};

export function AdminServicesView() {
    const [servicios, setServicios] = useState<Servicio[]>([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const { toast } = useToast();
    const { confirm } = useConfirm();
    const announceSaved = useAnnounceSaved();
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');

    // Form state
    const [form, setForm] = useState<ServicioInsert>({
        titulo: '',
        descripcion_corta: '',
        descripcion: '',
        icono: 'Palette',
        categoria_trabajo: null,
        features: [],
        orden: 0,
    });
    const [featuresText, setFeaturesText] = useState('');

    const fetchServicios = useCallback(async () => {
        const supabase = createClient();
        const { data, error } = await supabase
            .from('servicios')
            .select('*')
            .order('orden', { ascending: true });

        if (error) {
            console.error('[servicios] cargar:', error);
            setLoadError(describeError(error));
        } else {
            setLoadError(null);
            setServicios(data || []);
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchServicios();
    }, [fetchServicios]);

    const resetForm = () => {
        setForm({
            titulo: '',
            descripcion_corta: '',
            descripcion: '',
            icono: 'Palette',
            categoria_trabajo: null,
            features: [],
            orden: 0,
        });
        setFeaturesText('');
        setEditingId(null);
    };

    const openNewModal = () => {
        resetForm();
        setModalOpen(true);
    };

    const openEditModal = (servicio: Servicio) => {
        setForm({
            titulo: servicio.titulo,
            descripcion_corta: servicio.descripcion_corta,
            descripcion: servicio.descripcion,
            icono: servicio.icono,
            categoria_trabajo: servicio.categoria_trabajo,
            features: servicio.features,
            orden: servicio.orden,
        });
        setFeaturesText(servicio.features.join('\n'));
        setEditingId(servicio.id);
        setModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);

        try {
            const supabase = createClient();
            const features = featuresText
                .split('\n')
                .map(f => f.trim())
                .filter(f => f.length > 0);

            const data = {
                ...form,
                features,
            };

            const { data: saved, error } = editingId
                ? await supabase.from('servicios').update(data).eq('id', editingId).select('id')
                : await supabase.from('servicios').insert(data).select('id');
            if (error) throw error;
            if (!saved?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');

            setModalOpen(false);
            resetForm();
            void fetchServicios();
            await announceSaved('Servicio guardado');
        } catch (error) {
            console.error('[servicios] guardar:', error);
            toast({ title: 'No se guardó el servicio', description: describeError(error), variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (item: Servicio) => {
        const accepted = await confirm({
            title: `¿Eliminar «${item.titulo}»?`,
            description: 'Deja de verse en la web. No se puede deshacer.',
            confirmText: 'Eliminar',
            tone: 'danger',
        });
        if (!accepted) return;
        try {
            const { data, error } = await createClient().from('servicios').delete().eq('id', item.id).select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');
            setServicios((current) => current.filter((other) => other.id !== item.id));
            await announceSaved('Servicio eliminado');
        } catch (error) {
            console.error('[servicios] eliminar:', error);
            toast({ title: 'No se eliminó', description: describeError(error), variant: 'error' });
        }
    };

    const getIcon = (iconName: string) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const IconComponent = (Icons as any)[iconName];
        return IconComponent ? <IconComponent size={16} aria-hidden /> : null;
    };

    const closeModal = () => {
        if (saving) return;
        setModalOpen(false);
        resetForm();
    };

    const linkLabel = (id: string | null) => (id ? CATEGORIES.find((cat) => cat.id === id)?.label ?? id : 'Sin enlace');
    const visible = servicios.filter((servicio) => matches(query, servicio.titulo, servicio.descripcion_corta, ...servicio.features));

    return (
        <Page className="pb-24">
            <PageHeader
                title="Servicios"
                description="Lo que la web ofrece a los clientes."
                actions={<Button variant="primary" onClick={openNewModal}><Plus className="h-4 w-4" /> Nuevo servicio</Button>}
            />

            {loadError && <LoadError message={`No se pudieron cargar los servicios. ${loadError}`} onRetry={() => void fetchServicios()} />}

            {loading ? <Loading label="Cargando servicios" /> : servicios.length === 0 ? !loadError && (
                <div className={SURFACE}>
                    <EmptyState title="Todavía no hay servicios" description="Cargá el primero y va a aparecer en la web." />
                </div>
            ) : (
                <>
                    <div className="mb-3 flex items-center gap-3">
                        <SearchField value={query} onChange={setQuery} label="Buscar servicio" />
                        <Count shown={visible.length} total={servicios.length} unit={servicios.length === 1 ? 'servicio' : 'servicios'} searching={!!query.trim()} />
                    </div>
                    <div className={SURFACE}>
                        {visible.length === 0 ? <EmptyState title="Ningún servicio coincide con la búsqueda" /> : (
                            <table className={TABLE}>
                                <thead>
                                    <tr>
                                        <th className={TH}>Servicio</th>
                                        <th className={cn(TH, 'hidden lg:table-cell')}>Características</th>
                                        <th className={cn(TH, 'hidden sm:table-cell')}>Enlaza a</th>
                                        <th className={cn(TH, 'hidden text-right sm:table-cell')}>Orden</th>
                                        <th className={TH}><span className="sr-only">Acciones</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visible.map((servicio) => (
                                        <tr key={servicio.id} className={TR}>
                                            <td className={cn(TD, MAIN)}>
                                                <div className="flex items-center gap-3">
                                                    <span className="flex w-4 shrink-0 justify-center text-sys-dim">{getIcon(servicio.icono)}</span>
                                                    <div className="min-w-0">
                                                        <button type="button" onClick={() => openEditModal(servicio)} title={servicio.titulo} className={ROW_TITLE}>{servicio.titulo}</button>
                                                        <p className="truncate text-[12px] text-sys-dim" title={servicio.descripcion_corta}>{servicio.descripcion_corta}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className={cn(TD, 'hidden lg:table-cell')}>
                                                <p className="w-72 truncate" title={servicio.features.join(', ')}>{servicio.features.join(', ') || '—'}</p>
                                            </td>
                                            <td className={cn(TD, 'hidden whitespace-nowrap sm:table-cell', !servicio.categoria_trabajo && 'text-sys-dim')}>{linkLabel(servicio.categoria_trabajo)}</td>
                                            <td className={cn(TD, 'hidden text-right tabular-nums sm:table-cell')}>{servicio.orden}</td>
                                            <td className={cn(TD, 'pl-0')}>
                                                <RowMenu label={`Acciones de ${servicio.titulo}`}>
                                                    {(close) => (
                                                        <>
                                                            <PanelItem onClick={() => { close(); openEditModal(servicio); }}>Editar</PanelItem>
                                                            <PanelDivider />
                                                            <PanelItem danger onClick={() => { close(); void handleDelete(servicio); }}>Eliminar</PanelItem>
                                                        </>
                                                    )}
                                                </RowMenu>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                </>
            )}

            {modalOpen && (
                <Modal
                    title={editingId ? 'Editar servicio' : 'Nuevo servicio'}
                    onClose={closeModal}
                    footer={
                        <>
                            <Button variant="ghost" onClick={closeModal} disabled={saving}>Cancelar</Button>
                            <Button variant="primary" type="submit" form="service-form" loading={saving}>{saving ? 'Guardando' : 'Guardar'}</Button>
                        </>
                    }
                >
                    <form id="service-form" onSubmit={handleSubmit} className="space-y-5">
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

                        <Field label="Descripción corta">
                            <input
                                type="text"
                                required
                                value={form.descripcion_corta}
                                onChange={(e) => setForm({ ...form, descripcion_corta: e.target.value })}
                                className={INPUT}
                            />
                        </Field>

                        <Field label="Descripción completa">
                            <textarea
                                required
                                rows={4}
                                value={form.descripcion}
                                onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
                                className={INPUT}
                            />
                        </Field>

                        <Field label="Características, una por línea (opcional)">
                            <textarea
                                rows={4}
                                value={featuresText}
                                onChange={(e) => setFeaturesText(e.target.value)}
                                className={INPUT}
                                placeholder={'Diseño de logotipos\nMaterial impreso\nDiseño editorial'}
                            />
                        </Field>

                        <fieldset>
                            <legend className="mb-1.5 text-[12px] text-sys-dim">Ícono</legend>
                            <div className="flex flex-wrap gap-1">
                                {SERVICE_ICONS.map((iconName) => (
                                    <button
                                        key={iconName}
                                        type="button"
                                        title={ICON_LABELS[iconName]}
                                        aria-label={ICON_LABELS[iconName]}
                                        aria-pressed={form.icono === iconName}
                                        onClick={() => setForm({ ...form, icono: iconName })}
                                        className={cn(
                                            'flex h-9 w-9 items-center justify-center rounded-md border transition-colors [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10',
                                            form.icono === iconName ? 'border-sys-accent text-sys-strong' : 'border-transparent text-sys-dim hover:bg-sys-line/60 hover:text-sys-strong',
                                        )}
                                    >
                                        {getIcon(iconName)}
                                    </button>
                                ))}
                            </div>
                        </fieldset>

                        <div className="grid grid-cols-[1fr_7rem] gap-4">
                            <Field label="Enlaza a los trabajos de">
                                <select
                                    value={form.categoria_trabajo || ''}
                                    onChange={(e) => setForm({ ...form, categoria_trabajo: e.target.value || null })}
                                    className={INPUT}
                                >
                                    <option value="">Sin enlace</option>
                                    {CATEGORIES.map((cat) => <option key={cat.id} value={cat.id}>{cat.label}</option>)}
                                </select>
                            </Field>
                            <Field label="Orden en la lista">
                                <input
                                    type="number"
                                    value={form.orden}
                                    onChange={(e) => setForm({ ...form, orden: parseInt(e.target.value) || 0 })}
                                    className={cn(INPUT, 'tabular-nums')}
                                />
                            </Field>
                        </div>
                    </form>
                </Modal>
            )}
        </Page>
    );
}
