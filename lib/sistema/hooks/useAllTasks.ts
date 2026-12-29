'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { Task, CalendarEvent } from '@/types/sistema';
import { applyTaskPatchToList, rememberTasks, subscribeTaskPatches } from '@/lib/sistema/task-sync';

export interface TaskWithProject extends Task {
  project?: { id: string; nombre: string; color: string; logo_url?: string | null } | null;
  assignee?: { id: string; nombre: string; avatar_url: string | null } | null;
  column?: { id: string; nombre: string } | null;
}

type UseAllOptions = {
  enabled?: boolean;
  from?: string;
  to?: string;
};

type UseAllCalendarEventsOptions = UseAllOptions & {
  from?: string;
  to?: string;
};

export function useAllTasks(userId?: string, options?: UseAllOptions) {
  const enabled = options?.enabled ?? true;
  const from = options?.from;
  const to = options?.to;
  const [tasks, setTasks] = useState<TaskWithProject[]>([]);
  const [loading, setLoading] = useState(true);
  const initialLoadDone = useRef(false);

  useEffect(() => {
    initialLoadDone.current = false;
    if (!userId) {
      setTasks([]);
      setLoading(false);
    }
  }, [from, to, userId]);

  const fetchAllTasks = useCallback(async () => {
    if (!enabled || !userId) {
      setLoading(false);
      return;
    }

    try {
      if (!initialLoadDone.current) {
        setLoading(true);
      }
      const params = new URLSearchParams({ userId, type: 'tasks' });
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await fetch(`/api/sistema-data?${params.toString()}`);
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setTasks(result.data || []);
    } catch (err) {
      console.error('Error fetching all tasks:', err);
    } finally {
      setLoading(false);
      initialLoadDone.current = true;
    }
  }, [enabled, from, to, userId]);

  useEffect(() => {
    fetchAllTasks();
  }, [fetchAllTasks]);

  useEffect(() => subscribeTaskPatches((taskId, patch) => {
    setTasks((current) => applyTaskPatchToList(current, taskId, patch));
  }), []);
  useEffect(() => { rememberTasks(tasks); }, [tasks]);

  return { tasks, loading, refresh: fetchAllTasks };
}

export function useAllCalendarEvents(userId?: string, options?: UseAllCalendarEventsOptions) {
  const enabled = options?.enabled ?? true;
  const from = options?.from;
  const to = options?.to;
  const [events, setEvents] = useState<(CalendarEvent & { project?: { id: string; nombre: string; color: string; logo_url?: string | null } })[]>([]);
  const [loading, setLoading] = useState(true);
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
    } catch (err) {
      console.error('Error fetching all calendar events:', err);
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

  return { events, loading, refresh: fetchAllEvents };
}
