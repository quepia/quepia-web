'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import { getDateKeyFromValue, toTaskDeadlineTimestamp } from '@/lib/sistema/task-deadlines';
import { prepareTaskThumbnails } from '@/lib/sistema/task-thumbnails';
import { applyRecentTaskPatches, applyTaskPatchToColumns, rememberColumns, subscribeTaskPatches } from '@/lib/sistema/task-sync';
import type {
  Task,
  TaskInsert,
  TaskUpdate,
  Column,
  ColumnWithTasks,
  Subtask,
  AssetType,
} from '@/types/sistema';
import { sendNotification, notifyTaskAssignment } from '@/lib/sistema/actions/notifications';

type ProjectTaskLoadResult = {
  columns: ColumnWithTasks[];
  error: string | null;
  startedAt: number;
  previews?: {
    urls: Promise<Record<string, string | null>>;
    hydrate: ReturnType<typeof prepareTaskThumbnails>['hydrate'];
  };
};

// React Strict Mode mounts effects twice in development. Share the in-flight
// project load so both mounts consume one Supabase/signing request chain.
const inFlightProjectTaskLoads = new Map<string, Promise<ProjectTaskLoadResult>>();

function normalizeTaskInsertDeadline(task: TaskInsert): TaskInsert {
  const deadline = task.deadline ?? toTaskDeadlineTimestamp(task.due_date);
  return {
    ...task,
    deadline,
    due_date: deadline ? getDateKeyFromValue(deadline) : task.due_date ?? null,
  };
}

function normalizeTaskUpdateDeadline(updates: TaskUpdate): TaskUpdate {
  if (updates.deadline !== undefined) {
    return {
      ...updates,
      due_date: updates.deadline ? getDateKeyFromValue(updates.deadline) : null,
    };
  }

  if (updates.due_date !== undefined) {
    return {
      ...updates,
      deadline: toTaskDeadlineTimestamp(updates.due_date),
    };
  }

  return updates;
}

export function useColumns(
  projectId?: string,
  options?: { fetchOnMount?: boolean; initialColumns?: Column[] },
) {
  const fetchOnMount = options?.fetchOnMount ?? true;
  const initialColumns = options?.initialColumns;
  const [columns, setColumns] = useState<Column[]>(initialColumns ?? []);
  const [loading, setLoading] = useState(true);
  const requestIdRef = useRef(0);
  const latestProjectIdRef = useRef<string | undefined>(projectId);

  const isStaleRequest = useCallback((requestId: number, targetProjectId?: string) => {
    return requestIdRef.current !== requestId || latestProjectIdRef.current !== targetProjectId;
  }, []);

  const fetchColumns = useCallback(async () => {
    const targetProjectId = projectId;
    const requestId = ++requestIdRef.current;

    if (!targetProjectId) {
      if (!isStaleRequest(requestId, targetProjectId)) {
        setColumns([]);
        setLoading(false);
      }
      return;
    }

    try {
      setLoading(true);
      const supabase = createClient();
      const { data, error } = await supabase
        .from('sistema_columns')
        .select('*')
        .eq('project_id', targetProjectId)
        .order('orden', { ascending: true });

      if (error) throw error;
      if (isStaleRequest(requestId, targetProjectId)) return;
      setColumns(data || []);
    } catch (err) {
      if (isStaleRequest(requestId, targetProjectId)) return;
      console.error('Error fetching columns:', err);
    } finally {
      if (isStaleRequest(requestId, targetProjectId)) return;
      setLoading(false);
    }
  }, [isStaleRequest, projectId]);

  useEffect(() => {
    latestProjectIdRef.current = projectId;
    setColumns(initialColumns ?? []);
    setLoading(fetchOnMount && Boolean(projectId));
    if (fetchOnMount) void fetchColumns();
  }, [fetchColumns, fetchOnMount, initialColumns, projectId]);

  const updateColumn = async (id: string, nombre: string): Promise<boolean> => {
    try {
      // Optimistic update
      setColumns(prev => prev.map(c => c.id === id ? { ...c, nombre } : c));

      const supabase = createClient();
      const { error } = await supabase
        .from('sistema_columns')
        .update({ nombre })
        .eq('id', id);

      if (error) {
        await fetchColumns(); // Revert on error
        throw error;
      }

      return true;
    } catch (err) {
      console.error('Error updating column:', err);
      return false;
    }
  };

  const updateColumnWipLimit = async (id: string, wipLimit: number | null): Promise<boolean> => {
    try {
      // Optimistic update
      setColumns(prev => prev.map(c => c.id === id ? { ...c, wip_limit: wipLimit } : c));

      const supabase = createClient();
      const { error } = await supabase
        .from('sistema_columns')
        .update({ wip_limit: wipLimit })
        .eq('id', id);

      if (error) {
        await fetchColumns(); // Revert on error
        throw error;
      }

      return true;
    } catch (err) {
      console.error('Error updating column WIP limit:', err);
      return false;
    }
  };

  const createColumn = async (nombre: string): Promise<Column | null> => {
    if (!projectId) return null;

    try {
      const supabase = createClient();
      const maxOrden = columns.length > 0 ? Math.max(...columns.map(c => c.orden)) : -1;

      const { data, error } = await supabase
        .from('sistema_columns')
        .insert({
          project_id: projectId,
          nombre,
          orden: maxOrden + 1,
        })
        .select()
        .single();

      if (error) throw error;

      // Optimistic: append new column
      if (data) {
        setColumns(prev => [...prev, data]);
      }
      return data;
    } catch (err) {
      console.error('Error creating column:', err);
      return null;
    }
  };

  const deleteColumn = async (id: string): Promise<boolean> => {
    try {
      // Optimistic: remove column
      setColumns(prev => prev.filter(c => c.id !== id));

      const supabase = createClient();
      const { error } = await supabase
        .from('sistema_columns')
        .delete()
        .eq('id', id);

      if (error) {
        await fetchColumns(); // Revert on error
        throw error;
      }

      return true;
    } catch (err) {
      console.error('Error deleting column:', err);
      return false;
    }
  };

  return {
    columns,
    loading,
    refresh: fetchColumns,
    updateColumn,
    updateColumnWipLimit,
    createColumn,
    deleteColumn,
  };
}

