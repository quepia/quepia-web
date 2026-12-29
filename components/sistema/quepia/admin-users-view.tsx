"use client"

import { useState } from "react"
import { Loader2, Search, Shield, ShieldCheck, ShieldOff, Trash2 } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { SistemaUser } from "@/types/sistema"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { UserAvatar } from "./user-avatar"

const API_ERRORS: Record<string, string> = {
    Unauthorized: "Tu usuario no tiene permiso para hacer esto.",
    Forbidden: "Tu usuario no tiene permiso para hacer esto.",
    "Invalid role": "Ese rol no es válido.",
    "Invalid name or email": "Revisá el nombre y el correo.",
    "Failed to generate invite link": "No se pudo crear la invitación.",
    "Cannot revoke your own access": "No podés quitarte el acceso a vos.",
    "Cannot delete yourself": "No podés desactivar tu propio usuario.",
    "Active user not found": "Ese usuario ya no está activo.",
    "User not found": "Ese usuario ya no existe.",
}

async function postAdminAction(body: Record<string, unknown>): Promise<{ inviteSent?: boolean }> {
    const response = await fetch("/api/sistema-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    })
    const data = await response.json().catch(() => null)
    if (response.ok) return data ?? {}
    console.error("[usuarios]", body.action, response.status, data?.error)
    throw new UserError(API_ERRORS[data?.error] ?? "El servidor no pudo completar el cambio. Probá de nuevo.")
}

interface AdminUsersViewProps {
    users: SistemaUser[]
    currentUserId?: string
    onRefresh: () => void
}

export function AdminUsersView({ users, currentUserId, onRefresh }: AdminUsersViewProps) {
    const { toast } = useToast()
    const { confirm } = useConfirm()
    const [searchTerm, setSearchTerm] = useState("")
    const [updatingIds, setUpdatingIds] = useState<Set<string>>(new Set())
    const [authorizationIds, setAuthorizationIds] = useState<Set<string>>(new Set())
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
    const [newName, setNewName] = useState("")
    const [newEmail, setNewEmail] = useState("")
    const [newRole, setNewRole] = useState<'admin' | 'user' | 'manager'>("user")
    const [isCreating, setIsCreating] = useState(false)

    const filteredUsers = users.filter(user =>
        user.nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
        user.email.toLowerCase().includes(searchTerm.toLowerCase())
    )

    const showError = (title: string, err: unknown) => {
        toast({ title, description: describeError(err), variant: "error" })
    }

    const handleRoleChange = async (user: SistemaUser, newRole: SistemaUser["role"]) => {
        if (!currentUserId || user.id === currentUserId) return
        if (newRole === "admin") {
            const accepted = await confirm({
                title: `¿Hacer administrador a ${user.nombre}?`,
                description: "Va a poder ver y cambiar la contabilidad, los usuarios y la web.",
                confirmText: "Hacer administrador",
            })
            if (!accepted) return
        }

        setUpdatingIds(prev => new Set(prev).add(user.id))
        try {
            await postAdminAction({ action: "update-role", userId: currentUserId, targetUserId: user.id, newRole })
            toast({ title: `Cambió el rol de ${user.nombre}`, variant: "success" })
            onRefresh()
        } catch (err) {
            showError("No se cambió el rol", err)
        } finally {
            setUpdatingIds(prev => {
                const next = new Set(prev)
                next.delete(user.id)
                return next
            })
        }
    }

    const handleCreateUser = async () => {
        if (!newName.trim() || !newEmail.trim() || !currentUserId) return

        setIsCreating(true)
        try {
            const { inviteSent } = await postAdminAction({
                action: "create-user",
                userId: currentUserId,
                email: newEmail.trim(),
                nombre: newName.trim(),
                role: newRole,
            })
            toast(inviteSent === false
                ? { title: "Usuario agregado, pero la invitación no salió", description: `Avisale a ${newEmail.trim()} por otro medio.`, variant: "warning" }
                : { title: "Usuario agregado", description: inviteSent ? `Le mandamos la invitación a ${newEmail.trim()}.` : "Ya tenía cuenta: puede entrar al sistema.", variant: "success" })
            setIsCreateModalOpen(false)
            setNewName("")
            setNewEmail("")
            setNewRole("user")
            onRefresh()
        } catch (err) {
            showError("No se agregó el usuario", err)
        } finally {
            setIsCreating(false)
        }
    }

    const handleAuthorizationChange = async (user: SistemaUser, authorized: boolean) => {
        if (!currentUserId || (user.id === currentUserId && !authorized)) return
        if (!authorized) {
            const accepted = await confirm({
                title: `¿Bloquear a ${user.nombre}?`,
                description: "Deja de poder entrar al sistema. Podés volver a autorizar el acceso cuando quieras.",
                confirmText: "Bloquear",
                tone: "danger",
            })
            if (!accepted) return
        }

        setAuthorizationIds(prev => new Set(prev).add(user.id))
        try {
            await postAdminAction({ action: "set-user-authorization", targetUserId: user.id, authorized })
            toast({ title: authorized ? `${user.nombre} ya puede entrar` : `${user.nombre} ya no puede entrar`, variant: "success" })
            onRefresh()
        } catch (err) {
            showError("No se cambió el acceso", err)
        } finally {
            setAuthorizationIds(prev => {
                const next = new Set(prev)
                next.delete(user.id)
                return next
            })
        }
    }

    const handleDeactivate = async (user: SistemaUser) => {
        if (!currentUserId) return
        const accepted = await confirm({
            title: `¿Desactivar a ${user.nombre}?`,
            description: "Pierde el acceso. Sus proyectos y registros quedan en el sistema.",
            confirmText: "Desactivar",
            tone: "danger",
        })
        if (!accepted) return
        try {
            await postAdminAction({ action: "delete-user", userId: currentUserId, targetUserId: user.id })
            toast({ title: `${user.nombre} quedó sin acceso`, variant: "success" })
            onRefresh()
        } catch (err) {
            showError("No se desactivó el usuario", err)
        }
    }

    return (
        <div className="flex-1 flex flex-col h-full bg-[#0a0a0a] text-white">
            {/* Header */}
            <div className="p-4 sm:p-6 border-b border-white/[0.06]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-quepia-purple/20 rounded-lg">
                            <Shield className="h-6 w-6 text-quepia-purple" />
                        </div>
                        <div>
                            <h1 className="text-xl sm:text-2xl font-bold">Gestión de Usuarios</h1>
                            <p className="text-white/40 text-sm">Administra los roles y permisos del equipo</p>
                        </div>
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 w-full sm:w-auto">
                        <div className="relative w-full sm:w-auto">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                            <input
                                type="text"
                                placeholder="Buscar usuarios..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="pl-9 pr-4 py-2 bg-white/[0.05] border border-white/[0.1] rounded-lg text-sm text-white focus:outline-none focus:border-quepia-purple/50 transition-colors w-full sm:w-64"
                            />
                        </div>
                        <button
                            onClick={() => setIsCreateModalOpen(true)}
                            className="bg-quepia-purple hover:bg-quepia-purple/80 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors w-full sm:w-auto"
                        >
                            Agregar Usuario
                        </button>
                    </div>
                </div>
            </div>

            {/* Table */}
            <div className="flex-1 overflow-auto p-4 sm:p-6">
                <div className="rounded-xl border border-white/[0.06] overflow-x-auto">
                    <table className="w-full min-w-[960px] text-left text-sm">
                        <thead className="bg-white/[0.02] border-b border-white/[0.06]">
                            <tr>
                                <th className="px-6 py-4 font-medium text-white/40">Usuario</th>
                                <th className="px-6 py-4 font-medium text-white/40">Email</th>
                                <th className="px-6 py-4 font-medium text-white/40">Rol</th>
                                <th className="px-6 py-4 font-medium text-white/40">Acceso</th>
                                <th className="px-6 py-4 font-medium text-white/40">Fecha de Registro</th>
                                <th className="px-6 py-4 font-medium text-white/40"><span className="sr-only">Acciones</span></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                            {filteredUsers.map((user) => (
                                <tr key={user.id} className="hover:bg-white/[0.02] transition-colors">
                                    <td className="px-6 py-4">
                                        <div className="flex items-center gap-3">
                                            <UserAvatar
                                                name={user.nombre}
                                                avatarUrl={user.avatar_url}
                                                size={32}
                                                fontSize={12}
                                                fallbackClassName="bg-gradient-to-br from-gray-700 to-gray-600"
                                            />
                                            <span className="font-medium text-white/90">{user.nombre}</span>
                                            {user.id === currentUserId && (
                                                <span className="text-[10px] bg-white/[0.1] px-2 py-0.5 rounded-full text-white/50">Vos</span>
                                            )}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4 text-white/60">{user.email}</td>
                                    <td className="px-6 py-4">
                                        <div className="flex items-center gap-2">
                                            {updatingIds.has(user.id) ? (
                                                <Loader2 className="h-4 w-4 animate-spin text-white/40" />
                                            ) : (
                                                <select
                                                    value={user.role || 'user'}
                                                    onChange={(e) => handleRoleChange(user, e.target.value as SistemaUser['role'])}
                                                    disabled={user.id === currentUserId}
                                                    className={cn(
                                                        "bg-transparent border border-white/[0.1] rounded px-2 py-1 outline-none text-xs font-medium transition-colors cursor-pointer",
                                                        user.role === 'admin'
                                                            ? "text-quepia-purple border-quepia-purple/30 bg-quepia-purple/5"
                                                            : "text-white/60 hover:text-white hover:border-white/20"
                                                    )}
                                                >
                                                    <option value="user" className="bg-[#1a1a1a] text-white">Miembro</option>
                                                    <option value="admin" className="bg-[#1a1a1a] text-quepia-purple">Admin</option>
                                                    <option value="manager" className="bg-[#1a1a1a] text-quepia-cyan">Manager</option>
                                                </select>
                                            )}
                                        </div>
                                    </td>
                                    <td className="px-6 py-4">
                                        <span className={cn(
                                            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
                                            user.is_authorized
                                                ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-300"
                                                : "border-amber-300/20 bg-amber-300/10 text-amber-200",
                                        )}>
                                            {user.is_authorized ? (
                                                <ShieldCheck className="h-3.5 w-3.5" />
                                            ) : (
                                                <ShieldOff className="h-3.5 w-3.5" />
                                            )}
                                            {user.is_authorized ? "Autorizado" : "Sin acceso"}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 text-white/40 tabular-nums">
                                        {new Date(user.created_at).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Cordoba" })}
                                    </td>
                                    <td className="px-6 py-4 text-right">
                                        <div className="flex items-center justify-end gap-1">
                                            <button
                                                type="button"
                                                onClick={() => handleAuthorizationChange(user, !user.is_authorized)}
                                                disabled={authorizationIds.has(user.id) || (user.id === currentUserId && user.is_authorized)}
                                                title={user.is_authorized ? "Revocar acceso" : "Autorizar acceso"}
                                                className={cn(
                                                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-35",
                                                    user.is_authorized
                                                        ? "text-amber-200 hover:bg-amber-300/10"
                                                        : "bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20",
                                                )}
                                            >
                                                {authorizationIds.has(user.id) ? (
                                                    <Loader2 className="h-4 w-4 animate-spin" />
                                                ) : user.is_authorized ? (
                                                    <ShieldOff className="h-4 w-4" />
                                                ) : (
                                                    <ShieldCheck className="h-4 w-4" />
                                                )}
                                                {user.is_authorized ? "Bloquear" : "Autorizar"}
                                            </button>
                                            {user.id !== currentUserId && (
                                                <button
                                                    onClick={() => handleDeactivate(user)}
                                                    title="Desactivar usuario"
                                                    className="p-2 text-white/40 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Create User Modal */}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
                    <div
                        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                        onClick={() => setIsCreateModalOpen(false)}
                    />
                    <div className="relative bg-[#1a1a1a] w-full h-[100svh] sm:h-auto sm:max-w-md p-4 sm:p-6 border-0 sm:border sm:border-white/10 rounded-t-2xl sm:rounded-xl shadow-2xl">
                        <h2 className="text-xl font-bold text-white mb-6">Agregar Usuario</h2>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Nombre
                                </label>
                                <input
                                    type="text"
                                    value={newName}
                                    onChange={(e) => setNewName(e.target.value)}
                                    placeholder="Ej: Juan Pérez"
                                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-quepia-purple transition-colors"
                                />
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Email
                                </label>
                                <input
                                    type="email"
                                    value={newEmail}
                                    onChange={(e) => setNewEmail(e.target.value)}
                                    placeholder="ejemplo@quepia.com"
                                    className="w-full px-4 py-3 bg-white/5 border border-white/10 rounded-lg text-white placeholder:text-white/40 outline-none focus:border-quepia-purple transition-colors"
                                />
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-white/80 mb-2">
                                    Rol Inicial
                                </label>
                                <div className="flex gap-2">
                                    {(['user', 'manager', 'admin'] as const).map((role) => (
                                        <button
                                            key={role}
                                            onClick={() => setNewRole(role)}
                                            className={cn(
                                                "flex-1 px-3 py-2 rounded-lg text-sm border transition-colors capitalize",
                                                newRole === role
                                                    ? "bg-quepia-purple/20 border-quepia-purple text-quepia-purple"
                                                    : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                                            )}
                                        >
                                            {role === 'user' ? 'Miembro' : role === 'manager' ? 'Manager' : 'Admin'}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <button
                                onClick={handleCreateUser}
                                disabled={!newName.trim() || !newEmail.trim() || isCreating}
                                className="w-full mt-2 px-4 py-3 bg-quepia-purple text-white font-medium rounded-lg hover:bg-quepia-purple/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                            >
                                {isCreating ? (
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                ) : (
                                    "Crear e Invitar"
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
