'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { applyTaskPatchToList, publishTaskPatch, rememberTasks, subscribeTaskPatches } from '@/lib/sistema/task-sync';
import { describeWriteError, writeTaskFields } from '@/lib/sistema/task-writes';
import type { Task, TaskUpdate, CalendarEvent } from '@/types/sistema';
import { useRefreshOnReturn } from './useRefreshOnReturn';

let updateToken = 0;

export interface TaskWithProject extends Task {
  project?: { id: string; nombre: string; color: string; logo_url?: string | null } | null;
  assignee?: { id: string; nombre: string; avatar_url: string | null } | null;
  column?: { id: string; nombre: string } | null;
}

type UseAllOptions = {
  enabled?: boolean;
};

type UseAllCalendarEventsOptions = UseAllOptions & {
  from?: string;
  to?: string;
};

/**
 * Todas las tareas visibles para el usuario. Se piden una sola vez y las
 * comparten todas las vistas: cambiar de sección no vuelve a esperar.
 */
export function useAllTasks(userId?: string, options?: UseAllOptions) {
  const enabled = options?.enabled ?? true;
  const [tasks, setTasks] = useState<TaskWithProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const inFlightRef = useRef(0);
  const pendingRef = useRef(new Map<string, { patch: Partial<TaskWithProject>; token: number }>());
  const tasksRef = useRef<TaskWithProject[]>([]);

  const commit = useCallback((next: TaskWithProject[]) => {
    tasksRef.current = next;
    setTasks(next);
  }, []);

  const fetchAllTasks = useCallback(async () => {
    if (!enabled || !userId) return;
    const requestId = ++requestIdRef.current;
    inFlightRef.current += 1;

    try {
      const params = new URLSearchParams({ userId, type: 'tasks' });
      const res = await fetch(`/api/sistema-data?${params.toString()}`);
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || `El servidor respondió ${res.status}.`);
      if (requestId !== requestIdRef.current) return;
      // Lo que todavía se está guardando gana sobre una respuesta más vieja.
      commit(((result.data || []) as TaskWithProject[]).map((task) => {
        const pending = pendingRef.current.get(task.id);
        return pending ? { ...task, ...pending.patch } : task;
      }));
      setError(null);
    } catch (err) {
      console.error('Error fetching all tasks:', err);
      if (requestId === requestIdRef.current) setError(describeWriteError(err));
    } finally {
      inFlightRef.current -= 1;
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [commit, enabled, userId]);

  useEffect(() => {
    void fetchAllTasks();
  }, [fetchAllTasks]);

  // Lo que se guarda desde la ficha o el tablero llega sin volver a pedir todo.
  useEffect(() => subscribeTaskPatches((taskId, patch) => {
    commit(applyTaskPatchToList(tasksRef.current, taskId, patch));
    // Una consulta que salió antes de guardar traería el valor viejo: se pide otra.
    if (inFlightRef.current > 0) void fetchAllTasks();
  }), [commit, fetchAllTasks]);
  useEffect(() => { rememberTasks(tasks); }, [tasks]);

  useRefreshOnReturn(() => void fetchAllTasks(), { enabled: enabled && Boolean(userId), intervalMs: 120_000 });

  /**
   * Cambia la tarea en pantalla al instante y la guarda. Si no se pudo, la deja
   * como estaba y devuelve el motivo.
   */
  const updateTask = useCallback(async (id: string, updates: TaskUpdate, view?: Partial<TaskWithProject>): Promise<string | null> => {
    const previous = tasksRef.current.find((task) => task.id === id);
    if (!previous) return 'La tarea ya no está en la lista.';

    const values: TaskUpdate = { ...updates };
    if (values.completed !== undefined) {
      values.completed_at = values.completed ? new Date().toISOString() : null;
    }
    const patch = { ...values, ...view } as Partial<TaskWithProject>;
    const token = ++updateToken;
    pendingRef.current.set(id, { patch: { ...pendingRef.current.get(id)?.patch, ...patch }, token });
    commit(tasksRef.current.map((task) => (task.id === id ? { ...task, ...patch } : task)));

    const settle = () => {
      if (pendingRef.current.get(id)?.token === token) pendingRef.current.delete(id);
    };

    const result = await writeTaskFields(id, values);
    const isLatest = pendingRef.current.get(id)?.token === token;
    settle();
    if (result.ok) {
      publishTaskPatch(id, { ...patch, updated_at: result.data.updated_at } as Partial<Task>);
      return null;
    }
    if (isLatest) commit(tasksRef.current.map((task) => (task.id === id ? previous : task)));
    else void fetchAllTasks();
    return result.error;
  }, [commit, fetchAllTasks]);

  return { tasks, loading, error, refresh: fetchAllTasks, updateTask };
}

export function useAllCalendarEvents(userId?: string, options?: UseAllCalendarEventsOptions) {
  const enabled = options?.enabled ?? true;
  const from = options?.from;
  const to = options?.to;
  const [events, setEvents] = useState<(CalendarEvent & { project?: { id: string; nombre: string; color: string; logo_url?: string | null } })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const initialLoadDone = useRef(false);
  const requestIdRef = useRef(0);

  useEffect(() => {
    requestIdRef.current += 1;
    initialLoadDone.current = false;
    if (!enabled || !userId) {
      if (!userId) {
        setEvents([]);
      }
      setLoading(false);
    }
  }, [enabled, from, to, userId]);

  const fetchAllEvents = useCallback(async () => {
    if (!enabled || !userId) {
      setLoading(false);
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    try {
      if (!initialLoadDone.current) {
        setLoading(true);
      }
      const params = new URLSearchParams({
        userId,
        type: 'events',
      });
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await fetch(`/api/sistema-data?${params.toString()}`);
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      if (requestId !== requestIdRef.current) return;
      setEvents(result.data || []);
      setError(null);
    } catch (err) {
      console.error('Error fetching all calendar events:', err);
      if (requestId === requestIdRef.current) setError(describeWriteError(err));
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        initialLoadDone.current = true;
      }
    }
  }, [enabled, from, to, userId]);

  useEffect(() => {
    fetchAllEvents();
  }, [fetchAllEvents]);

  useRefreshOnReturn(() => void fetchAllEvents(), { enabled: enabled && Boolean(userId), intervalMs: 120_000 });

  return { events, loading, error, refresh: fetchAllEvents };
}
