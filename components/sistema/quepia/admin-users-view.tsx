"use client"

import { useState } from "react"
import { Loader2, Plus } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import type { SistemaUser } from "@/types/sistema"
import { describeError, UserError } from "@/lib/sistema/describe-error"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { Button, EmptyState, Field, INPUT, Modal, Page, PageHeader, Segmented, Status, SURFACE } from "../ui"
import { Count, MAIN, RowMenu, SearchField, TABLE, TD, TH, TR } from "./admin-parts"
import { PanelDivider, PanelItem } from "./board-popover"
import { UserAvatar } from "./user-avatar"

const ROLES: { id: SistemaUser["role"]; label: string }[] = [
    { id: "user", label: "Miembro" },
    { id: "manager", label: "Manager" },
    { id: "admin", label: "Administrador" },
]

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
        <Page className="pb-24">
            <PageHeader
                title="Usuarios"
                description="Quién entra al sistema y qué puede hacer."
                actions={<Button variant="primary" onClick={() => setIsCreateModalOpen(true)}><Plus className="h-4 w-4" /> Agregar usuario</Button>}
            />

            <div className="mb-3 flex items-center gap-3">
                <SearchField value={searchTerm} onChange={setSearchTerm} label="Buscar por nombre o correo" />
                <Count shown={filteredUsers.length} total={users.length} unit={users.length === 1 ? "usuario" : "usuarios"} searching={!!searchTerm} />
            </div>

            <div className={SURFACE}>
                {filteredUsers.length === 0 ? <EmptyState title={searchTerm ? "Nadie coincide con la búsqueda" : "No hay usuarios para mostrar"} /> : (
                    <table className={TABLE}>
                        <thead>
                            <tr>
                                <th className={TH}>Usuario</th>
                                <th className={cn(TH, "hidden sm:table-cell")}>Rol</th>
                                <th className={cn(TH, "hidden sm:table-cell")}>Acceso</th>
                                <th className={cn(TH, "hidden text-right md:table-cell")}>Alta</th>
                                <th className={TH}><span className="sr-only">Acciones</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredUsers.map((user) => {
                                const isSelf = user.id === currentUserId
                                const changingAccess = authorizationIds.has(user.id)
                                const roleSelect = updatingIds.has(user.id) ? (
                                    <span role="status" className="flex h-8 items-center gap-2 text-[12px] text-sys-dim"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Cambiando…</span>
                                ) : (
                                    <select
                                        aria-label={`Rol de ${user.nombre}`}
                                        value={user.role || "user"}
                                        onChange={(e) => handleRoleChange(user, e.target.value as SistemaUser["role"])}
                                        disabled={isSelf}
                                        className={cn(INPUT, "w-36 cursor-pointer px-2 disabled:cursor-not-allowed")}
                                    >
                                        {ROLES.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
                                    </select>
                                )
                                const access = user.is_authorized ? (changingAccess ? <Status>Cambiando…</Status> : "Autorizado") : (
                                    <span className="flex items-center gap-3">
                                        <Status tone="warn">Sin acceso</Status>
                                        <Button onClick={() => handleAuthorizationChange(user, true)} loading={changingAccess}>Autorizar</Button>
                                    </span>
                                )
                                return (
                                    <tr key={user.id} className={TR}>
                                        <td className={cn(TD, MAIN)}>
                                            <div className="flex items-center gap-3">
                                                <UserAvatar name={user.nombre} avatarUrl={user.avatar_url} size={32} fontSize={12} className="self-start sm:self-center" />
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate font-medium text-sys-strong" title={user.nombre}>
                                                        {user.nombre}{isSelf && <span className="font-normal text-sys-dim"> (vos)</span>}
                                                    </p>
                                                    <p className="truncate text-[12px] text-sys-dim" title={user.email}>{user.email}</p>
                                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 sm:hidden">
                                                        {roleSelect}
                                                        {access}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className={cn(TD, "hidden sm:table-cell")}>{roleSelect}</td>
                                        <td className={cn(TD, "hidden whitespace-nowrap sm:table-cell")}><div className="flex min-w-44 items-center">{access}</div></td>
                                        <td className={cn(TD, "hidden text-right tabular-nums text-sys-dim md:table-cell")}>
                                            {new Date(user.created_at).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Cordoba" })}
                                        </td>
                                        <td className={cn(TD, "pl-0 align-top sm:align-middle")}>
                                            {!isSelf && (
                                                <RowMenu label={`Acciones de ${user.nombre}`}>
                                                    {(close) => (
                                                        <>
                                                            <PanelItem disabled={changingAccess} onClick={() => { close(); void handleAuthorizationChange(user, !user.is_authorized) }}>
                                                                {user.is_authorized ? "Bloquear acceso" : "Autorizar acceso"}
                                                            </PanelItem>
                                                            <PanelDivider />
                                                            <PanelItem danger onClick={() => { close(); void handleDeactivate(user) }}>Desactivar usuario</PanelItem>
                                                        </>
                                                    )}
                                                </RowMenu>
                                            )}
                                        </td>
                                    </tr>
                                )
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {isCreateModalOpen && (
                <Modal
                    title="Agregar usuario"
                    description="Si todavía no tiene cuenta, le llega una invitación por correo."
                    size="sm"
                    onClose={() => setIsCreateModalOpen(false)}
                    footer={
                        <>
                            <Button variant="ghost" onClick={() => setIsCreateModalOpen(false)}>Cancelar</Button>
                            <Button variant="primary" type="submit" form="new-user-form" disabled={!newName.trim() || !newEmail.trim()} loading={isCreating}>Agregar e invitar</Button>
                        </>
                    }
                >
                    <form id="new-user-form" onSubmit={(event) => { event.preventDefault(); void handleCreateUser() }} className="space-y-5">
                        <Field label="Nombre">
                            <input type="text" data-autofocus value={newName} onChange={(e) => setNewName(e.target.value)} className={INPUT} />
                        </Field>
                        <Field label="Correo">
                            <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="nombre@quepia.com" className={INPUT} />
                        </Field>
                        <div>
                            <p className="mb-1.5 text-[12px] text-sys-dim">Rol</p>
                            <Segmented label="Rol" items={ROLES} value={newRole} onChange={setNewRole} />
                            {newRole === "admin" && <p className="mt-1.5 text-[12px] text-sys-dim">Va a poder ver y cambiar la contabilidad, los usuarios y la web.</p>}
                        </div>
                    </form>
                </Modal>
            )}
        </Page>
    )
}
