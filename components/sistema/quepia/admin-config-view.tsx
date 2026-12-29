"use client"

import { useAnnounceSaved } from "@/lib/revalidate-public-site-client"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { LoadError } from "./load-error"

import React, { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Configuracion, CONFIG_CATEGORIES } from '@/types/database';
import { cn } from '@/lib/sistema/utils';
import { Button, EmptyState, INPUT, Loading, Page, PageHeader, Section, Status, SURFACE } from '../ui';
import { matches, SearchField } from './admin-parts';

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

// Las claves se guardan sin tildes.
const WORDS: Record<string, string> = {
    telefono: 'teléfono', direccion: 'dirección', descripcion: 'descripción', titulo: 'título', subtitulo: 'subtítulo',
    numero: 'número', pagina: 'página', sabado: 'sábado', sabados: 'sábados', ubicacion: 'ubicación', email: 'correo',
};

/** «telefono_principal» → «Teléfono principal». */
const settingLabel = (key: string) => sentence(key.toLowerCase().split('_').map((word) => WORDS[word] ?? word).join(' '));

export function AdminConfigView() {
    const [config, setConfig] = useState<Configuracion[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState<string | null>(null);
    const [saved, setSaved] = useState<string | null>(null);
    const { toast } = useToast();
    const announceSaved = useAnnounceSaved();
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [editedValues, setEditedValues] = useState<Record<string, string>>({});

    const fetchConfig = useCallback(async () => {
        const supabase = createClient();
        const { data, error } = await supabase
            .from('configuracion')
            .select('*')
            .order('categoria')
            .order('orden', { ascending: true });

        if (error) {
            console.error('[configuración] cargar:', error);
            setLoadError(describeError(error));
        } else {
            setLoadError(null);
            setConfig(data || []);
            // Initialize edited values
            const initial: Record<string, string> = {};
            data?.forEach(item => {
                initial[item.clave] = item.valor;
            });
            setEditedValues(initial);
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        fetchConfig();
    }, [fetchConfig]);

    const handleChange = (clave: string, valor: string) => {
        setEditedValues(prev => ({ ...prev, [clave]: valor }));
    };

    const handleSave = async (item: Configuracion) => {
        const newValue = editedValues[item.clave];
        if (newValue === item.valor) return;

        setSaving(item.clave);
        const supabase = createClient();

        try {
            const { data, error } = await supabase
                .from('configuracion')
                .update({ valor: newValue, fecha_actualizacion: new Date().toISOString() })
                .eq('id', item.id)
                .select('id');
            if (error) throw error;
            if (!data?.length) throw new UserError('Ya no existe o no tenés permiso para cambiarlo.');

            // Solo cambia este dato: recargar todo borraba lo escrito en los otros.
            setConfig((current) => current.map((other) => (other.id === item.id ? { ...other, valor: newValue } : other)));
            setSaved(item.clave);
            setTimeout(() => setSaved(null), 2000);
            await announceSaved('Cambio guardado');
        } catch (error) {
            console.error('[configuración] guardar:', error);
            toast({ title: 'No se guardó', description: describeError(error), variant: 'error' });
        } finally {
            setSaving(null);
        }
    };

    // Group items by category from types
    const groupedConfig: { id: string; label: string; items: Configuracion[] }[] = CONFIG_CATEGORIES.map(cat => ({
        ...cat,
        items: config.filter(c => c.categoria === cat.id)
    })).filter(cat => cat.items.length > 0);

    // Add items that don't match any category
    const uncategorized = config.filter(c => !CONFIG_CATEGORIES.some(cat => cat.id === c.categoria));
    if (uncategorized.length > 0) {
        groupedConfig.push({
            id: 'otros',
            label: 'Otros',
            items: uncategorized
        });
    }

    const visibleGroups = groupedConfig
        .map((group) => ({ ...group, items: group.items.filter((item) => matches(query, group.label, settingLabel(item.clave), item.descripcion)) }))
        .filter((group) => group.items.length > 0);

    return (
        <Page>
            <PageHeader title="Configuración del sitio" description="Contacto, horarios, redes y textos de la web. Cada dato se guarda por separado." />

            {loadError && <LoadError message={`No se pudo cargar la configuración. ${loadError}`} onRetry={() => void fetchConfig()} />}

            {loading ? <Loading label="Cargando configuración" /> : config.length === 0 ? !loadError && (
                <div className={SURFACE}><EmptyState title="Todavía no hay datos de configuración" /></div>
            ) : (
                <>
                    <SearchField value={query} onChange={setQuery} label="Buscar un dato" className="mb-5" />
                    {visibleGroups.length === 0 && <div className={SURFACE}><EmptyState title="Ningún dato coincide con la búsqueda" /></div>}
                    {visibleGroups.map((group, index) => (
                        <Section key={group.id} className="max-w-4xl" title={sentence(group.label)} first={index === 0}>
                            <div className="space-y-4">
                                {group.items.map((item) => {
                                    const id = `config-${item.id}`;
                                    const label = settingLabel(item.clave);
                                    const changed = editedValues[item.clave] !== item.valor;
                                    const field = {
                                        id,
                                        value: editedValues[item.clave] || '',
                                        'aria-describedby': item.descripcion ? `${id}-hint` : undefined,
                                        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => handleChange(item.clave, e.target.value),
                                    };
                                    return (
                                        <div key={item.id} className="grid gap-x-6 gap-y-1.5 md:grid-cols-[14rem_1fr]">
                                            <div className="md:pt-1.5">
                                                <label htmlFor={id} className="block text-[13px] text-sys-soft">{label}</label>
                                                {item.descripcion && <p id={`${id}-hint`} className="mt-0.5 text-[12px] text-sys-dim">{item.descripcion}</p>}
                                            </div>
                                            <div className="flex items-start gap-2">
                                                {item.tipo === 'textarea' ? <textarea {...field} rows={3} className={INPUT} /> : (
                                                    <input
                                                        {...field}
                                                        type={item.tipo === 'email' ? 'email' : item.tipo === 'url' ? 'url' : 'text'}
                                                        placeholder={item.tipo === 'url' ? 'https://…' : ''}
                                                        className={INPUT}
                                                    />
                                                )}
                                                {/* El lugar queda reservado: el campo no salta al escribir. */}
                                                <div role="status" className={cn('flex min-h-8 items-center md:w-24', !changed && saved !== item.clave && 'hidden md:flex')}>
                                                    {changed ? (
                                                        <Button onClick={() => handleSave(item)} loading={saving === item.clave} aria-label={`Guardar ${label}`}>Guardar</Button>
                                                    ) : saved === item.clave && <Status tone="ok">Guardado</Status>}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </Section>
                    ))}
                </>
            )}
        </Page>
    );
}
