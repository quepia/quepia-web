"use server"

import { requireProjectAccess, requireSistemaUser } from "@/lib/sistema/auth/require-user"
import { createAdminClient } from "@/lib/sistema/supabase/admin"

export interface ProjectDecision {
    id: string
    assetName: string
    status: "approved_final" | "changes_requested"
    author: string
    note: string | null
    version: number | null
    createdAt: string
}

/** Últimas aprobaciones y pedidos de cambios del proyecto, del cliente y del equipo. */
export async function getProjectDecisions(projectId: string): Promise<{ success: boolean; data: ProjectDecision[]; error?: string }> {
    try {
        await requireProjectAccess(await requireSistemaUser(), projectId, "read")
        const { data, error } = await createAdminClient()
            .from("sistema_approval_log")
            .select("id, to_status, note, client_name, version_number, created_at, user:sistema_users(nombre), asset:sistema_assets!inner(nombre, project_id)")
            .eq("asset.project_id", projectId)
            .in("to_status", ["approved_final", "changes_requested"])
            .order("created_at", { ascending: false })
            .limit(30)
        if (error) throw error

        const one = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] : value
        return {
            success: true,
            data: (data || []).map((row) => ({
                id: row.id,
                assetName: one(row.asset)?.nombre || "Archivo",
                status: row.to_status,
                author: row.client_name || one(row.user)?.nombre || "Sin registro de quién",
                note: row.note,
                version: row.version_number,
                createdAt: row.created_at,
            })),
        }
    } catch (error) {
        console.error("Error loading project decisions:", error)
        return { success: false, data: [], error: error instanceof Error ? error.message : "No se pudo cargar el historial." }
    }
}
