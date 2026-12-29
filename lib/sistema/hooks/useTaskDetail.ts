'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import { sendNotification, notifyTaskComment } from '@/lib/sistema/actions/notifications';
import { describeWriteError } from '@/lib/sistema/task-writes';
import { getKnownTask, publishTaskPatch, subscribeTaskPatches } from '@/lib/sistema/task-sync';
import type {
  CommentWithUser,
  Subtask,
  SubtaskUpdate,
  Task,
  TaskLink,
  TaskWithDetails,
} from '@/types/sistema';

export interface TaskRelation {
  id: string;
  task_id: string;
  depends_on_id: string;
  task?: { id: string; titulo: string; completed: boolean } | null;
}

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

const COMMENT_SELECT = `
  *,
  user:sistema_users(id, nombre, avatar_url),
  asset:sistema_assets(id, nombre),
  asset_version:sistema_asset_versions(id, version_number)
`;

// Una sola lectura para todo lo que muestra la ficha.
const DETAIL_SELECT = `
  *,
  assignee:sistema_users(id, nombre, avatar_url, email),
  project:sistema_projects(id, nombre, color),
  column:sistema_columns(id, nombre),
  parent_task:sistema_tasks!parent_task_id(id, titulo),
  subtasks:sistema_subtasks(*),
  comments:sistema_comments(${COMMENT_SELECT}),
  links:sistema_task_links(*),
  dependencies:sistema_task_dependencies!sistema_task_dependencies_task_id_fkey(
    id, task_id, depends_on_id,
    task:sistema_tasks!sistema_task_dependencies_depends_on_id_fkey(id, titulo, completed)
  ),
  dependents:sistema_task_dependencies!sistema_task_dependencies_depends_on_id_fkey(
    id, task_id, depends_on_id,
    task:sistema_tasks!sistema_task_dependencies_task_id_fkey(id, titulo, completed)
  )
`;

const failure = (error: unknown): { ok: false; error: string } => ({ ok: false, error: describeWriteError(error) });
const NOT_AFFECTED = { ok: false as const, error: 'No se encontró el elemento o no tenés permiso para cambiarlo.' };
const byOrder = (a: Subtask, b: Subtask) => (a.orden ?? 0) - (b.orden ?? 0);
const byNewest = (a: { created_at: string }, b: { created_at: string }) => b.created_at.localeCompare(a.created_at);

/**
 * Todo lo de una tarea. Montar un componente por tarea (`key={taskId}`): el
 * estado nunca se comparte entre dos tareas.
 */
