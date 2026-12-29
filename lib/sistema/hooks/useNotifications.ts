'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/sistema/supabase/client'
import { useRefreshOnReturn } from './useRefreshOnReturn'

export interface SistemaNotification {
  id: string
  user_id: string
  actor_id: string | null
  type: 'mention' | 'assignment' | 'approval_request' | 'status_change' | 'comment' | 'system'
  title: string
  content: string | null
  link: string | null
  data: Record<string, unknown> | null
  read: boolean
  read_at: string | null
  created_at: string
}

interface UseNotificationsOptions {
  enabled?: boolean
  limit?: number
}

export function useNotifications(userId?: string, options?: UseNotificationsOptions) {
  const enabled = options?.enabled ?? true
  const limit = options?.limit ?? 30

  const [notifications, setNotifications] = useState<SistemaNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = useRef(0)

  const fetchNotifications = useCallback(async () => {
    const requestId = ++requestIdRef.current
    if (!enabled || !userId) {
      setNotifications([])
      setUnreadCount(0)
      setLoading(false)
      return
    }

    try {
      const supabase = createClient()
      const [list, unread] = await Promise.all([
        supabase
          .from('sistema_notifications')
          .select('id, user_id, actor_id, type, title, content, link, data, read, read_at, created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(limit),
        // El total sin leer se cuenta aparte: puede haber más de las que se listan.
        supabase
          .from('sistema_notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('read', false),
      ])

      if (list.error) throw list.error
      if (unread.error) throw unread.error
      // Si mientras tanto se marcó algo como leído, esta respuesta ya es vieja.
      if (requestId !== requestIdRef.current) return

      setNotifications((list.data || []) as SistemaNotification[])
      setUnreadCount(unread.count || 0)
      setError(null)
    } catch (err) {
      console.error('Error fetching notifications:', err)
      if (requestId === requestIdRef.current) setError('No se pudieron cargar las notificaciones.')
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [enabled, limit, userId])

  useEffect(() => {
    void fetchNotifications()
  }, [fetchNotifications])

  useRefreshOnReturn(() => void fetchNotifications(), { enabled: enabled && Boolean(userId) })

  const markAsRead = useCallback(async (notificationId: string): Promise<boolean> => {
    requestIdRef.current++
    setLoading(false)
    const now = new Date().toISOString()
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === notificationId ? { ...notification, read: true, read_at: now } : notification
      )
    )
    setUnreadCount((count) => Math.max(0, count - 1))

    const supabase = createClient()
    const { error: updateError } = await supabase
      .from('sistema_notifications')
      .update({ read: true, read_at: now })
      .eq('id', notificationId)

    if (updateError) {
      console.error('Error marking notification as read:', updateError)
      await fetchNotifications()
      return false
    }
    return true
  }, [fetchNotifications])

  const markAllAsRead = useCallback(async (): Promise<boolean> => {
    if (!userId) return false
    requestIdRef.current++
    setLoading(false)
    const now = new Date().toISOString()
    setNotifications((current) =>
      current.map((notification) =>
        notification.read ? notification : { ...notification, read: true, read_at: now }
      )
    )
    setUnreadCount(0)

    const supabase = createClient()
    const { error: updateError } = await supabase
      .from('sistema_notifications')
      .update({ read: true, read_at: now })
      .eq('user_id', userId)
      .eq('read', false)

    if (updateError) console.error('Error marking all notifications as read:', updateError)
    await fetchNotifications()
    return !updateError
  }, [fetchNotifications, userId])

  return {
    notifications,
    loading,
    error,
    unreadCount,
    refresh: fetchNotifications,
    markAsRead,
    markAllAsRead,
  }
}
