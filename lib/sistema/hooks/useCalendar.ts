'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import type {
  CalendarEvent,
  CalendarEventInsert,
  CalendarEventUpdate,
  ClientAccess,
  ClientAccessInsert,
  ClientAccessUpdate,
} from '@/types/sistema';

export function useCalendarEvents(projectId?: string) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEvents = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const supabase = createClient();

      const { data, error: fetchError } = await supabase
        .from('sistema_calendar_events')
        .select(`
          *,
          comments:sistema_calendar_comments(*)
        `)
        .eq('project_id', projectId)
        .order('fecha_inicio', { ascending: true });

      if (fetchError) throw fetchError;

      setEvents(data || []);
      setError(null);
    } catch (err) {
      console.error('Error fetching calendar events:', err);
      setError(err instanceof Error ? err.message : 'Error fetching events');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const createEvent = async (event: CalendarEventInsert): Promise<CalendarEvent | null> => {
    try {
      const supabase = createClient();
      const { data, error: insertError } = await supabase
        .from('sistema_calendar_events')
        .insert(event)
        .select()
        .single();

      if (insertError) throw insertError;

      await fetchEvents();
      return data;
    } catch (err) {
      console.error('Error creating event:', err);
      setError(err instanceof Error ? err.message : 'Error creating event');
      return null;
    }
  };

  const updateEvent = async (id: string, updates: CalendarEventUpdate): Promise<boolean> => {
    try {
      const supabase = createClient();
      const { error: updateError } = await supabase
        .from('sistema_calendar_events')
        .update(updates)
        .eq('id', id);

      if (updateError) throw updateError;

      await fetchEvents();
      return true;
    } catch (err) {
      console.error('Error updating event:', err);
      setError(err instanceof Error ? err.message : 'Error updating event');
      return false;
    }
  };

  const deleteEvent = async (id: string): Promise<boolean> => {
    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from('sistema_calendar_events')
        .delete()
        .eq('id', id);

      if (deleteError) throw deleteError;

      await fetchEvents();
      return true;
    } catch (err) {
      console.error('Error deleting event:', err);
      setError(err instanceof Error ? err.message : 'Error deleting event');
      return false;
    }
  };

  return {
    events,
    loading,
    error,
    refresh: fetchEvents,
    createEvent,
    updateEvent,
    deleteEvent,
  };
}

// Sin códigos de ingreso ni PIN: no hacen falta en el navegador del equipo.
const CLIENT_ACCESS_COLUMNS = 'id, project_id, email, nombre, access_token, can_view_calendar, can_view_tasks, can_comment, notify_asset_delivery, delivery_email, expires_at, last_accessed, created_at';

export function useClientAccess(projectId?: string) {
  const [clients, setClients] = useState<ClientAccess[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchClients = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const supabase = createClient();

      const { data, error: fetchError } = await supabase
        .from('sistema_client_access')
        .select(CLIENT_ACCESS_COLUMNS)
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });

      if (fetchError) throw fetchError;

      setClients((data || []) as ClientAccess[]);
      setError(null);
    } catch (err) {
      console.error('Error fetching client access:', err);
      setError(err instanceof Error ? err.message : 'Error fetching clients');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchClients();
  }, [fetchClients]);

  const failure = (err: unknown) => {
    console.error('Error saving client access:', err);
    const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : 'Probá de nuevo en un momento.';
    return { success: false as const, error: message };
  };
  const NOT_SAVED = 'El acceso ya no existe o no tenés permiso para cambiarlo.';

  const createClientAccess = async (client: ClientAccessInsert) => {
    const { data, error: insertError } = await createClient()
      .from('sistema_client_access')
      .insert(client)
      .select(CLIENT_ACCESS_COLUMNS)
      .single();
    if (insertError) return failure(insertError);
    setClients((prev) => [data as ClientAccess, ...prev]);
    return { success: true as const, error: undefined };
  };

  /** Se ve al instante y vuelve atrás si la base no lo guardó. */
  const updateClientAccess = async (id: string, updates: ClientAccessUpdate) => {
    const before = clients.find((client) => client.id === id);
    const apply = (patch: Partial<ClientAccess>) =>
      setClients((prev) => prev.map((client) => client.id === id ? { ...client, ...patch } : client));
    apply(updates);
    const { data, error: updateError } = await createClient()
      .from('sistema_client_access')
      .update(updates)
      .eq('id', id)
      .select('id')
      .maybeSingle();
    if (!updateError && data) return { success: true as const, error: undefined };
    if (before) apply(Object.fromEntries(Object.keys(updates).map((key) => [key, before[key as keyof ClientAccess]])));
    return failure(updateError || new Error(NOT_SAVED));
  };

  const deleteClientAccess = async (id: string) => {
    const { data, error: deleteError } = await createClient()
      .from('sistema_client_access')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();
    if (deleteError || !data) return failure(deleteError || new Error(NOT_SAVED));
    setClients((prev) => prev.filter((client) => client.id !== id));
    return { success: true as const, error: undefined };
  };

  const getShareableLink = (token: string): string => {
    const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
    return `${baseUrl}/cliente/${token}`;
  };

  return {
    clients,
    loading,
    error,
    refresh: fetchClients,
    createClientAccess,
    updateClientAccess,
    deleteClientAccess,
    getShareableLink,
  };
}

// Public function to get client data (no auth required)
export async function getPublicClientData(token: string) {
  try {
    const res = await fetch(`/api/client/data?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.error('Error fetching public client data:', err);
    return { error: 'Error fetching data' };
  }
}

export async function getPublicClientDataV2(sessionToken: string) {
  try {
    const res = await fetch(`/api/client/data?token=${encodeURIComponent(sessionToken)}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    return data;
  } catch (err) {
    console.error('Error fetching V2 client data:', err);
    return { error: 'Error fetching data or session expired' };
  }
}
