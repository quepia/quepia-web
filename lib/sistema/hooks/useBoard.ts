'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import { getDateKeyFromValue } from '@/lib/sistema/task-deadlines';
import {
  applyThumbnailUrls,
  pendingThumbnailPaths,
  rememberSignedUrls,
  safeThumbnailPath,
} from '@/lib/sistema/task-thumbnails';
import { BoardStore, taskPatch, taskPlacement, type BoardData, type WriteResult } from '@/lib/sistema/board-store';
import { applyTaskPatchToList, publishTaskPatch, rememberColumns, subscribeTaskPatches, type TaskPatch } from '@/lib/sistema/task-sync';
import { sendNotification } from '@/lib/sistema/actions/notifications';
import type { Column, Subtask, Task, TaskUpdate } from '@/types/sistema';

const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 20_000;
/** Al volver a la pestaña se actualiza si lo que se ve tiene más de esto. */
const STALE_AFTER_MS = 30_000;

// Solo lo que la tarjeta muestra o necesita para decidir un movimiento. La
// descripción completa, el copy y las versiones anteriores se leen al abrir.
const BOARD_SELECT = `
  id, project_id, nombre, orden, wip_limit, color, created_at,
  tasks:sistema_tasks(
    id, project_id, column_id, titulo, descripcion:descripcion_breve, link, assignee_id, priority,
    due_date, deadline, planned_publish_at, labels, orden, completed, completed_at, task_type, estimated_hours,
    blocking_subtasks, parent_task_id, archived_at, created_at, updated_at,
    youtube:type_metadata->youtube,
    assignee:sistema_users(id, nombre, avatar_url),
    parent_task:sistema_tasks!parent_task_id(id, titulo),
    subtasks:sistema_subtasks(id, task_id, titulo, completed, assignee_id, orden, created_at),
    dependencies:sistema_task_dependencies!sistema_task_dependencies_task_id_fkey(depends_on_id),
    assets:sistema_assets(
      id, approval_status, asset_type,
      versions:sistema_asset_versions(thumbnail_path, file_type)
    )
  )
`;

type Row = Record<string, unknown>;

const GONE = 'La tarea ya no existe o no tenés permiso para cambiarla.';

/** RLS no devuelve error cuando no deja escribir: simplemente no toca ninguna fila. */
function requireRows<T>(result: { data: T[] | null; error: unknown }, message = GONE): T[] {
  if (result.error) throw result.error;
  if (!result.data?.length) throw new Error(message);
  return result.data;
}

const writeSignal = () => AbortSignal.timeout(WRITE_TIMEOUT_MS);

function toTask(row: Row): Task {
  const { youtube, dependencies, assets, subtasks, ...task } = row;
  return {
    ...task,
    type_metadata: youtube ? { youtube } : null,
    dependency_ids: ((dependencies as Row[]) || []).map((item) => item.depends_on_id as string),
    subtasks: ((subtasks as Subtask[]) || []).sort((a, b) => a.orden - b.orden),
    assets: ((assets as Row[]) || []).map((asset) => {
      const version = ((asset.versions as Row[]) || [])[0];
      return {
        id: asset.id,
        approval_status: asset.approval_status,
        asset_type: asset.asset_type,
        thumbnail_path: safeThumbnailPath(version?.thumbnail_path),
        thumbnail_url: null,
        file_type: (version?.file_type as string) || null,
      };
    }),
  } as unknown as Task;
}

async function loadBoard(projectId: string, includeCompleted: boolean): Promise<BoardData> {
  const versions = { referencedTable: 'tasks.assets.versions' };
  let query = createClient()
    .from('sistema_columns')
    .select(BOARD_SELECT)
    .eq('project_id', projectId)
    .is('tasks.archived_at', null)
    .order('orden', { ascending: true })
    .order('version_number', { ...versions, ascending: false })
    .limit(1, versions);
  if (!includeCompleted) query = query.not('tasks.completed', 'is', true);

  const { data, error } = await query.abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw error;
  const rows = (data || []) as unknown as Row[];
  return {
    columns: rows.map((row) => {
      const column = { ...row };
      delete column.tasks;
      return column as unknown as Column;
    }),
    tasks: rows.flatMap((row) => ((row.tasks as Row[]) || []).map(toTask)),
  };
}

