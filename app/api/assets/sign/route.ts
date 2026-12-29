import { NextResponse } from "next/server"
import { createSignedUrls, ASSET_SIGNED_URL_TTL, isStoragePath } from "@/lib/sistema/assets-storage"
import { createClient } from "@/lib/sistema/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const server = await createClient()
    const { data: userData } = await server.auth.getUser()
    if (!userData.user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 })
    }

    const body = await request.json()
    const paths = (body?.paths as string[]) || []

    if (!Array.isArray(paths) || paths.length === 0) {
      return NextResponse.json({ urls: {} })
    }

    // La carpeta raíz es el proyecto (o briefs/<proyecto>): solo se firman los que el usuario puede ver.
    const projectOf = (path: string) => {
      const parts = path.split("/")
      if (parts.includes("..")) return null
      return parts[0] === "briefs" ? parts[1] : parts[0]
    }
    const requested = paths.filter(p => typeof p === "string" && p && isStoragePath(p))
    const projectIds = Array.from(new Set(requested.map(projectOf)))
      .filter((id): id is string => Boolean(id && /^[0-9a-f-]{36}$/i.test(id)))
    const { data: visible, error: accessError } = projectIds.length > 0
      ? await server.from("sistema_projects").select("id").in("id", projectIds)
      : { data: [], error: null }
    if (accessError) throw accessError
    const visibleIds = new Set((visible || []).map(project => project.id as string))
    const storagePaths = requested.filter(path => visibleIds.has(projectOf(path) || ""))
    const signed = await createSignedUrls(storagePaths, ASSET_SIGNED_URL_TTL)

    const urlMap: Record<string, string | null> = {}
    signed.forEach(({ path, url }) => {
      if (path) urlMap[path] = url
    })

    // For already-public URLs, just echo
    paths.filter(p => p && !isStoragePath(p)).forEach(p => { urlMap[p] = p })

    return NextResponse.json({ urls: urlMap })
  } catch (err) {
    console.error("[AssetSign] Error:", err)
    return NextResponse.json({ error: "Error signing URLs" }, { status: 500 })
  }
}
