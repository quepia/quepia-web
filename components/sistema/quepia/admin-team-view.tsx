"use client"

import { useAnnounceSaved } from "@/lib/revalidate-public-site-client"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { LoadError } from "./load-error"

import React, { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Equipo, EquipoInsert } from '@/types/database';
import { Instagram, Linkedin, Mail, Plus } from 'lucide-react';
import { cn } from '@/lib/sistema/utils';
import { Button, EmptyState, Field, INPUT, Loading, Modal, Page, PageHeader, Status, SURFACE } from '../ui';
import { PanelDivider, PanelItem } from './board-popover';
import { CHECKBOX, Count, MAIN, matches, ROW_TITLE, RowMenu, SearchField, TABLE, TD, TH, TR } from './admin-parts';
import { UserAvatar } from './user-avatar';

const LINK_CLASS = 'inline-flex h-8 w-8 items-center justify-center rounded-md text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10';

export function AdminTeamView() {
    const [equipo, setEquipo] = useState<Equipo[]>([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const { toast } = useToast();
    const { confirm } = useConfirm();
    const announceSaved = useAnnounceSaved();
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');

    const [form, setForm] = useState<EquipoInsert>({
        nombre: '',
        rol: '',
        bio: '',
        imagen_url: '',
        instagram: '',
        linkedin: '',
        email: '',
        orden: 0,
        activo: true,
    });

    const fetchEquipo = useCallback(async () => {
        const supabase = createClient();
        const { data, error } = await supabase
            .from('equipo')
            .select('*')
            .order('orden', { ascending: true });

        if (error) {
            console.error('[equipo] cargar:', error);
            setLoadError(describeError(error));
        } else {
            setLoadError(null);
            setEquipo(data || []);
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchEquipo();
    }, [fetchEquipo]);

    const resetForm = () => {
        setForm({
            nombre: '',
            rol: '',
            bio: '',
            imagen_url: '',
            instagram: '',
            linkedin: '',
            email: '',
            orden: equipo.length,
            activo: true,
        });
        setEditingId(null);
    };

    const openNewModal = () => {
        resetForm();
        setModalOpen(true);
    };

    const openEditModal = (member: Equipo) => {
        setForm({
            nombre: member.nombre,
            rol: member.rol,
            bio: member.bio || '',
            imagen_url: member.imagen_url || '',
            instagram: member.instagram || '',
            linkedin: member.linkedin || '',
            email: member.email || '',
            orden: member.orden,
            activo: member.activo,
        });
        setEditingId(member.id);
        setModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);

        try {
            const supabase = createClient();

            const { data, error } = editingId
                ? await supabase.from('equipo').update(form).eq('id', editingId).select('id')
                : await supabase.from('equipo').insert([form]).select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');

            setModalOpen(false);
            resetForm();
            void fetchEquipo();
            await announceSaved('Integrante guardado');
        } catch (error) {
            console.error('[equipo] guardar:', error);
            toast({ title: 'No se guardó', description: describeError(error), variant: 'error' });
        }
        setSaving(false);
    };

    const handleDelete = async (item: Equipo) => {
        const accepted = await confirm({
            title: `¿Eliminar «${item.nombre}»?`,
            description: 'Deja de verse en la web. No se puede deshacer.',
            confirmText: 'Eliminar',
            tone: 'danger',
        });
        if (!accepted) return;
        try {
            const { data, error } = await createClient().from('equipo').delete().eq('id', item.id).select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');
            setEquipo((current) => current.filter((other) => other.id !== item.id));
            await announceSaved('Integrante eliminado');
        } catch (error) {
            console.error('[equipo] eliminar:', error);
            toast({ title: 'No se eliminó', description: describeError(error), variant: 'error' });
        }
    };

    const closeModal = () => {
        if (!saving) setModalOpen(false);
    };

    const visible = equipo.filter((member) => matches(query, member.nombre, member.rol));

    return (
        <Page className="pb-24">
            <PageHeader
                title="Equipo"
                description="Las personas que se presentan en la web."
                actions={<Button variant="primary" onClick={openNewModal}><Plus className="h-4 w-4" /> Nuevo integrante</Button>}
            />

            {loadError && <LoadError message={`No se pudo cargar el equipo. ${loadError}`} onRetry={() => void fetchEquipo()} />}

            {loading ? <Loading label="Cargando equipo" /> : equipo.length === 0 ? !loadError && (
                <div className={SURFACE}>
                    <EmptyState title="Todavía no hay integrantes" description="Agregá al primero y va a aparecer en la web." />
                </div>
            ) : (
                <>
                    <div className="mb-3 flex items-center gap-3">
                        <SearchField value={query} onChange={setQuery} label="Buscar por nombre o cargo" />
                        <Count shown={visible.length} total={equipo.length} unit={equipo.length === 1 ? 'integrante' : 'integrantes'} searching={!!query.trim()} />
                    </div>
                    <div className={SURFACE}>
                        {visible.length === 0 ? <EmptyState title="Nadie coincide con la búsqueda" /> : (
                            <table className={TABLE}>
                                <thead>
                                    <tr>
                                        <th className={TH}>Integrante</th>
                                        <th className={cn(TH, 'hidden lg:table-cell')}>Biografía</th>
                                        <th className={cn(TH, 'hidden sm:table-cell')}>Contacto</th>
                                        <th className={TH}>En la web</th>
                                        <th className={TH}><span className="sr-only">Acciones</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visible.map((member) => (
                                        <tr key={member.id} className={TR}>
                                            <td className={cn(TD, MAIN)}>
                                                <div className="flex items-center gap-3">
                                                    <UserAvatar name={member.nombre} avatarUrl={member.imagen_url} size={36} fontSize={12} />
                                                    <div className="min-w-0">
                                                        <button type="button" onClick={() => openEditModal(member)} title={member.nombre} className={ROW_TITLE}>{member.nombre}</button>
                                                        <p className="truncate text-[12px] text-sys-dim" title={member.rol}>{member.rol}</p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className={cn(TD, 'hidden lg:table-cell')}>
                                                <p className="w-80 truncate" title={member.bio || undefined}>{member.bio || '—'}</p>
                                            </td>
                                            <td className={cn(TD, 'hidden whitespace-nowrap sm:table-cell')}>
                                                <div className="-ml-2 flex">
                                                    {member.instagram && (
                                                        <a href={member.instagram} target="_blank" rel="noopener noreferrer" title="Instagram" aria-label={`Instagram de ${member.nombre}`} className={LINK_CLASS}>
                                                            <Instagram className="h-4 w-4" />
                                                        </a>
                                                    )}
                                                    {member.linkedin && (
                                                        <a href={member.linkedin} target="_blank" rel="noopener noreferrer" title="LinkedIn" aria-label={`LinkedIn de ${member.nombre}`} className={LINK_CLASS}>
                                                            <Linkedin className="h-4 w-4" />
                                                        </a>
                                                    )}
                                                    {member.email && (
                                                        <a href={`mailto:${member.email}`} title={member.email} aria-label={`Escribirle a ${member.nombre}`} className={LINK_CLASS}>
                                                            <Mail className="h-4 w-4" />
                                                        </a>
                                                    )}
                                                    {!member.instagram && !member.linkedin && !member.email && <span className="pl-2 text-sys-dim">—</span>}
                                                </div>
                                            </td>
                                            <td className={cn(TD, 'whitespace-nowrap')}>{member.activo ? 'Visible' : <Status tone="warn">Oculto</Status>}</td>
                                            <td className={cn(TD, 'pl-0')}>
                                                <RowMenu label={`Acciones de ${member.nombre}`}>
                                                    {(close) => (
                                                        <>
                                                            <PanelItem onClick={() => { close(); openEditModal(member); }}>Editar</PanelItem>
                                                            {(member.instagram || member.linkedin || member.email) && (
                                                                <div className="sm:hidden">
                                                                    {member.instagram && <PanelItem onClick={() => { close(); window.open(member.instagram!, '_blank', 'noopener,noreferrer'); }}>Abrir Instagram</PanelItem>}
                                                                    {member.linkedin && <PanelItem onClick={() => { close(); window.open(member.linkedin!, '_blank', 'noopener,noreferrer'); }}>Abrir LinkedIn</PanelItem>}
                                                                    {member.email && <PanelItem onClick={() => { close(); window.location.href = `mailto:${member.email}`; }}>Escribir un correo</PanelItem>}
                                                                </div>
                                                            )}
                                                            <PanelDivider />
                                                            <PanelItem danger onClick={() => { close(); void handleDelete(member); }}>Eliminar</PanelItem>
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
                    title={editingId ? 'Editar integrante' : 'Nuevo integrante'}
                    onClose={closeModal}
                    footer={
                        <>
                            <Button variant="ghost" onClick={closeModal} disabled={saving}>Cancelar</Button>
                            <Button variant="primary" type="submit" form="team-form" loading={saving}>{saving ? 'Guardando' : 'Guardar'}</Button>
                        </>
                    }
                >
                    <form id="team-form" onSubmit={handleSubmit} className="space-y-5">
                        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
                            <Field label="Nombre">
                                <input type="text" required data-autofocus value={form.nombre} onChange={e => setForm({ ...form, nombre: e.target.value })} className={INPUT} />
                            </Field>
                            <Field label="Cargo">
                                <input type="text" required value={form.rol} onChange={e => setForm({ ...form, rol: e.target.value })} className={INPUT} placeholder="Ej.: Dirección creativa" />
                            </Field>
                        </div>

                        <Field label="Biografía (opcional)">
                            <textarea rows={4} value={form.bio || ''} onChange={e => setForm({ ...form, bio: e.target.value })} className={INPUT} />
                        </Field>

                        <div className="flex items-end gap-3">
                            <UserAvatar name={form.nombre} avatarUrl={form.imagen_url} size={36} fontSize={12} />
                            <Field label="Enlace de la foto (opcional)" className="min-w-0 flex-1">
                                <input type="url" value={form.imagen_url || ''} onChange={e => setForm({ ...form, imagen_url: e.target.value })} className={INPUT} placeholder="https://…" />
                            </Field>
                        </div>

                        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
                            <Field label="Instagram (opcional)">
                                <input type="url" value={form.instagram || ''} onChange={e => setForm({ ...form, instagram: e.target.value })} className={INPUT} placeholder="https://instagram.com/…" />
                            </Field>
                            <Field label="LinkedIn (opcional)">
                                <input type="url" value={form.linkedin || ''} onChange={e => setForm({ ...form, linkedin: e.target.value })} className={INPUT} placeholder="https://linkedin.com/in/…" />
                            </Field>
                            <Field label="Correo (opcional)">
                                <input type="email" value={form.email || ''} onChange={e => setForm({ ...form, email: e.target.value })} className={INPUT} />
                            </Field>
                        </div>

                        <label className="flex min-h-8 w-fit cursor-pointer items-center gap-2 text-[13px] text-sys-soft [@media(pointer:coarse)]:min-h-10">
                            <input type="checkbox" checked={form.activo} onChange={e => setForm({ ...form, activo: e.target.checked })} className={CHECKBOX} />
                            Visible en la web
                        </label>
                    </form>
                </Modal>
            )}
        </Page>
    );
}