export function useTasks(projectId?: string, options?: { includeCompletedThumbnails?: boolean }) {
  const includeCompletedThumbnails = options?.includeCompletedThumbnails ?? false;
  const [columns, setColumns] = useState<ColumnWithTasks[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const initialLoadDone = useRef(false);
  const requestIdRef = useRef(0);
  const latestProjectIdRef = useRef<string | undefined>(projectId);
  const pendingCreateTasksRef = useRef(new Map<string, Promise<Task | null>>());

  const isStaleRequest = useCallback((requestId: number, targetProjectId?: string) => {
    return requestIdRef.current !== requestId || latestProjectIdRef.current !== targetProjectId;
  }, []);

  const getCreateTaskRequestKey = useCallback((task: TaskInsert) => {
    return JSON.stringify({
      project_id: task.project_id,
      column_id: task.column_id,
      titulo: task.titulo.trim().toLowerCase(),
      descripcion: task.descripcion ?? null,
      link: task.link ?? null,
      assignee_id: task.assignee_id ?? null,
      priority: task.priority ?? null,
      due_date: task.due_date ?? null,
      deadline: task.deadline ?? null,
      labels: task.labels ?? [],
      task_type: task.task_type ?? null,
      estimated_hours: task.estimated_hours ?? null,
      blocking_subtasks: task.blocking_subtasks ?? null,
      type_metadata: task.type_metadata ?? null,
      parent_task_id: task.parent_task_id ?? null,
    });
  }, []);

  // Core fetch function - only shows loading spinner on initial load
  const fetchTasks = useCallback(async (silent = false) => {
    const targetProjectId = projectId;
    const requestId = ++requestIdRef.current;

    if (!targetProjectId) {
      if (!isStaleRequest(requestId, targetProjectId)) {
        setColumns([]);
        setError(null);
        setLoading(false);
      }
      return;
    }

    const loadKey = `${targetProjectId}:${includeCompletedThumbnails ? 'all-thumbnails' : 'active-thumbnails'}`;
    const applyResult = (result: ProjectTaskLoadResult) => {
      if (isStaleRequest(requestId, targetProjectId)) return;
      // Lo que la ficha guardó durante esta lectura prevalece sobre ella.
      setColumns(applyRecentTaskPatches(result.columns, result.startedAt));
      setError(result.error);
      initialLoadDone.current = true;
      setLoading(false);
      const previews = result.previews;
      if (previews) {
        void previews.urls.then((urls) => {
          if (isStaleRequest(requestId, targetProjectId)) return;
          // Patch current state: never restore deleted tasks or undo edits made while signing.
          setColumns((current) => previews.hydrate(current, urls));
        });
      }
    };
    const existingLoad = inFlightProjectTaskLoads.get(loadKey);
    if (existingLoad) {
      applyResult(await existingLoad);
      return;
    }

    let completeSharedLoad!: (result: ProjectTaskLoadResult) => void;
    const sharedLoad = new Promise<ProjectTaskLoadResult>((resolve) => {
      completeSharedLoad = resolve;
    });
    inFlightProjectTaskLoads.set(loadKey, sharedLoad);

    const startedAt = Date.now();
    const loadSignal = AbortSignal.timeout(15_000);
    try {
      // Only show loading on initial load, not on refetches
      if (!silent && !initialLoadDone.current) {
        setLoading(true);
      }
      const supabase = createClient();

      // These datasets are independent; fetch them concurrently.
      const [
        { data: columnsData, error: columnsError },
        { data: tasksData, error: tasksError },
      ] = await Promise.all([
        supabase
          .from('sistema_columns')
          .select('*')
          .eq('project_id', targetProjectId)
          .order('orden', { ascending: true })
          .abortSignal(loadSignal),
        supabase
          .from('sistema_tasks')
          .select(`
            *,
            assignee:sistema_users(id, nombre, avatar_url),
            parent_task:sistema_tasks!parent_task_id(id, titulo),
            assets:sistema_assets(
              id,
              approval_status,
              asset_type,
              group_id,
              group_order,
              current_version,
              versions:sistema_asset_versions(id, version_number, thumbnail_path, thumbnail_url, storage_path, file_url)
            )
          `)
          .eq('project_id', targetProjectId)
          .order('orden', { ascending: true })
          .abortSignal(loadSignal),
      ]);

      if (columnsError) throw columnsError;
      if (tasksError) throw tasksError;

      // Fetch subtasks separately to avoid nested-relation inconsistencies in production.
      const taskIds = (tasksData || [])
        .map((task) => (typeof task?.id === 'string' ? task.id : null))
        .filter((id): id is string => Boolean(id));
      let subtasksByTaskId: Record<string, Subtask[]> = {};
      if (taskIds.length > 0) {
        const { data: subtasksData, error: subtasksError } = await supabase
          .from('sistema_subtasks')
          .select('id, task_id, titulo, completed, assignee_id, orden, created_at')
          .in('task_id', taskIds)
          .order('orden', { ascending: true })
          .abortSignal(loadSignal);

        if (subtasksError) throw subtasksError;

        subtasksByTaskId = (subtasksData || []).reduce<Record<string, Subtask[]>>((acc, row) => {
          const subtask = row as Subtask;
          if (!acc[subtask.task_id]) {
            acc[subtask.task_id] = [];
          }
          acc[subtask.task_id].push(subtask);
          return acc;
        }, {});
      }

      // Build thumbnail signing map for latest asset previews
      const thumbPaths: string[] = [];
      const tasksWithThumbs: Task[] = (tasksData || []).map((task) => {
        const taskRecord = (task || {}) as Record<string, unknown>;
        const taskAssets = Array.isArray(taskRecord.assets) ? (taskRecord.assets as Record<string, unknown>[]) : [];
        const taskId = typeof taskRecord.id === "string" ? taskRecord.id : null;
        const taskSubtasks = taskId ? subtasksByTaskId[taskId] || [] : [];
        const assets = taskAssets.map((asset) => {
          const versions = Array.isArray(asset.versions) ? (asset.versions as Record<string, unknown>[]) : [];
          const latest =
            versions.find((v) => v.version_number === asset.current_version) ||
            versions[0];
          const path =
            (latest && typeof latest.thumbnail_path === "string" ? latest.thumbnail_path : null) ||
            (latest && typeof latest.thumbnail_url === "string" ? latest.thumbnail_url : null) ||
            (latest && typeof latest.storage_path === "string" ? latest.storage_path : null) ||
            (latest && typeof latest.file_url === "string" ? latest.file_url : null);
          if (path && (!taskRecord.completed || includeCompletedThumbnails)) thumbPaths.push(path);
          return {
            id: typeof asset.id === "string" ? asset.id : "",
            approval_status: typeof asset.approval_status === "string" ? asset.approval_status : "pending",
            asset_type: asset.asset_type as AssetType,
            group_id: asset.group_id as string | null,
            group_order: asset.group_order as number,
            thumbnail_url: path || null,
          };
        });
        const subtasks = taskSubtasks
          .map((subtask: Subtask) => ({
            id: typeof subtask.id === "string" ? subtask.id : "",
            task_id: typeof subtask.task_id === "string" ? subtask.task_id : "",
            titulo: typeof subtask.titulo === "string" ? subtask.titulo : "",
            completed: Boolean(subtask.completed),
            assignee_id: typeof subtask.assignee_id === "string" ? subtask.assignee_id : null,
            orden: typeof subtask.orden === "number" && Number.isFinite(subtask.orden) ? subtask.orden : 0,
            created_at: typeof subtask.created_at === "string" ? subtask.created_at : new Date(0).toISOString(),
          }))
          .sort((a, b) => a.orden - b.orden);
        const typeMetadata = taskRecord.type_metadata;
        const youtube =
          typeMetadata && typeof typeMetadata === "object"
            ? (typeMetadata as Record<string, unknown>).youtube
            : null;
        let youtubeThumbPath: string | null = null;
        if (youtube && typeof youtube === "object") {
          const youtubeRecord = youtube as Record<string, unknown>;
          youtubeThumbPath =
            (typeof youtubeRecord.thumbnail_path === "string" ? youtubeRecord.thumbnail_path : null) ||
            (typeof youtubeRecord.thumbnail_url === "string" ? youtubeRecord.thumbnail_url : null);
        }
        if (youtubeThumbPath && (!taskRecord.completed || includeCompletedThumbnails)) {
          thumbPaths.push(youtubeThumbPath);
        }
        return { ...taskRecord, assets, subtasks } as Task;
      });

      const storageThumbPaths = Array.from(new Set(thumbPaths)).filter(
        (path) => !/^https?:\/\//i.test(path),
      );
      const prepared = prepareTaskThumbnails(tasksWithThumbs);
      // Publish useful content immediately. Signing is optional and must not hold up the board.
      const urls = (async (): Promise<Record<string, string | null>> => {
        if (storageThumbPaths.length === 0) return {};
        try {
          const res = await fetch("/api/assets/sign", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paths: storageThumbPaths }),
            signal: AbortSignal.timeout(8_000),
          });
          if (!res.ok) return {};
          const data = await res.json();
          return data?.urls && typeof data.urls === 'object' ? data.urls : {};
        } catch {
          // Unavailable previews leave placeholders; tasks stay usable.
          return {};
        }
      })();
      const columnsWithTasks: ColumnWithTasks[] = (columnsData || []).map((column: Column) => ({
        ...column,
        tasks: prepared.tasks.filter((task: Task) => task.column_id === column.id),
      }));
      const result = {
        columns: columnsWithTasks,
        error: null,
        startedAt,
        previews: { urls, hydrate: prepared.hydrate },
      };
      completeSharedLoad(result);
      applyResult(result);
    } catch (err) {
      const message = loadSignal.aborted
        ? 'La carga tardó demasiado. Volvé a intentarlo.'
        : err instanceof Error ? err.message : 'No se pudieron cargar las tareas.';
      completeSharedLoad({ columns: [], error: message, startedAt });
      // A retry must start a new request rather than reuse the failed result.
      if (inFlightProjectTaskLoads.get(loadKey) === sharedLoad) {
        inFlightProjectTaskLoads.delete(loadKey);
      }
      if (isStaleRequest(requestId, targetProjectId)) return;
      console.error('Error fetching tasks:', err);
      setError(message);
    } finally {
      // Share concurrent loads only. Reusing a completed snapshot can undo an
      // optimistic edit when its post-mutation refresh happens immediately.
      if (inFlightProjectTaskLoads.get(loadKey) === sharedLoad) {
        inFlightProjectTaskLoads.delete(loadKey);
      }
      if (isStaleRequest(requestId, targetProjectId)) return;
      setLoading(false);
    }
  }, [includeCompletedThumbnails, isStaleRequest, projectId]);

  // Background refresh - never shows loading spinner
  const silentRefresh = useCallback(() => {
    return fetchTasks(true);
  }, [fetchTasks]);

  useEffect(() => {
    latestProjectIdRef.current = projectId;
    initialLoadDone.current = false;
    setColumns([]);
    setError(null);
    setLoading(Boolean(projectId));
    void fetchTasks();
    return () => {
      // Invalidate background previews on project changes and unmounts.
      requestIdRef.current += 1;
    };
  }, [fetchTasks, projectId]);

  // La ficha de tarea publica lo que confirmó la base y toma de acá su primera vista.
  useEffect(() => subscribeTaskPatches((taskId, patch) => {
    setColumns((current) => applyTaskPatchToColumns(current, taskId, patch));
  }), []);
  useEffect(() => { rememberColumns(columns); }, [columns]);

  const createTask = async (task: TaskInsert): Promise<Task | null> => {
    const normalizedTask = normalizeTaskInsertDeadline(task);
    const requestKey = getCreateTaskRequestKey(normalizedTask);
    const existingRequest = pendingCreateTasksRef.current.get(requestKey);

    if (existingRequest) {
      return existingRequest;
    }

    const createTaskRequest = (async () => {
      try {
        const supabase = createClient();

        // Get the max orden for the column
        const { data: maxOrden } = await supabase
          .from('sistema_tasks')
          .select('orden')
          .eq('column_id', normalizedTask.column_id)
          .order('orden', { ascending: false })
          .limit(1)
          .single();

        const newOrden = (maxOrden?.orden || 0) + 1;

        const { data, error: insertError } = await supabase
          .from('sistema_tasks')
          .insert({ ...normalizedTask, orden: newOrden })
          .select(`
            *,
            assignee:sistema_users(id, nombre, avatar_url),
            parent_task:sistema_tasks!parent_task_id(id, titulo)
          `)
          .single();

        if (insertError) throw insertError;

        // Optimistic: add task to the correct column
        if (data) {
          setColumns(prev => prev.map(col =>
            col.id === normalizedTask.column_id
              ? { ...col, tasks: [...col.tasks, data] }
              : col
          ));
        }

        // Handle notification for assignee (fire and forget)
        if (data && data.assignee_id) {
          supabase.auth.getUser().then(({ data: { user } }) => {
            if (user) {
              notifyTaskAssignment({
                userId: data.assignee_id!,
                actorId: user.id,
                taskId: data.id,
                taskTitle: data.titulo,
                projectId: data.project_id,
                source: 'app',
              });
            }
          });
        }

        return data;
      } catch (err) {
        console.error('Error creating task:', err);
        setError(err instanceof Error ? err.message : 'Error creating task');
        await silentRefresh(); // Revert on error
        return null;
      } finally {
        pendingCreateTasksRef.current.delete(requestKey);
      }
    })();

    pendingCreateTasksRef.current.set(requestKey, createTaskRequest);

    return createTaskRequest;
  };

  const updateTask = async (id: string, updates: TaskUpdate): Promise<boolean> => {
    try {
      const updatesToApply = normalizeTaskUpdateDeadline(updates);

      // If marking as completed, set completed_at
      if (updatesToApply.completed === true) {
        updatesToApply.completed_at = new Date().toISOString();
      } else if (updatesToApply.completed === false) {
        updatesToApply.completed_at = null;
      }

      // Optimistic update: apply changes to local state immediately
      setColumns(prev => prev.map(col => ({
        ...col,
        tasks: col.tasks.map(t =>
          t.id === id ? { ...t, ...updatesToApply } : t
        ),
      })));

      const supabase = createClient();
      const { error: updateError } = await supabase
        .from('sistema_tasks')
        .update(updatesToApply)
        .eq('id', id);

      if (updateError) {
        await silentRefresh(); // Revert on error
        throw updateError;
      }

      // If assignee changed, we need the full task data with joined relations
      if (updatesToApply.assignee_id !== undefined) {
        await silentRefresh();
      }

      return true;
    } catch (err) {
      console.error('Error updating task:', err);
      setError(err instanceof Error ? err.message : 'Error updating task');
      return false;
    }
  };

  const deleteTask = async (id: string): Promise<boolean> => {
    // Save previous state for rollback
    const prevColumns = columns;

    try {
      // Optimistic: remove task from local state
      setColumns(prev => prev.map(col => ({
        ...col,
        tasks: col.tasks.filter(t => t.id !== id),
      })));

      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from('sistema_tasks')
        .delete()
        .eq('id', id);

      if (deleteError) {
        setColumns(prevColumns); // Revert on error
        throw deleteError;
      }

      return true;
    } catch (err) {
      console.error('Error deleting task:', err);
      setError(err instanceof Error ? err.message : 'Error deleting task');
      return false;
    }
  };

  const clearCompletedTasks = async (): Promise<number | null> => {
    if (!projectId) return 0;

    const completedTaskIds = columns
      .flatMap((column) => column.tasks)
      .filter((task) => task.completed)
      .map((task) => task.id);

    if (completedTaskIds.length === 0) return 0;

    const prevColumns = columns;

    try {
      // Optimistic: remove completed tasks from local state immediately
      setColumns((prev) =>
        prev.map((column) => ({
          ...column,
          tasks: column.tasks.filter((task) => !task.completed),
        }))
      );

      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from('sistema_tasks')
        .delete()
        .eq('project_id', projectId)
        .eq('completed', true);

      if (deleteError) {
        setColumns(prevColumns); // Revert on error
        throw deleteError;
      }

      return completedTaskIds.length;
    } catch (err) {
      console.error('Error clearing completed tasks:', err);
      setError(err instanceof Error ? err.message : 'Error clearing completed tasks');
      return null;
    }
  };

  const moveTask = async (
    taskId: string,
    newColumnId: string,
    newOrden: number
  ): Promise<boolean> => {
    // Save previous state for rollback
    const prevColumns = columns;

    try {
      // Optimistic: move task between columns locally
      let movedTaskData: Task | undefined;
      setColumns(prev => {
        const updated = prev.map(col => {
          const taskInCol = col.tasks.find(t => t.id === taskId);
          if (taskInCol) {
            movedTaskData = taskInCol;
            return { ...col, tasks: col.tasks.filter(t => t.id !== taskId) };
          }
          return col;
        });
        if (movedTaskData) {
          return updated.map(col =>
            col.id === newColumnId
              ? { ...col, tasks: [...col.tasks, { ...movedTaskData!, column_id: newColumnId, orden: newOrden }] }
              : col
          );
        }
        return updated;
      });

      const supabase = createClient();

      // Update task column and order
      const { data: movedTask, error: updateError } = await supabase
        .from('sistema_tasks')
        .update({ column_id: newColumnId, orden: newOrden })
        .eq('id', taskId)
        .select(`*, assignee:sistema_users(id), project:sistema_projects(nombre)`)
        .single();

      if (updateError) {
        setColumns(prevColumns); // Revert on error
        throw updateError;
      }

      // Notify assignee if not the current user (fire and forget)
      if (movedTask) {
        supabase.auth.getUser().then(async ({ data: { user } }) => {
          if (user && movedTask.assignee?.id && movedTask.assignee.id !== user.id) {
            const { data: newColumn } = await supabase
              .from('sistema_columns')
              .select('nombre')
              .eq('id', newColumnId)
              .single();

            sendNotification({
              userId: movedTask.assignee.id,
              actorId: user.id,
              type: 'status_change',
              title: `Tarea movida: ${movedTask.titulo}`,
              content: `La tarea fue movida a la columna "${newColumn?.nombre || 'Desconocida'}"`,
              link: `/sistema?taskId=${taskId}`,
              data: { taskId, projectId: movedTask.project_id, oldColumnId: movedTask.column_id, newColumnId }
            });
          }
        });
      }

      return true;
    } catch (err) {
      console.error('Error moving task:', err);
      setError(err instanceof Error ? err.message : 'Error moving task');
      return false;
    }
  };

  const reorderColumns = async (columnIds: string[]): Promise<boolean> => {
    if (!projectId || columnIds.length !== columns.length) return false;

    const currentIds = new Set(columns.map((column) => column.id));
    const hasEveryColumn = columnIds.every((id) => currentIds.has(id));
    if (!hasEveryColumn || new Set(columnIds).size !== columnIds.length) return false;

    const previousColumns = columns;
    const orderById = new Map(columnIds.map((id, index) => [id, index]));

    // Reflect the new position immediately while Supabase persists the order.
    setColumns((current) =>
      [...current]
        .map((column) => ({ ...column, orden: orderById.get(column.id) ?? column.orden }))
        .sort((a, b) => a.orden - b.orden)
    );

    try {
      const supabase = createClient();
      const results = await Promise.all(
        columnIds.map((id, index) =>
          supabase
            .from('sistema_columns')
            .update({ orden: index })
            .eq('id', id)
            .eq('project_id', projectId)
            .select('id')
        )
      );
      const failedUpdate = results.find(({ data, error }) => error || data?.length !== 1);

      if (failedUpdate) {
        // A multi-row reorder can partially succeed. Restore the prior order on a
        // best-effort basis before refreshing the source of truth.
        await Promise.all(
          previousColumns.map((column) =>
            supabase
              .from('sistema_columns')
              .update({ orden: column.orden })
              .eq('id', column.id)
              .eq('project_id', projectId)
          )
        );
        throw failedUpdate.error ?? new Error('No se pudo guardar el orden de las columnas');
      }

      return true;
    } catch (err) {
      console.error('Error reordering columns:', err);
      setColumns(previousColumns);
      await silentRefresh();
      return false;
    }
  };

  const reorderTasks = async (
    columnId: string,
    taskIds: string[]
  ): Promise<boolean> => {
    // Optimistic: reorder tasks in local state
    setColumns(prev => prev.map(col => {
      if (col.id !== columnId) return col;
      const taskMap = new Map(col.tasks.map(t => [t.id, t]));
      const reordered = taskIds
        .map((id, index) => {
          const t = taskMap.get(id);
          return t ? { ...t, orden: index, column_id: columnId } : null;
        })
        .filter(Boolean) as Task[];
      return { ...col, tasks: reordered };
    }));

    try {
      const supabase = createClient();

      // Update order for each task
      const updates = taskIds.map((id, index) =>
        supabase
          .from('sistema_tasks')
          .update({ orden: index, column_id: columnId })
          .eq('id', id)
      );

      await Promise.all(updates);
      return true;
    } catch (err) {
      console.error('Error reordering tasks:', err);
      setError(err instanceof Error ? err.message : 'Error reordering tasks');
      await silentRefresh(); // Revert on error
      return false;
    }
  };

  const duplicateTask = async (task: Task): Promise<Task | null> => {
    try {
      const supabase = createClient();

      // Get max orden for the column
      const { data: maxOrden } = await supabase
        .from('sistema_tasks')
        .select('orden')
        .eq('column_id', task.column_id)
        .order('orden', { ascending: false })
        .limit(1)
        .single();

      const newOrden = (maxOrden?.orden || 0) + 1;

      // Omit id, created_at, updated_at, completed_at
      const { id, created_at, updated_at, completed_at, ...taskData } = task;

      const { data, error: insertError } = await supabase
        .from('sistema_tasks')
        .insert({
          ...taskData,
          titulo: `${task.titulo} (Copia)`,
          orden: newOrden,
          completed: false
        })
        .select(`
          *,
          assignee:sistema_users(id, nombre, avatar_url),
          parent_task:sistema_tasks!parent_task_id(id, titulo)
        `)
        .single();

      if (insertError) throw insertError;

      // Optimistic: add duplicated task to the column
      if (data) {
        setColumns(prev => prev.map(col =>
          col.id === task.column_id
            ? { ...col, tasks: [...col.tasks, data] }
            : col
        ));
      }

      return data;
    } catch (err) {
      console.error('Error duplicating task:', err);
      setError(err instanceof Error ? err.message : 'Error duplicating task');
      return null;
    }
  };

  return {
    columns,
    loading,
    error,
    refresh: fetchTasks,
    silentRefresh,
    createTask,
    updateTask,
    deleteTask,
    clearCompletedTasks,
    moveTask,
    reorderColumns,
    reorderTasks,
    duplicateTask,
  };
}
