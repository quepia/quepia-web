"use client"

import { useState, useEffect, useCallback } from "react"
import { Loader2, X } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { cn } from "@/lib/sistema/utils"
import type { SistemaUser } from "@/types/sistema"
import { Button, IconButton, INPUT, Loading, Modal } from "../ui"
import { LoadError } from "./load-error"
import { UserAvatar } from "./user-avatar"

const ROLES = [
    { id: "admin", label: "Administrador" },
    { id: "member", label: "Miembro" },
    { id: "viewer", label: "Solo lectura" },
]

interface ProjectMemberWithUser {
    id: string
    project_id: string
    user_id: string
    role: "owner" | "admin" | "member" | "viewer"
    created_at: string
    user: SistemaUser
}

interface ProjectMembersModalProps {
    isOpen: boolean
    onClose: () => void
    projectId: string
    projectName: string
    currentUserId: string
    ownerId: string
}

export function ProjectMembersModal({
    isOpen,
    onClose,
    projectId,
    projectName,
    currentUserId,
    ownerId,
}: ProjectMembersModalProps) {
    const { toast } = useToast()
    const { confirm } = useConfirm()
    const [loadError, setLoadError] = useState(false)
    const [members, setMembers] = useState<ProjectMemberWithUser[]>([])
    const [allUsers, setAllUsers] = useState<SistemaUser[]>([])
    const [loading, setLoading] = useState(true)
    const [adding, setAdding] = useState(false)
    const [selectedUserId, setSelectedUserId] = useState("")
    const [selectedRole, setSelectedRole] = useState<"admin" | "member" | "viewer">("member")
    const [updatingIds, setUpdatingIds] = useState<Set<string>>(new Set())

    const fetchMembers = useCallback(async () => {
        try {
            const res = await fetch(`/api/sistema-data?type=project-members&projectId=${projectId}`)
            const result = await res.json()
            setLoadError(!res.ok)
            if (res.ok) {
                setMembers(result.data || [])
            }
        } catch (err) {
            setLoadError(true)
            console.error("Error fetching members:", err)
        } finally {
            setLoading(false)
        }
    }, [projectId])

    const fetchUsers = useCallback(async () => {
        try {
            const { createClient } = await import("@/lib/sistema/supabase/client")
            const supabase = createClient()
            const { data } = await supabase
                .from("sistema_users")
                .select("*")
                .order("nombre", { ascending: true })
            setAllUsers(data || [])
        } catch (err) {
            console.error("Error fetching users:", err)
        }
    }, [])

    useEffect(() => {
        if (isOpen) {
            setLoading(true)
            fetchMembers()
            fetchUsers()
        }
    }, [isOpen, fetchMembers, fetchUsers])

    const showError = (title: string, reason?: string) =>
        toast({ title, description: reason || "Revisá la conexión y probá de nuevo.", variant: "error" })

    const handleAddMember = async () => {
        if (!selectedUserId) return
        setAdding(true)
        try {
            const res = await fetch("/api/sistema-data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "add-project-member",
                    userId: currentUserId,
                    projectId,
                    targetUserId: selectedUserId,
                    memberRole: selectedRole,
                }),
            })
            const data = await res.json()
            if (!res.ok) {
                showError("No se agregó al proyecto", data.error)
            } else {
                setSelectedUserId("")
                await fetchMembers()
            }
        } catch {
            showError("No se agregó al proyecto")
        } finally {
            setAdding(false)
        }
    }

    const handleUpdateRole = async (memberId: string, newRole: string) => {
        setUpdatingIds((prev) => new Set(prev).add(memberId))
        try {
            const res = await fetch("/api/sistema-data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "update-project-member-role",
                    userId: currentUserId,
                    memberId,
                    memberRole: newRole,
                }),
            })
            if (res.ok) {
                await fetchMembers()
            } else {
                const data = await res.json()
                showError("No se cambió el rol", data.error)
            }
        } catch {
            showError("No se cambió el rol")
        } finally {
            setUpdatingIds((prev) => {
                const next = new Set(prev)
                next.delete(memberId)
                return next
            })
        }
    }

    const handleRemoveMember = async (memberId: string, name: string) => {
        const accepted = await confirm({ title: `¿Quitar a ${name} del proyecto?`, confirmText: "Quitar", tone: "danger" })
        if (!accepted) return
        setUpdatingIds((prev) => new Set(prev).add(memberId))
        try {
            const res = await fetch("/api/sistema-data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "remove-project-member",
                    userId: currentUserId,
                    memberId,
                }),
            })
            if (res.ok) {
                await fetchMembers()
            } else {
                const data = await res.json()
                showError("No se quitó del proyecto", data.error)
            }
        } catch {
            showError("No se quitó del proyecto")
        } finally {
            setUpdatingIds((prev) => {
                const next = new Set(prev)
                next.delete(memberId)
                return next
            })
        }
    }

    if (!isOpen) return null

    // Separate users by type
    const memberUserIds = new Set(members.map((m) => m.user_id))
    const globalAdmins = allUsers.filter(
        (u) => u.role === "admin" && u.id !== ownerId && !memberUserIds.has(u.id)
    )
    const availableUsers = allUsers.filter(
        (u) => !memberUserIds.has(u.id) && u.id !== ownerId && u.role !== "admin"
    )

    const ownerUser = allUsers.find((u) => u.id === ownerId)
    const adminMembers = members.filter((m) => m.user?.role === "admin" && m.user_id !== ownerId).map((m) => m.user)
    const projectMembers = members.filter((m) => m.user && m.user.role !== "admin" && m.user_id !== ownerId)
    const fullAccess = [...(ownerUser ? [ownerUser] : []), ...globalAdmins, ...adminMembers]

    const renderUser = (user: SistemaUser, action: React.ReactNode) => (
        <li key={user.id} className="flex min-h-12 items-center gap-3 py-2">
            <UserAvatar name={user.nombre} avatarUrl={user.avatar_url} size={28} fontSize={11} />
            <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-sys-strong" title={user.nombre}>
                    {user.nombre}{user.id === currentUserId && <span className="font-normal text-sys-dim"> (vos)</span>}
                </p>
                <p className="truncate text-[12px] text-sys-dim" title={user.email}>{user.email}</p>
            </div>
            {action}
        </li>
    )

    return (
        <Modal title="Miembros" description={projectName} onClose={onClose}>
            <div className="flex flex-wrap gap-2">
                <select
                    aria-label="Persona para agregar"
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className={cn(INPUT, "min-w-0 basis-full sm:flex-1 sm:basis-0")}
                >
                    <option value="">Elegí a quién agregar</option>
                    {availableUsers.map((u) => <option key={u.id} value={u.id}>{u.nombre} ({u.email})</option>)}
                </select>
                <select
                    aria-label="Rol en el proyecto"
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value as typeof selectedRole)}
                    className={cn(INPUT, "min-w-0 flex-1 sm:w-36 sm:flex-none")}
                >
                    {ROLES.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
                </select>
                <Button variant="primary" onClick={handleAddMember} disabled={!selectedUserId} loading={adding} className="h-auto min-h-8">Agregar</Button>
            </div>

            {loading ? <Loading label="Cargando miembros" /> : (
                <div className="mt-6 space-y-6">
                    {loadError && <LoadError message="No se pudieron cargar los miembros." onRetry={() => void fetchMembers()} />}
                    {!loadError && (
                        <section>
                            <h3 className="mb-1 text-[13px] font-semibold text-sys-strong">En este proyecto <span className="font-normal tabular-nums text-sys-dim">{projectMembers.length}</span></h3>
                            {projectMembers.length === 0
                                ? <p className="py-2 text-[13px] text-sys-dim">Todavía no agregaste a nadie. Quien agregues ve solo este proyecto.</p>
                                : (
                                    <ul className="divide-y divide-sys-line">
                                        {projectMembers.map((member) => renderUser(member.user, updatingIds.has(member.id)
                                            ? <Loader2 className="h-4 w-4 animate-spin text-sys-dim" aria-label="Guardando" />
                                            : (
                                                <div className="flex shrink-0 items-center gap-1">
                                                    <select
                                                        aria-label={`Rol de ${member.user.nombre}`}
                                                        value={member.role}
                                                        onChange={(e) => handleUpdateRole(member.id, e.target.value)}
                                                        className={cn(INPUT, "w-32 cursor-pointer px-2")}
                                                    >
                                                        {ROLES.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
                                                    </select>
                                                    <IconButton label={`Quitar a ${member.user.nombre}`} onClick={() => handleRemoveMember(member.id, member.user.nombre)} className="hover:text-sys-danger">
                                                        <X className="h-4 w-4" />
                                                    </IconButton>
                                                </div>
                                            )))}
                                    </ul>
                                )}
                        </section>
                    )}

                    {fullAccess.length > 0 && (
                        <section>
                            <h3 className="text-[13px] font-semibold text-sys-strong">Con acceso completo <span className="font-normal tabular-nums text-sys-dim">{fullAccess.length}</span></h3>
                            <p className="mb-1 mt-0.5 text-[12px] text-sys-dim">Los administradores del sistema entran a todos los proyectos.</p>
                            <ul className="divide-y divide-sys-line">
                                {fullAccess.map((user) => renderUser(user, (
                                    <span className="shrink-0 text-right text-[12px] text-sys-dim">
                                        {user.id !== ownerId ? "Administrador" : user.role === "admin" ? "Dueño y administrador" : "Dueño"}
                                    </span>
                                )))}
                            </ul>
                        </section>
                    )}
                </div>
            )}
        </Modal>
    )
}
