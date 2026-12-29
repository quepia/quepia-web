'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import type { ClientBrief, ClientBriefInsert } from '@/types/sistema';

interface SupabaseErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

function getBriefErrorDetails(error: unknown) {
  const value = error && typeof error === 'object' ? error as SupabaseErrorLike : null;
  const message = value?.message || (error instanceof Error ? error.message : 'No se pudo guardar el brief');
  const parts = [message, value?.details, value?.hint].filter(Boolean);

  if (value?.code === '42703' || value?.code === 'PGRST204') {
    parts.push('La base de datos no tiene aplicada la migración del brief creativo.');
  }

  if (value?.code === '42501') {
    parts.push('Tu usuario no tiene permisos para editar el brief de este proyecto.');
  }

  return {
    code: value?.code || 'UNKNOWN',
    message: parts.join(' '),
  };
}

const comparable = (value: unknown) =>
  value === undefined || value === null || value === '' || value === false || (Array.isArray(value) && value.length === 0)
    ? null
    : JSON.stringify(value);

/** Solo lo que cambió respecto de lo que se había leído. */
export function changedBriefFields<T extends object>(data: T, current: object): Partial<T> {
  const saved = current as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(data).filter(([key, value]) => value !== undefined && comparable(value) !== comparable(saved[key]))
  ) as Partial<T>;
}

export function useClientBrief(projectId: string | null) {
  const [state, setState] = useState<{ projectId: string | null; brief: ClientBrief | null; error: string | null }>(
    { projectId: null, brief: null, error: null }
  );
  // Hasta que llega lo de este proyecto no se muestra (ni se guarda sobre) lo de otro.
  const ready = state.projectId === projectId;
  const brief = ready ? state.brief : null;
  const error = ready ? state.error : null;
  const loading = Boolean(projectId) && !ready;

  const latestProjectRef = useRef(projectId);
  useEffect(() => { latestProjectRef.current = projectId; }, [projectId]);

  const fetchBrief = useCallback(async () => {
    if (!projectId) return;
    const { data, error: readError } = await createClient()
      .from('sistema_client_briefs')
      .select('*')
      .eq('project_id', projectId)
      .maybeSingle();
    if (latestProjectRef.current !== projectId) return;
    setState((prev) => ({
      projectId,
      brief: readError ? (prev.projectId === projectId ? prev.brief : null) : data,
      error: readError ? readError.message : null,
    }));
  }, [projectId]);

  useEffect(() => {
    if (projectId) void fetchBrief();
    else setState({ projectId: null, brief: null, error: null });
  }, [fetchBrief, projectId]);

  const saveBrief = async (data: Omit<ClientBriefInsert, 'project_id'>) => {
    if (!projectId || loading) return false;
    if (error) throw new Error('No se pudo leer el brief guardado. Cerralo y volvé a abrirlo antes de guardar.');

    const table = createClient().from('sistema_client_briefs');
    let conflict = false;
    let failure: unknown = null;
    if (brief) {
      const changes = changedBriefFields(data, brief);
      if (Object.keys(changes).length === 0) return true;
      const { data: saved, error: updateError } = await table
        .update({ ...changes, updated_at: new Date().toISOString() })
        .eq('id', brief.id)
        .eq('updated_at', brief.updated_at)
        .select('id')
        .maybeSingle();
      failure = updateError;
      conflict = !updateError && !saved;
    } else {
      const { error: insertError } = await table.insert({ ...data, project_id: projectId });
      conflict = insertError?.code === '23505';
      failure = conflict ? null : insertError;
    }

    if (failure) {
      const details = getBriefErrorDetails(failure);
      console.warn('Brief save failed:', details);
      throw new Error(details.message);
    }
    await fetchBrief();
    if (conflict) {
      throw new Error('No se guardó: alguien cambió este brief mientras lo editabas, o no tenés permiso. Cargamos lo último y dejamos tus cambios encima: revisalos y guardá de nuevo.');
    }
    return true;
  };

  return {
    brief,
    loading,
    error,
    refresh: fetchBrief,
    saveBrief
  };
}
