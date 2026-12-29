"use client"

import { useEffect, useRef, useState } from "react"
import {
    Users,
    MoreHorizontal,
    Search,
    UserCircle,
    FileText,
    Menu,
    Sun,
    Moon,
    BookOpen,
    Bell,
    Settings,
    type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"

interface TopHeaderProps {
    /** Dónde estás: la sección, o el proyecto y su pestaña. */
    breadcrumb: string[]
    onOpenHome: () => void
    onOpenProject?: () => void
    onOpenClientProfile?: () => void
    onOpenBriefing?: () => void
    onOpenDocs: () => void
    onOpenSearch: () => void
    onOpenShare?: () => void
    onOpenNotifications: () => void
    onOpenSettings: () => void
    onMenuClick: () => void
    theme?: "light" | "dark"
    onToggleTheme: () => void
    unreadNotifications?: number
}

interface HeaderAction {
    label: string
    icon: LucideIcon
    onClick: () => void
}

function UnreadBadge({ count }: { count: number }) {
    if (count === 0) return null
    return (
        <span className="pointer-events-none absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-sys-accent px-1 text-[10px] font-semibold text-sys-on">
            {count > 99 ? "99+" : count}
        </span>
    )
}

export function TopHeader({
    breadcrumb,
    onOpenHome,
    onOpenProject,
    onOpenClientProfile,
    onOpenBriefing,
    onOpenDocs,
    onOpenSearch,
    onOpenShare,
    onOpenNotifications,
    onOpenSettings,
    onMenuClick,
    theme = "dark",
    onToggleTheme,
    unreadNotifications = 0,
}: TopHeaderProps) {
    const [menuOpen, setMenuOpen] = useState(false)
    const menuRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
        if (!menuOpen) return

        const handleOutside = (event: MouseEvent) => {
            if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
        }
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === "Escape") setMenuOpen(false)
        }

        document.addEventListener("mousedown", handleOutside)
        document.addEventListener("keydown", handleEscape)
        return () => {
            document.removeEventListener("mousedown", handleOutside)
            document.removeEventListener("keydown", handleEscape)
        }
    }, [menuOpen])

    const projectActions: HeaderAction[] = [
        ...(onOpenBriefing ? [{ label: "Brief", icon: FileText, onClick: onOpenBriefing }] : []),
        ...(onOpenClientProfile ? [{ label: "Cliente", icon: UserCircle, onClick: onOpenClientProfile }] : []),
        ...(onOpenShare ? [{ label: "Miembros", icon: Users, onClick: onOpenShare }] : []),
    ]
    const generalActions: HeaderAction[] = [
        { label: "Ayuda", icon: BookOpen, onClick: onOpenDocs },
        { label: theme === "light" ? "Modo oscuro" : "Modo claro", icon: theme === "light" ? Moon : Sun, onClick: onToggleTheme },
        { label: "Ajustes", icon: Settings, onClick: onOpenSettings },
    ]

    const iconButtonClass =
        "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-md md:h-8 md:w-8 text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong"

    const renderMenuItem = (action: HeaderAction, className?: string) => (
        <button
            key={action.label}
            role="menuitem"
            onClick={() => {
                setMenuOpen(false)
                action.onClick()
            }}
            className={cn("flex min-h-10 w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-[13px] text-sys-soft md:min-h-8 transition-colors hover:bg-sys-line/60", className)}
        >
            <action.icon className="h-4 w-4" />
            {action.label}
        </button>
    )

    return (
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-sys-line bg-[#0a0a0a] px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-1">
                <button onClick={onMenuClick} className={cn(iconButtonClass, "md:hidden")} aria-label="Abrir menú">
                    <Menu className="h-5 w-5" />
                </button>

                <nav aria-label="Ubicación" className="flex min-w-0 items-center gap-1 text-[13px]">
                    <button onClick={onOpenHome} className="hidden shrink-0 rounded px-1 text-sys-dim transition-colors hover:text-sys-soft sm:block">
                        Quepia
                    </button>
                    {breadcrumb.map((item, index) => {
                        const isLast = index === breadcrumb.length - 1
                        return (
                            <span key={`${index}-${item}`} className="flex min-w-0 items-center gap-1">
                                <span aria-hidden className={cn("text-sys-dim", index === 0 && "hidden sm:inline")}>/</span>
                                {isLast ? (
                                    <span aria-current="page" className="truncate px-1 font-medium text-sys-strong">{item}</span>
                                ) : (
                                    <button onClick={onOpenProject} className="truncate rounded px-1 text-sys-dim transition-colors hover:text-sys-soft">
                                        {item}
                                    </button>
                                )}
                            </span>
                        )
                    })}
                </nav>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
                {projectActions.map((action) => (
                    <button
                        key={action.label}
                        onClick={action.onClick}
                        className="hidden h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] text-sys-soft transition-colors hover:bg-sys-line/60 hover:text-sys-strong lg:flex"
                    >
                        <action.icon className="h-4 w-4" />
                        {action.label}
                    </button>
                ))}
                <button onClick={onOpenSearch} className={iconButtonClass} title="Buscar" aria-label="Buscar">
                    <Search className="h-4 w-4" />
                </button>
                <button
                    onClick={onOpenNotifications}
                    className={iconButtonClass}
                    title="Notificaciones"
                    aria-label={unreadNotifications > 0 ? `Notificaciones, ${unreadNotifications} sin leer` : "Notificaciones"}
                >
                    <Bell className="h-4 w-4" />
                    <UnreadBadge count={unreadNotifications} />
                </button>

                <div className="relative" ref={menuRef}>
                    <button
                        onClick={() => setMenuOpen((open) => !open)}
                        className={iconButtonClass}
                        title="Más opciones"
                        aria-label="Más opciones"
                        aria-expanded={menuOpen}
                        aria-haspopup="menu"
                    >
                        <MoreHorizontal className="h-4 w-4" />
                    </button>
                    {menuOpen && (
                        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-52 rounded-lg border border-sys-line bg-sys-panel p-1 shadow-xl">
                            {projectActions.map((action) => renderMenuItem(action, "lg:hidden"))}
                            {generalActions.map((action) => renderMenuItem(action))}
                        </div>
                    )}
                </div>
            </div>
        </header>
    )
}
