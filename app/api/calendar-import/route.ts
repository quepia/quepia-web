import { NextResponse } from "next/server"
import { calendarImportRows, calendarImportSchema } from "@/lib/sistema/calendar-import"
import { requireProjectAccess, requireSistemaUser, SistemaAccessError } from "@/lib/sistema/auth/require-user"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const session = await requireSistemaUser()

    const parsed = calendarImportSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Datos inválidos" }, { status: 400 })
    }
    await requireProjectAccess(session, parsed.data.projectId, "write")

    // Se inserta con la sesión del usuario: las políticas de la base vuelven a controlar el permiso.
    const { data, error } = await session.server
      .from("sistema_calendar_events")
      .insert(calendarImportRows(parsed.data, session.userId))
      .select("id")
    if (error) {
      console.error("Calendar import error:", error)
      return NextResponse.json({ error: "No se pudieron guardar los eventos" }, { status: 500 })
    }

    return NextResponse.json({ count: data?.length ?? 0 })
  } catch (err) {
    if (err instanceof SistemaAccessError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error("Calendar import error:", err)
    return NextResponse.json({ error: "No se pudieron importar los eventos" }, { status: 500 })
  }
}
