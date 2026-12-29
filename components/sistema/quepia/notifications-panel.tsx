"use client"

import { cn } from "@/lib/sistema/utils"
import type { SistemaNotification } from "@/lib/sistema/hooks/useNotifications"
import { Button, EmptyState, Loading, Modal } from "../ui"
import { LoadError } from "./load-error"

interface NotificationsPanelProps {
    isOpen: boolean
    onClose: () => void
    notifications: SistemaNotification[]
    loading: boolean
    error?: string | null
    onRetry: () => void
    unreadCount: number
    onMarkAsRead: (notificationId: string) => unknown
    onMarkAllAsRead: () => unknown
    onOpenSettings: () => void
    onNotificationClick: (notification: SistemaNotification) => void
}

function formatRelativeTime(dateIso: string) {
    const now = Date.now()
    const date = new Date(dateIso).getTime()
    const diffMs = date - now

    const minute = 60 * 1000
    const hour = 60 * minute
    const day = 24 * hour
    const week = 7 * day

    const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" })

    if (Math.abs(diffMs) < hour) return rtf.format(Math.round(diffMs / minute), "minute")
    if (Math.abs(diffMs) < day) return rtf.format(Math.round(diffMs / hour), "hour")
    if (Math.abs(diffMs) < week) return rtf.format(Math.round(diffMs / day), "day")
    return new Date(dateIso).toLocaleDateString("es-AR", { day: "2-digit", month: "short" })
}

export function NotificationsPanel({
    isOpen,
    onClose,
    notifications,
    loading,
    error,
    onRetry,
    unreadCount,
    onMarkAsRead,
    onMarkAllAsRead,
    onOpenSettings,
    onNotificationClick,
}: NotificationsPanelProps) {
    return (
        <Modal
            open={isOpen}
            title="Notificaciones"
            description={loading ? undefined : unreadCount > 0 ? `${unreadCount} sin leer` : error ? undefined : "Todo leído"}
            onClose={onClose}
            footer={
                <>
                    <Button variant="ghost" onClick={onOpenSettings} className="-ml-3 mr-auto" aria-label="Ajustes de notificaciones">Ajustes</Button>
                    <Button onClick={onMarkAllAsRead} disabled={unreadCount === 0}>Marcar todas como leídas</Button>
                </>
            }
        >
            {loading ? <Loading label="Cargando notificaciones" /> : (
                <>
                    {error && <LoadError message={error} onRetry={onRetry} />}
                    {!error && notifications.length === 0 && (
                        <EmptyState title="No tenés notificaciones" description="Las menciones, asignaciones y respuestas de clientes aparecen acá." />
                    )}
                    {notifications.length > 0 && (
                        <ul className="-mx-3 -my-2">
                            {notifications.map((notification) => (
                                <li key={notification.id} className="border-t border-sys-line first:border-t-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            // Se abre ya; la marca de leída va por detrás.
                                            if (!notification.read) void onMarkAsRead(notification.id)
                                            onNotificationClick(notification)
                                        }}
                                        className="flex w-full gap-2.5 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-sys-line/60 focus-visible:!outline-offset-[-2px]"
                                    >
                                        <span aria-hidden className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", !notification.read && "bg-sys-accent")} />
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-baseline justify-between gap-3">
                                                <span className={cn("text-[13px]", notification.read ? "text-sys-soft" : "font-semibold text-sys-strong")}>
                                                    {!notification.read && <span className="sr-only">Sin leer: </span>}
                                                    {notification.title}
                                                </span>
                                                <time dateTime={notification.created_at} className="shrink-0 text-[12px] tabular-nums text-sys-dim">
                                                    {formatRelativeTime(notification.created_at)}
                                                </time>
                                            </span>
                                            {notification.content && (
                                                <span className={cn("mt-0.5 line-clamp-2 text-[13px]", notification.read ? "text-sys-dim" : "text-sys-soft")}>{notification.content}</span>
                                            )}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </Modal>
    )
}
