import "server-only"
import { createAdminClient } from "@/lib/sistema/supabase/admin"

// Fuera de las acciones de servidor: solo lo usan rutas que ya validaron el acceso.
export async function logAssetAccess(params: {
    asset_id?: string
    asset_version_id?: string
    project_id?: string
    task_id?: string
    actor_user_id?: string | null
    client_access_id?: string | null
    event_type: "view" | "download" | "zip"
    source: "admin" | "client"
    ip?: string | null
    user_agent?: string | null
}) {
    const supabase = createAdminClient()
    try {
        await supabase.from("sistema_asset_access_logs").insert({
            asset_id: params.asset_id || null,
            asset_version_id: params.asset_version_id || null,
            project_id: params.project_id || null,
            task_id: params.task_id || null,
            actor_user_id: params.actor_user_id || null,
            client_access_id: params.client_access_id || null,
            event_type: params.event_type,
            source: params.source,
            ip: params.ip || null,
            user_agent: params.user_agent || null,
        })
    } catch (error) {
        console.error("Error logging asset access:", error)
    }
}