async function signThumbnails(tasks: Task[]) {
  const paths = pendingThumbnailPaths(tasks);
  if (paths.length === 0) return;
  const response = await fetch('/api/assets/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return;
  const body = await response.json();
  if (body?.urls && typeof body.urls === 'object') rememberSignedUrls(body.urls);
}

// El último estado de cada tablero vive mientras la pestaña esté abierta. La
// clave incluye al usuario: nadie ve lo que cargó otra sesión.
const stores = new Map<string, BoardStore>();

// Lo que guarda el tablero se avisa a la ficha y a las demás listas; el tablero
// ya lo tiene aplicado y no se escucha a sí mismo.
let publishing = false;
function announce(taskId: string, patch: TaskPatch) {
  publishing = true;
  try {
    publishTaskPatch(taskId, patch);
  } finally {
    publishing = false;
  }
}

function receivePatch(store: BoardStore, projectId: string, taskId: string, patch: TaskPatch) {
  const known = store.getData().tasks.some((task) => task.id === taskId);
  if (!known) {
    // Puede ser una tarea reabierta, o una que todavía se está cargando.
    const mayBelong = !store.lastLoadedAt || patch?.project_id === projectId || patch?.completed === false;
    if (patch && mayBelong && store.isVisible()) void store.refresh();
    return;
  }
  const fields = patch && { ...patch };
  // Los archivos de la ficha pueden traer el original o un video: la tarjeta los vuelve a leer.
  if (fields) delete fields.assets;
  store.applySaved((data) => ({ ...data, tasks: applyTaskPatchToList(data.tasks, taskId, fields) }));
  if (patch?.assets && store.isVisible()) void store.refresh();
}

function getStore(projectId: string, userId?: string) {
  const key = `${userId || ''}:${projectId}`;
  let store = stores.get(key);
  if (!store) {
    store = new BoardStore({
      load: (includeCompleted) => loadBoard(projectId, includeCompleted),
      signThumbnails,
      applyThumbnails: (tasks) => applyThumbnailUrls(tasks),
    });
    stores.set(key, store);
    const created = store;
    subscribeTaskPatches((taskId, patch) => {
      if (!publishing) receivePatch(created, projectId, taskId, patch);
    });
  }
  return store;
}

function withDeadline(updates: TaskUpdate): TaskUpdate {
  if (updates.deadline === undefined) return updates;
  return { ...updates, due_date: getDateKeyFromValue(updates.deadline) };
}

function createBoardActions(store: BoardStore, projectId: string, userId?: string) {
  const findTask = (id: string) => store.getData().tasks.find((task) => task.id === id);
  const lastOrder = (columnId: string) => store.getData().tasks
    .reduce((max, task) => (task.column_id === columnId ? Math.max(max, task.orden) : max), -1);

  const notifyMove = (task: Task, columnId: string) => {
    if (!userId || !task.assignee_id || task.assignee_id === userId) return;
    const column = store.getData().columns.find((item) => item.id === columnId);
    void sendNotification({
      userId: task.assignee_id,
      actorId: userId,
      type: 'status_change',
      title: `Tarea movida: ${task.titulo}`,
      content: `La tarea fue movida a la columna "${column?.nombre || 'Desconocida'}"`,
      link: `/sistema?taskId=${task.id}`,
      data: { taskId: task.id, projectId, oldColumnId: task.column_id, newColumnId: columnId },
    }).catch(() => undefined);
  };

  const updateColumn = (id: string, updates: Partial<Pick<Column, 'nombre' | 'wip_limit'>>) => {
    const before = store.getData().columns.find((column) => column.id === id);
    const patch = (values: Partial<Column>) => (data: BoardData): BoardData => ({
      ...data,
      columns: data.columns.map((column) => (column.id === id ? { ...column, ...values } : column)),
    });
    const keys = Object.keys(updates) as (keyof typeof updates)[];
    return store.write({
      key: `column:${id}`,
      apply: patch(updates),
      revert: patch(before ? Object.fromEntries(keys.map((key) => [key, before[key]])) : {}),
      commit: async () => {
        requireRows(
          await createClient().from('sistema_columns').update(updates).eq('id', id).select('id').abortSignal(writeSignal()),
          'La columna ya no existe o no tenés permiso para cambiarla.',
        );
      },
    });
  };

  return {
    createTask(columnId: string, titulo: string): Promise<WriteResult<void>> {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const orden = lastOrder(columnId) + 1;
      const draft: Task = {
        id, project_id: projectId, column_id: columnId, titulo, orden,
        descripcion: null, link: null, assignee_id: null, priority: 'P4', due_date: null, deadline: null,
        labels: [], completed: false, completed_at: null, task_type: null, estimated_hours: null,
        blocking_subtasks: false, type_metadata: null, parent_task_id: null, subtasks: [], assets: [],
        dependency_ids: [], created_at: now, updated_at: now,
      };
      return store.write({
        key: `task:${id}`,
        apply: (data) => ({ ...data, tasks: [...data.tasks, draft] }),
        revert: (data) => ({ ...data, tasks: data.tasks.filter((task) => task.id !== id) }),
        commit: async () => {
          requireRows(
            await createClient().from('sistema_tasks')
              .insert({ id, project_id: projectId, column_id: columnId, titulo, orden })
              .select('id').abortSignal(writeSignal()),
            'No tenés permiso para crear tareas en este proyecto.',
          );
        },
      });
    },

    async updateTask(id: string, changes: TaskUpdate): Promise<WriteResult<void>> {
      const updates = withDeadline(changes);
      if (updates.completed !== undefined) {
        updates.completed_at = updates.completed ? new Date().toISOString() : null;
      }
      const result = await store.write({
        key: `task:${id}`,
        ...taskPatch(store.getData(), id, updates as Partial<Task>),
        commit: async () => {
          requireRows(await createClient().from('sistema_tasks').update(updates).eq('id', id).select('id').abortSignal(writeSignal()));
        },
      });
      if (result.ok) announce(id, updates as Partial<Task>);
      return result;
    },

    /** Pasa la tarea al final de otra columna. */
    async moveTask(id: string, columnId: string): Promise<WriteResult<void>> {
      const task = findTask(id);
      const updates = { column_id: columnId, orden: lastOrder(columnId) + 1 };
      const result = await store.write({
        key: `task:${id}`,
        ...taskPatch(store.getData(), id, updates),
        commit: async () => {
          requireRows(await createClient().from('sistema_tasks').update(updates).eq('id', id).select('id').abortSignal(writeSignal()));
        },
      });
      if (result.ok) announce(id, updates);
      if (result.ok && task && task.column_id !== columnId) notifyMove(task, columnId);
      return result;
    },

    /** Ubica la tarea en un lugar exacto. `orderedIds` es el orden completo de la columna. */
    async placeTask(id: string, columnId: string, orderedIds: string[]): Promise<WriteResult<void>> {
      const task = findTask(id);
      const result = await store.write({
        key: `task:${id}`,
        ...taskPlacement(store.getData(), id, columnId, orderedIds),
        commit: async () => {
          const { error } = await createClient()
            .rpc('sistema_place_task', { p_task_id: id, p_column_id: columnId, p_task_ids: orderedIds })
            .abortSignal(writeSignal());
          if (error) throw error;
        },
      });
      if (result.ok) announce(id, { column_id: columnId, orden: orderedIds.indexOf(id) });
      if (result.ok && task && task.column_id !== columnId) notifyMove(task, columnId);
      return result;
    },

    async deleteTask(id: string): Promise<WriteResult<void>> {
      const removed = findTask(id);
      const result = await store.write({
        key: `task:${id}`,
        apply: (data) => ({ ...data, tasks: data.tasks.filter((task) => task.id !== id) }),
        revert: (data) => (removed && !data.tasks.some((task) => task.id === id)
          ? { ...data, tasks: [...data.tasks, removed] }
          : data),
        commit: async () => {
          requireRows(
            await createClient().from('sistema_tasks').delete().eq('id', id).select('id').abortSignal(writeSignal()),
            'La tarea ya no existe o no tenés permiso para eliminarla.',
          );
        },
      });
      if (result.ok) announce(id, null);
      return result;
    },

    duplicateTask(task: Task): Promise<WriteResult<void>> {
      return store.write({
        key: `task:${task.id}`,
        refreshAfter: true,
        commit: async () => {
          const supabase = createClient();
          // La tarjeta tiene datos resumidos: la copia sale de la fila completa.
          // No se copia la fecha de publicación ni lo ya publicado.
          const { data: source, error } = await supabase.from('sistema_tasks')
            .select(`project_id, column_id, titulo, descripcion, link, assignee_id, priority, due_date, deadline,
              labels, task_type, estimated_hours, blocking_subtasks, type_metadata, social_copy, parent_task_id`)
            .eq('id', task.id).abortSignal(writeSignal()).maybeSingle();
          if (error) throw error;
          if (!source) throw new Error('La tarea original ya no existe.');
          const metadata = source.type_metadata as Task['type_metadata'];
          if (metadata?.youtube) delete metadata.youtube.published_url;
          requireRows(
            await supabase.from('sistema_tasks').insert({
              ...source,
              type_metadata: metadata,
              titulo: `${source.titulo} (copia)`,
              orden: lastOrder(source.column_id) + 1,
              completed: false,
            }).select('id').abortSignal(writeSignal()),
            'No tenés permiso para crear tareas en este proyecto.',
          );
        },
      });
    },

    async countCompleted(): Promise<number> {
      const { count, error } = await createClient().from('sistema_tasks')
        .select('id', { count: 'exact', head: true })
        .eq('project_id', projectId).eq('completed', true).is('archived_at', null)
        .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
      if (error) throw error;
      return count || 0;
    },

    /** Saca del tablero las completadas. La marca de tiempo identifica la tanda para deshacerla. */
    archiveCompleted(): Promise<WriteResult<{ count: number; batch: string }>> {
      const batch = new Date().toISOString();
      return store.write({
        key: 'archive',
        refreshAfter: true,
        commit: async () => {
          const rows = requireRows(
            await createClient().from('sistema_tasks').update({ archived_at: batch })
              .eq('project_id', projectId).eq('completed', true).is('archived_at', null)
              .select('id').abortSignal(writeSignal()),
            'No quedaban tareas completadas o no tenés permiso para archivarlas.',
          );
          return { count: rows.length, batch };
        },
      });
    },

    undoArchive(batch: string): Promise<WriteResult<void>> {
      return store.write({
        key: 'archive',
        refreshAfter: true,
        commit: async () => {
          requireRows(
            await createClient().from('sistema_tasks').update({ archived_at: null })
              .eq('project_id', projectId).eq('archived_at', batch).select('id').abortSignal(writeSignal()),
            'Esas tareas ya no estaban archivadas.',
          );
        },
      });
    },

    async listArchived() {
      const { data, error } = await createClient().from('sistema_tasks')
        .select('id, titulo, completed_at, archived_at')
        .eq('project_id', projectId).not('archived_at', 'is', null)
        .order('archived_at', { ascending: false }).order('completed_at', { ascending: false })
        .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
      if (error) throw error;
      return (data || []) as { id: string; titulo: string; completed_at: string | null; archived_at: string }[];
    },

    restoreTask(id: string): Promise<WriteResult<void>> {
      return store.write({
        key: `task:${id}`,
        refreshAfter: true,
        commit: async () => {
          requireRows(
            await createClient().from('sistema_tasks').update({ archived_at: null }).eq('id', id)
              .select('id').abortSignal(writeSignal()),
            'La tarea ya no existe o no tenés permiso para recuperarla.',
          );
        },
      });
    },

    renameColumn: (id: string, nombre: string) => updateColumn(id, { nombre }),
    setColumnLimit: (id: string, wip_limit: number | null) => updateColumn(id, { wip_limit }),

    createColumn(nombre: string): Promise<WriteResult<void>> {
      const orden = store.getData().columns.reduce((max, column) => Math.max(max, column.orden), -1) + 1;
      return store.write({
        key: 'columns',
        refreshAfter: true,
        commit: async () => {
          requireRows(
            await createClient().from('sistema_columns').insert({ project_id: projectId, nombre, orden })
              .select('id').abortSignal(writeSignal()),
            'No tenés permiso para agregar columnas en este proyecto.',
          );
        },
      });
    },

    /** Elimina la columna solo si no arrastra tareas; si las hay, informa cuántas. */
    deleteColumn(id: string, moveCompletedTo?: string) {
      return store.write<{ deleted: boolean; open: number; completed: number }>({
        key: 'columns',
        refreshAfter: true,
        commit: async () => {
          const { data, error } = await createClient()
            .rpc('sistema_delete_empty_column', { p_column_id: id, p_move_completed_to: moveCompletedTo ?? null })
            .abortSignal(writeSignal());
          if (error) throw error;
          return data as { deleted: boolean; open: number; completed: number };
        },
      });
    },

    reorderColumns(columnIds: string[]): Promise<WriteResult<void>> {
      const before = new Map(store.getData().columns.map((column) => [column.id, column.orden]));
      const reorder = (orderOf: (id: string) => number | undefined) => (data: BoardData): BoardData => ({
        ...data,
        columns: data.columns.map((column) => {
          const orden = orderOf(column.id) ?? column.orden;
          return orden === column.orden ? column : { ...column, orden };
        }),
      });
      const save = (id: string, orden: number) => createClient().from('sistema_columns')
        .update({ orden }).eq('id', id).eq('project_id', projectId).select('id').abortSignal(writeSignal());
      return store.write({
        key: 'columns',
        apply: reorder((id) => columnIds.indexOf(id)),
        revert: reorder((id) => before.get(id)),
        commit: async () => {
          const changed = columnIds.map((id, orden) => ({ id, orden })).filter(({ id, orden }) => before.get(id) !== orden);
          const results = await Promise.all(changed.map(({ id, orden }) => save(id, orden)));
          const failed = results.find((result) => result.error || result.data?.length !== 1);
          if (!failed) return;
          // Pudo guardarse una parte: se intenta volver al orden anterior.
          await Promise.allSettled(changed.map(({ id }) => save(id, before.get(id) ?? 0)));
          throw failed.error ?? new Error('No tenés permiso para ordenar las columnas.');
        },
      });
    },
  };
}

export type BoardActions = ReturnType<typeof createBoardActions>;

const EMPTY_STORE = new BoardStore({
  load: async () => ({ columns: [], tasks: [] }),
  signThumbnails: async () => undefined,
  applyThumbnails: (tasks) => tasks,
});

/** Tablero de un proyecto: muestra al instante lo último que se vio y actualiza por detrás. */
export function useBoard(projectId?: string, options?: { userId?: string; includeCompleted?: boolean }) {
  const userId = options?.userId;
  const includeCompleted = options?.includeCompleted ?? false;
  const store = projectId ? getStore(projectId, userId) : EMPTY_STORE;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const actions = useMemo(() => createBoardActions(store, projectId || '', userId), [store, projectId, userId]);

  useEffect(() => {
    if (projectId) void store.open(includeCompleted);
  }, [store, projectId, includeCompleted]);

  useEffect(() => {
    if (!projectId) return;
    const refreshIfStale = () => {
      if (document.visibilityState === 'visible' && Date.now() - store.lastLoadedAt > STALE_AFTER_MS) {
        void store.refresh();
      }
    };
    document.addEventListener('visibilitychange', refreshIfStale);
    return () => document.removeEventListener('visibilitychange', refreshIfStale);
  }, [store, projectId]);

  // La ficha toma de acá los datos de la tarjeta y el orden para pasar de una a otra.
  useEffect(() => { rememberColumns(snapshot.columns); }, [snapshot.columns]);

  return { ...snapshot, actions, refresh: store.refresh };
}
