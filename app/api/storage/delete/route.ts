import { NextResponse } from "next/server"
import { requireSistemaUser, SistemaAccessError } from "@/lib/sistema/auth/require-user"
import { createAdminClient } from "@/lib/sistema/supabase/admin"

const BUCKET_NAME = "project-images"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    // project-images guarda las fotos del sitio público: borrarlas es tarea de administración.
    const session = await requireSistemaUser()
    if (!session.isAdmin) {
      return NextResponse.json({ error: "Solo un administrador puede eliminar imágenes" }, { status: 403 })
    }

    const body = await request.json().catch(() => ({}))
    const path = String(body?.path || "").trim()

    if (!path) {
      return NextResponse.json({ error: "Path inválido" }, { status: 400 })
    }

    const admin = createAdminClient()
    const { error } = await admin.storage.from(BUCKET_NAME).remove([path])
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof SistemaAccessError) return NextResponse.json({ error: error.message }, { status: error.status })
    const message = error instanceof Error ? error.message : "Error inesperado al eliminar imagen"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
