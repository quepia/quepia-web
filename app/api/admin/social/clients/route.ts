import { after } from "next/server"
import { adminRoute, createServerWorker, readJson, workerId } from "@/lib/social/server"
import { socialRpc } from "@/lib/social/rpc"
import { SocialError } from "@/lib/social/errors"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export const GET = adminRoute(async ({ admin }) => socialRpc("social_admin_connections", { p_actor: admin.userId }))

// Asignaciones explícitas: nunca se infiere cliente por nombre.
export const POST = adminRoute(async ({ request, admin }) => {
  const body = await readJson(request)
  const actor = admin.userId
  switch (body.action) {
    case "create_client":
      return socialRpc("social_admin_create_client", { p_actor: actor, p_name: String(body.name || "") })
    case "assign_project":
      return socialRpc("social_admin_assign_project_client", { p_actor: actor, p_project_id: String(body.project_id), p_client_id: String(body.client_id) })
    case "assign_profile":
      return socialRpc("social_admin_assign_profile_client", { p_actor: actor, p_profile_id: String(body.profile_id), p_client_id: String(body.client_id) })
    case "link_account":
    case "unlink_account":
      return socialRpc("social_admin_link_project_account", {
        p_actor: actor, p_project_id: String(body.project_id), p_account_id: String(body.account_id), p_link: body.action === "link_account",
      })
    case "requeue_quarantine": {
      const result = await socialRpc("social_admin_requeue_quarantine", { p_actor: actor })
      // Se procesa enseguida, sin esperar la próxima corrida programada.
      after(async () => {
        try {
          await socialRpc("social_schedule_jobs", { p_specs: [{ kind: "webhook.process", dedupe_key: `webhooks:requeue:${new Date().toISOString().slice(0, 16)}`, priority: 10, window_hours: 1 }] })
          await createServerWorker().runOnce({ workerId: workerId("requeue"), budgetMs: 30_000, kinds: ["webhook.process"], schedule: false })
        } catch (error) {
          console.error("[social] No se pudo procesar la cuarentena", error instanceof Error ? error.message : "error")
        }
      })
      return result
    }
    default:
      throw new SocialError(400, "unknown_action", "Acción no permitida")
  }
})
