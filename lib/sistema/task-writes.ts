import { createClient } from '@/lib/sistema/supabase/client';
import type { Task, TaskUpdate } from '@/types/sistema';

type WriteResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function describeWriteError(error: unknown): string {
  const record = (error && typeof error === 'object' ? error : {}) as { code?: string; message?: string };
  const message = record.message || (typeof error === 'string' ? error : '');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) {
    return 'No hay conexión con el servidor.';
  }
  if (record.code === '42501' || /row-level security/i.test(message)) {
    return 'No tenés permiso para hacer este cambio.';
  }
  if (/jwt|refresh token/i.test(message)) return 'Tu sesión venció. Volvé a iniciar sesión.';
  return message || 'El servidor no aceptó el cambio.';
}

const NOT_AFFECTED = 'La tarea ya no existe o no tenés permiso para editarla.';

/** Supabase no falla cuando los permisos dejan afuera la fila: hay que pedirla de vuelta. */
export async function writeTaskFields(taskId: string, updates: TaskUpdate): Promise<WriteResult<Task>> {
  try {
    const { data, error } = await createClient()
      .from('sistema_tasks')
      .update(updates)
      .eq('id', taskId)
      .select('*, assignee:sistema_users(id, nombre, avatar_url, email)')
      .maybeSingle();
    if (error) return { ok: false, error: describeWriteError(error) };
    if (!data) return { ok: false, error: NOT_AFFECTED };
    return { ok: true, data: data as Task };
  } catch (error) {
    return { ok: false, error: describeWriteError(error) };
  }
}

/**
 * Cambia solo las claves indicadas de la ficha de YouTube. `updated_at` hace de
 * control: si alguien tocó la tarea en el medio, se vuelve a leer y combinar.
 */
export async function writeYoutubeMetadata(taskId: string, patch: Record<string, unknown>): Promise<WriteResult<Task>> {
  try {
    const supabase = createClient();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { data: current, error: readError } = await supabase
        .from('sistema_tasks')
        .select('type_metadata, updated_at')
        .eq('id', taskId)
        .maybeSingle();
      if (readError) return { ok: false, error: describeWriteError(readError) };
      if (!current) return { ok: false, error: NOT_AFFECTED };

      const metadata = (current.type_metadata || {}) as Record<string, unknown>;
      const youtube = metadata.youtube && typeof metadata.youtube === 'object' ? metadata.youtube : {};
      const { data, error } = await supabase
        .from('sistema_tasks')
        .update({ type_metadata: { ...metadata, youtube: { ...youtube, ...patch } } })
        .eq('id', taskId)
        .eq('updated_at', current.updated_at)
        .select('*, assignee:sistema_users(id, nombre, avatar_url, email)')
        .maybeSingle();
      if (error) return { ok: false, error: describeWriteError(error) };
      if (data) return { ok: true, data: data as Task };
    }
    return { ok: false, error: 'No tenés permiso o la tarea está cambiando desde otro lugar. Probá de nuevo.' };
  } catch (error) {
    return { ok: false, error: describeWriteError(error) };
  }
}

export async function removeTask(taskId: string): Promise<WriteResult<null>> {
  try {
    const { data, error } = await createClient().from('sistema_tasks').delete().eq('id', taskId).select('id');
    if (error) return { ok: false, error: describeWriteError(error) };
    if (!data?.length) return { ok: false, error: NOT_AFFECTED };
    return { ok: true, data: null };
  } catch (error) {
    return { ok: false, error: describeWriteError(error) };
  }
}
