import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { signVersions } from "@/lib/sistema/asset-urls"
import { assetTimestamp, compareNewestFirst, isDeliverable, normalizeAnnotation } from "@/lib/sistema/client-portal-payload"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Row = Record<string, unknown>
type TaskRow = Row & { assets?: Row[] }

export async function GET(request: Request) {
  try {
    const token = new URL(request.url).searchParams.get("token")
    if (!token) return NextResponse.json({ error: "Token requerido" }, { status: 400 })

    const isSession = token.length === 36
    const { data, error } = await createAdminClient().rpc(
      isSession ? "get_client_project_data_v2" : "get_client_project_data",
      isSession ? { p_session_token: token } : { token }
    )

    if (error) {
      console.error("[ClientData] RPC error:", error)
      return NextResponse.json({ error: "Error fetching data" }, { status: 500 })
    }
    if (data && typeof data === "object" && "error" in data) {
      const rpcError = (data as { error?: unknown }).error
      return NextResponse.json(
        { error: typeof rpcError === "string" ? rpcError : "Error fetching data" },
        { status: 401 }
      )
    }

    const tasks: TaskRow[] = Array.isArray(data?.tasks) ? data.tasks : []
    // Un solo pedido de firmas para todo el proyecto, no uno por archivo.
    const entries = tasks.flatMap((task, index) => (task.assets || []).filter(isDeliverable).map((asset) => ({ index, asset })))
    const signed = await signVersions(entries.map(({ asset }) => asset))
    const assetsByTask = new Map<number, Row[]>()
    signed.forEach((asset: Row, position) => {
      const versionId = String(asset.current_version_id)
      const annotations = Array.isArray(asset.annotations) ? asset.annotations as Row[] : []
      const { index } = entries[position]
      assetsByTask.set(index, [
        ...(assetsByTask.get(index) || []),
        { ...asset, annotations: annotations.map((annotation) => normalizeAnnotation(annotation, versionId)) },
      ])
    })

    const newest = (task: TaskRow) => Math.max(0, ...(task.assets || []).map(assetTimestamp))
    const orderedTasks = tasks
      .map((task, index): TaskRow => ({ ...task, assets: (assetsByTask.get(index) || []).sort(compareNewestFirst) }))
      .sort((a, b) => newest(b) - newest(a))

    return NextResponse.json({ ...data, tasks: orderedTasks }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (err) {
    console.error("[ClientData] Unexpected error:", err)
    return NextResponse.json({ error: "Error fetching data" }, { status: 500 })
  }
}
