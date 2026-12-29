import { NextResponse } from "next/server"
import { requireProjectAccess, requireSistemaUser, SistemaAccessError } from "@/lib/sistema/auth/require-user"
import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { createDriveImagePreviews } from "@/lib/sistema/drive-image-previews"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const session = await requireSistemaUser()
    const { server, userId: authUserId } = session

    const body = await request.json()
    const taskId = String(body?.taskId || "")
    const projectId = String(body?.projectId || "")
    const userId = String(body?.userId || "")
    const assetId = String(body?.assetId || "")
    const assetName = String(body?.assetName || "")
    const assetType = String(body?.assetType || "single")
    const groupId = body?.groupId ? String(body.groupId) : null
    const groupOrder = Number.isFinite(Number(body?.groupOrder)) ? Number(body.groupOrder) : 0
    const currentVersion = Number.isFinite(Number(body?.currentVersion)) ? Number(body.currentVersion) : null
    const notes = body?.notes ? String(body.notes) : "Subido directamente a Google Drive"
    const isReference = body?.isReference === true
    const driveFileId = String(body?.driveFileId || "")
    const driveWebViewLink = body?.driveWebViewLink ? String(body.driveWebViewLink) : null
    const originalFilename = body?.originalFilename ? String(body.originalFilename) : null
    const fileType = body?.fileType ? String(body.fileType) : null
    const fileSize = Number.isFinite(Number(body?.fileSize)) ? Number(body.fileSize) : null

    if (!taskId || !projectId || !userId || !driveFileId) {
      return NextResponse.json({ error: "Datos de versión incompletos" }, { status: 400 })
    }

    if (userId !== authUserId) {
      return NextResponse.json({ error: "Usuario no autorizado" }, { status: 403 })
    }

    await requireProjectAccess(session, projectId, "write")

    const admin = createAdminClient()
    const { data: task } = await server.from("sistema_tasks").select("id").eq("id", taskId).eq("project_id", projectId).single()
    if (!task) return NextResponse.json({ error: "Tarea no autorizada" }, { status: 403 })
    let finalAssetId = assetId || null
    let versionNumber = currentVersion ? currentVersion + 1 : 1

    if (finalAssetId) {
      const { data: existingAsset } = await server.from("sistema_assets")
        .select("id, current_version").eq("id", finalAssetId).eq("task_id", taskId).eq("project_id", projectId).single()
      if (!existingAsset) return NextResponse.json({ error: "Asset no autorizado" }, { status: 403 })
      versionNumber = (existingAsset.current_version || 0) + 1
    }

    if (!finalAssetId) {
      const { data: createdAsset, error: assetError } = await admin
        .from("sistema_assets")
        .insert({
          task_id: taskId,
          project_id: projectId,
          nombre: assetName || (originalFilename || "Asset").replace(/\.[^/.]+$/, ""),
          asset_type: assetType,
          group_id: groupId,
          group_order: groupOrder,
          is_reference: isReference,
          created_by: userId,
        })
        .select("id")
        .single()

      if (assetError || !createdAsset?.id) {
        return NextResponse.json(
          { error: assetError?.message || "Error creando asset" },
          { status: 500 }
        )
      }

      finalAssetId = createdAsset.id
      versionNumber = 1
    }

    // Si esta carga creó la pieza y no llega a guardar su versión, no queda una entrega vacía.
    const createdAssetId = assetId ? null : finalAssetId
    const discardEmptyAsset = async () => {
      if (createdAssetId) await admin.from("sistema_assets").delete().eq("id", createdAssetId)
    }

    const previews = await createDriveImagePreviews({ driveFileId, projectId, taskId, fileType })
      .catch(async (error) => { await discardEmptyAsset(); throw error })
    const { data: version, error: versionError } = await admin
      .from("sistema_asset_versions")
      .insert({
        asset_id: finalAssetId,
        version_number: versionNumber,
        file_url: driveWebViewLink || `https://drive.google.com/file/d/${driveFileId}/view`,
        storage_path: null,
        ...previews,
        original_filename: originalFilename,
        file_type: fileType,
        file_size: fileSize,
        notes,
        uploaded_by: userId,
        drive_file_id: driveFileId,
        drive_web_view_link: driveWebViewLink,
        drive_backup_at: new Date().toISOString(),
        drive_backup_error: null,
      })
      .select("id")
      .single()

    if (versionError || !version?.id) {
      await discardEmptyAsset()
      return NextResponse.json(
        { error: versionError?.code === "23505"
          ? "Alguien subió otra versión al mismo tiempo. Actualizá los archivos y volvé a intentar."
          : versionError?.message || "No se pudo guardar la versión" },
        { status: 500 }
      )
    }

    return NextResponse.json({
      assetId: finalAssetId,
      versionId: version.id,
    })
  } catch (error) {
    if (error instanceof SistemaAccessError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error("[DriveUploadComplete] Error:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error registrando archivo de Drive" },
      { status: 500 }
    )
  }
}
