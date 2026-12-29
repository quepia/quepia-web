import { NextResponse } from "next/server"
import { requireProjectAccess, requireSistemaUser, SistemaAccessError } from "@/lib/sistema/auth/require-user"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { sanitizeFilename } from "@/lib/sistema/assets-storage"
import { createDriveResumableUploadSession, ensureDriveSourceFolder, ensureFolder } from "@/lib/sistema/google-drive-backup"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const session = await requireSistemaUser()

    const body = await request.json()
    const taskId = String(body?.taskId || "")
    const projectId = String(body?.projectId || "")
    const fileName = String(body?.fileName || "")
    const mimeType = String(body?.mimeType || "application/octet-stream")
    const fileSize = Number(body?.fileSize || 0)
    const subfolderName = body?.subfolderName ? sanitizeFilename(String(body.subfolderName)) : ""

    if (!taskId || !projectId || !fileName || !fileSize) {
      return NextResponse.json({ error: "Datos de archivo incompletos" }, { status: 400 })
    }

    await requireProjectAccess(session, projectId, "write")

    const admin = createAdminClient()
    const [projectResult, taskResult] = await Promise.all([
      admin.from("sistema_projects").select("nombre").eq("id", projectId).single(),
      admin.from("sistema_tasks").select("titulo").eq("id", taskId).eq("project_id", projectId).single(),
    ])

    if (!taskResult.data) return NextResponse.json({ error: "Tarea no autorizada" }, { status: 403 })

    const projectName = projectResult.data?.nombre || "Cliente"
    const taskTitle = taskResult.data?.titulo || taskId
    const taskSourceFolder = await ensureDriveSourceFolder({ projectName, taskId, taskTitle })
    const sourceFolder = subfolderName
      ? await ensureFolder(taskSourceFolder.id, subfolderName)
      : taskSourceFolder
    const safeFileName = sanitizeFilename(fileName) || `asset-${Date.now()}`
    const driveName = `${Date.now()}-${safeFileName}`
    const uploadUrl = await createDriveResumableUploadSession({
      parentId: sourceFolder.id,
      name: driveName,
      mimeType,
      fileSize,
      origin: new URL(request.url).origin,
    })

    return NextResponse.json({
      uploadUrl,
      driveName,
      sourceFolderId: sourceFolder.id,
    })
  } catch (error) {
    if (error instanceof SistemaAccessError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[DriveUploadSession] Error:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error creando sesión de Drive" },
      { status: 500 }
    )
  }
}