export function useTaskDetail(taskId: string, userId?: string) {
  const [confirmed, setConfirmed] = useState<TaskWithDetails | null>(() => getKnownTask(taskId) as TaskWithDetails | null);
  const [pending, setPending] = useState<Partial<TaskWithDetails>>({});
  const [subtasks, setSubtasks] = useState<Subtask[]>(() => getKnownTask(taskId)?.subtasks || []);
  const [comments, setComments] = useState<CommentWithUser[]>([]);
  const [links, setLinks] = useState<TaskLink[]>([]);
  const [dependencies, setDependencies] = useState<TaskRelation[]>([]);
  const [dependents, setDependents] = useState<TaskRelation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestRef = useRef(0);
  // Sube con cada escritura. Si cambia durante una lectura, esa lectura es vieja.
  const revisionRef = useRef(0);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const revision = revisionRef.current;
      try {
        const { data, error: fetchError } = await createClient()
          .from('sistema_tasks')
          .select(DETAIL_SELECT)
          .eq('id', taskId)
          .maybeSingle();
        if (!mountedRef.current || request !== requestRef.current) return;
        if (fetchError) throw fetchError;
        if (revision !== revisionRef.current) continue;
        if (!data) {
          setNotFound(true);
          setError(null);
          return;
        }
        const row = data as unknown as TaskWithDetails & { dependencies?: TaskRelation[]; dependents?: TaskRelation[] };
        const nextSubtasks = [...(row.subtasks || [])].sort(byOrder);
        setSubtasks(nextSubtasks);
        setComments([...(row.comments || [])].sort(byNewest));
        setLinks([...(row.links || [])].sort(byNewest));
        setDependencies(row.dependencies || []);
        setDependents(row.dependents || []);
        setConfirmed(row);
        setNotFound(false);
        setError(null);
        setLoaded(true);
        return;
      } catch (err) {
        if (!mountedRef.current || request !== requestRef.current) return;
        console.error('Error fetching task details:', err);
        setError(describeWriteError(err));
        return;
      }
    }
  }, [taskId]);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => { mountedRef.current = false; };
  }, [refresh]);

  useEffect(() => subscribeTaskPatches((id, patch) => {
    if (id !== taskId || !patch) return;
    revisionRef.current += 1;
    // Archivos y subtareas tienen su propio estado en la ficha.
    const fields = { ...patch };
    delete fields.assets;
    delete fields.subtasks;
    if (Object.keys(fields).length > 0) setConfirmed((current) => current ? { ...current, ...fields } as TaskWithDetails : current);
  }), [taskId]);

  /** Muestra el valor elegido mientras se guarda. Devuelve cómo sacarlo. */
  const showPending = useCallback((patch: Partial<TaskWithDetails>) => {
    revisionRef.current += 1;
    setPending((current) => ({ ...current, ...patch }));
    return () => {
      revisionRef.current += 1;
      setPending((current) => {
        const next = { ...current } as Record<string, unknown>;
        for (const [key, value] of Object.entries(patch)) if (next[key] === value) delete next[key];
        return next as Partial<TaskWithDetails>;
      });
    };
  }, []);

  const task = useMemo(() => confirmed ? { ...confirmed, ...pending } : null, [confirmed, pending]);
  const taskRef = useRef(task);
  const subtasksRef = useRef(subtasks);
  useEffect(() => { taskRef.current = task; subtasksRef.current = subtasks; });

  const applySubtasks = useCallback((update: (current: Subtask[]) => Subtask[]) => {
    revisionRef.current += 1;
    subtasksRef.current = update(subtasksRef.current).sort(byOrder);
    setSubtasks(subtasksRef.current);
    publishTaskPatch(taskId, { subtasks: subtasksRef.current });
  }, [taskId]);

  /** Aviso al responsable. El cambio ya está guardado: un fallo acá no lo deshace. */
  const notifyAssignee = useCallback((title: string, content: string) => {
    const current = taskRef.current;
    if (!userId || !current?.assignee_id || current.assignee_id === userId) return;
    void sendNotification({
      userId: current.assignee_id,
      actorId: userId,
      type: 'system',
      title,
      content,
      link: `/sistema?taskId=${taskId}`,
      data: { taskId, projectId: current.project_id },
    }).catch((err) => console.error('Error notifying assignee:', err));
  }, [taskId, userId]);

  const createSubtask = useCallback(async (titulo: string): Promise<ActionResult<Subtask>> => {
    try {
      const orden = subtasksRef.current.reduce((max, item) => Math.max(max, item.orden ?? -1), -1) + 1;
      const { data, error: insertError } = await createClient()
        .from('sistema_subtasks')
        .insert({ task_id: taskId, titulo, completed: false, orden })
        .select('*')
        .single();
      if (insertError) throw insertError;
      applySubtasks((current) => [...current.filter((item) => item.id !== data.id), data as Subtask]);
      notifyAssignee(`Nueva subtarea en: ${taskRef.current?.titulo || 'Tarea'}`, `Se agregó la subtarea "${titulo}"`);
      return { ok: true, data: data as Subtask };
    } catch (err) {
      return failure(err);
    }
  }, [applySubtasks, notifyAssignee, taskId]);

  const updateSubtask = useCallback(async (id: string, updates: SubtaskUpdate): Promise<ActionResult<Subtask>> => {
    const previous = subtasksRef.current.find((item) => item.id === id);
    if (!previous) return NOT_AFFECTED;
    const revert = () => applySubtasks((current) => current.map((item) => {
      if (item.id !== id) return item;
      const restored = { ...item } as Record<string, unknown>;
      // Solo se deshace lo que nadie volvió a cambiar mientras tanto.
      for (const [key, value] of Object.entries(updates)) {
        if (restored[key] === value) restored[key] = (previous as unknown as Record<string, unknown>)[key];
      }
      return restored as unknown as Subtask;
    }));
    applySubtasks((current) => current.map((item) => item.id === id ? { ...item, ...updates } : item));
    try {
      const { data, error: updateError } = await createClient()
        .from('sistema_subtasks')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!data) { revert(); return NOT_AFFECTED; }
      revisionRef.current += 1;
      return { ok: true, data: data as Subtask };
    } catch (err) {
      revert();
      return failure(err);
    }
  }, [applySubtasks]);

  const toggleSubtask = useCallback(async (id: string): Promise<ActionResult<Subtask>> => {
    const subtask = subtasksRef.current.find((item) => item.id === id);
    if (!subtask) return NOT_AFFECTED;
    const completed = !subtask.completed;
    const result = await updateSubtask(id, { completed });
    if (result.ok) {
      notifyAssignee(
        `Subtarea ${completed ? 'completada' : 'pendiente'}`,
        `En la tarea "${taskRef.current?.titulo || ''}": ${subtask.titulo}`,
      );
    }
    return result;
  }, [notifyAssignee, updateSubtask]);

  const deleteSubtask = useCallback(async (id: string): Promise<ActionResult> => {
    const removed = subtasksRef.current.find((item) => item.id === id);
    if (!removed) return NOT_AFFECTED;
    const restore = () => applySubtasks((current) => [...current, removed]);
    applySubtasks((current) => current.filter((item) => item.id !== id));
    try {
      const { data, error: deleteError } = await createClient().from('sistema_subtasks').delete().eq('id', id).select('id');
      if (deleteError) throw deleteError;
      if (!data?.length) { restore(); return NOT_AFFECTED; }
      revisionRef.current += 1;
      return { ok: true, data: undefined };
    } catch (err) {
      restore();
      return failure(err);
    }
  }, [applySubtasks]);

  const convertSubtaskToTask = useCallback(async (subtaskId: string): Promise<ActionResult<{ task: Task; warning?: string }>> => {
    const parent = taskRef.current;
    const subtask = subtasksRef.current.find((item) => item.id === subtaskId);
    if (!parent || !subtask) return NOT_AFFECTED;
    try {
      const supabase = createClient();
      const { data: column, error: columnError } = await supabase
        .from('sistema_columns')
        .select('id')
        .eq('project_id', parent.project_id)
        .order('orden', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (columnError) throw columnError;
      if (!column) return { ok: false, error: 'El proyecto no tiene columnas donde crear la tarea.' };

      const { data: last } = await supabase
        .from('sistema_tasks')
        .select('orden')
        .eq('column_id', column.id)
        .order('orden', { ascending: false })
        .limit(1)
        .maybeSingle();

      const { data: created, error: createError } = await supabase
        .from('sistema_tasks')
        .insert({
          project_id: parent.project_id,
          column_id: column.id,
          titulo: subtask.titulo,
          assignee_id: subtask.assignee_id,
          priority: 'P4',
          orden: (last?.orden || 0) + 1,
          completed: subtask.completed,
          parent_task_id: taskId,
        })
        .select()
        .single();
      if (createError) throw createError;

      if (userId) {
        await supabase.from('sistema_comments').insert({
          task_id: created.id,
          user_id: userId,
          contenido: `Convertida desde subtarea de: ${parent.titulo}`,
        });
      }
      const removed = await deleteSubtask(subtaskId);
      notifyAssignee(
        `Subtarea convertida a tarea: ${subtask.titulo}`,
        `La subtarea "${subtask.titulo}" fue convertida a tarea independiente`,
      );
      return {
        ok: true,
        data: {
          task: created as Task,
          warning: removed.ok ? undefined : 'La tarea se creó, pero la subtarea original no se pudo quitar.',
        },
      };
    } catch (err) {
      return failure(err);
    }
  }, [deleteSubtask, notifyAssignee, taskId, userId]);

  const createComment = useCallback(async (contenido: string): Promise<ActionResult> => {
    if (!userId) return { ok: false, error: 'Tu sesión no está lista. Recargá la página.' };
    try {
      const { data, error: insertError } = await createClient()
        .from('sistema_comments')
        .insert({ task_id: taskId, user_id: userId, contenido })
        .select(COMMENT_SELECT)
        .single();
      if (insertError) throw insertError;
      revisionRef.current += 1;
      setComments((current) => [data as unknown as CommentWithUser, ...current.filter((item) => item.id !== data.id)]);
      void notifyTaskComment(taskId, contenido, userId).catch((err) => console.error('Error notifying comment:', err));
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, [taskId, userId]);

  const deleteComment = useCallback(async (id: string): Promise<ActionResult> => {
    try {
      const { data, error: deleteError } = await createClient().from('sistema_comments').delete().eq('id', id).select('id');
      if (deleteError) throw deleteError;
      if (!data?.length) return NOT_AFFECTED;
      revisionRef.current += 1;
      setComments((current) => current.filter((item) => item.id !== id));
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, []);

  const createLink = useCallback(async (url: string): Promise<ActionResult> => {
    try {
      const { data, error: insertError } = await createClient()
        .from('sistema_task_links')
        .insert({ task_id: taskId, url })
        .select()
        .single();
      if (insertError) throw insertError;
      revisionRef.current += 1;
      setLinks((current) => [data as TaskLink, ...current.filter((item) => item.id !== data.id)]);
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, [taskId]);

  const deleteLink = useCallback(async (id: string): Promise<ActionResult> => {
    try {
      const { data, error: deleteError } = await createClient().from('sistema_task_links').delete().eq('id', id).select('id');
      if (deleteError) throw deleteError;
      if (!data?.length) return NOT_AFFECTED;
      revisionRef.current += 1;
      setLinks((current) => current.filter((item) => item.id !== id));
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, []);

  const addDependency = useCallback(async (dependsOn: { id: string; titulo: string; completed: boolean }): Promise<ActionResult> => {
    if (dependsOn.id === taskId) return { ok: false, error: 'Una tarea no puede depender de sí misma.' };
    try {
      const supabase = createClient();
      const { data: reverse, error: reverseError } = await supabase
        .from('sistema_task_dependencies')
        .select('id')
        .eq('task_id', dependsOn.id)
        .eq('depends_on_id', taskId)
        .limit(1);
      if (reverseError) throw reverseError;
      if (reverse?.length) return { ok: false, error: 'Esa tarea ya está esperando a esta. No pueden bloquearse entre sí.' };

      const { data, error: insertError } = await supabase
        .from('sistema_task_dependencies')
        .insert({ task_id: taskId, depends_on_id: dependsOn.id })
        .select('id, task_id, depends_on_id')
        .single();
      if (insertError) throw insertError;
      revisionRef.current += 1;
      setDependencies((current) => [...current, { ...(data as TaskRelation), task: dependsOn }]);
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, [taskId]);

  const removeDependency = useCallback(async (id: string): Promise<ActionResult> => {
    try {
      const { data, error: deleteError } = await createClient().from('sistema_task_dependencies').delete().eq('id', id).select('id');
      if (deleteError) throw deleteError;
      if (!data?.length) return NOT_AFFECTED;
      revisionRef.current += 1;
      setDependencies((current) => current.filter((item) => item.id !== id));
      return { ok: true, data: undefined };
    } catch (err) {
      return failure(err);
    }
  }, []);

  return {
    task, loaded, notFound, error, refresh, showPending,
    subtasks, createSubtask, updateSubtask, toggleSubtask, deleteSubtask, convertSubtaskToTask,
    comments, createComment, deleteComment,
    links, createLink, deleteLink,
    dependencies, dependents, addDependency, removeDependency,
  };
}
