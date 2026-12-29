"use server"

import { createClient } from "@/lib/sistema/supabase/server"
import { revalidatePath } from "next/cache"
import type { Annotation, Asset, AssetInsert, AssetVersion, AssetVersionInsert, AssetWithVersions } from "@/types/sistema"
import { signVersions } from "@/lib/sistema/asset-urls"
import { describeError } from "@/lib/sistema/describe-error"
import { requireSistemaUser, SistemaAccessError } from "@/lib/sistema/auth/require-user"
import { parsePendingApprovals, type PendingApproval } from "@/lib/sistema/pending-approvals"

function extractErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'object' && error !== null && 'message' in error) return String((error as any).message)
    return String(error)
}

const NO_PERMISSION = "No se guardó: el archivo ya no existe o no tenés permiso para cambiarlo."

async function hydrateAssetUrls(assets: AssetWithVersions[]): Promise<AssetWithVersions[]> {
    const signed = await signVersions(assets.flatMap((asset) => asset.versions || [])) as AssetVersion[]
    let position = 0
    return assets.map((asset) => {
        const count = asset.versions?.length || 0
        position += count
        return { ...asset, versions: signed.slice(position - count, position) }
    })
}

/**
 * Crea la pieza junto con su primera versión. Si la versión no se puede guardar,
 * la pieza recién creada se descarta: nunca queda una entrega vacía.
 */
export async function serverCreateAssetWithVersion(
    asset: AssetInsert,
    version: Omit<AssetVersionInsert, "asset_id" | "version_number">
) {
    const supabase = await createClient()
    try {
        const { data: created, error } = await supabase.from("sistema_assets").insert(asset).select().single()
        if (error) throw error

        const { data: savedVersion, error: versionError } = await supabase
            .from("sistema_asset_versions")
            .insert({ ...version, asset_id: created.id, version_number: 1 })
            .select()
            .single()
        if (versionError) {
            await supabase.from("sistema_assets").delete().eq("id", created.id)
            throw versionError
        }
        return { success: true, data: { asset: created as Asset, version: savedVersion as AssetVersion } }
    } catch (error) {
        console.error("Error creating asset:", error)
        return { success: false, error: extractErrorMessage(error) }
    }
}

/** La base mueve la versión vigente y vuelve la pieza a revisión en la misma operación. */
export async function serverAddVersion(version: AssetVersionInsert) {
    const supabase = await createClient()
    try {
        const { data, error } = await supabase
            .from("sistema_asset_versions")
            .insert(version)
            .select()
            .single()
        if (error?.code === "23505") {
            return { success: false, error: "Alguien subió otra versión al mismo tiempo. Actualizá los archivos y volvé a intentar." }
        }
        if (error) throw error
        return { success: true, data: data as AssetVersion }
    } catch (error) {
        console.error("Error adding version:", error)
        return { success: false, error: extractErrorMessage(error) }
    }
}

export async function serverGetAssetsForTask(taskId: string) {
    const supabase = await createClient()
    try {
        const { data, error } = await supabase
            .from("sistema_assets")
            .select(`
                *,
                creator:sistema_users!sistema_assets_created_by_fkey(id, nombre, avatar_url),
                versions:sistema_asset_versions(*)
            `)
            .eq("task_id", taskId)
            .order("created_at", { ascending: false })

        if (error) throw error

        const sorted = (data || []).map((a: any) => ({
            ...a,
            versions: (a.versions || []).sort((x: AssetVersion, y: AssetVersion) => y.version_number - x.version_number),
        }))

        const hydrated = await hydrateAssetUrls(sorted as AssetWithVersions[])
        return { success: true, data: hydrated }
    } catch (error) {
        console.error("Error fetching assets:", error)
        return { success: false, error: extractErrorMessage(error) }
    }
}

export async function toggleAssetAccess(assetId: string, revoked: boolean) {
    const supabase = await createClient()
    try {
        const { data: userData } = await supabase.auth.getUser()
        const updates = revoked
            ? { access_revoked: true, access_revoked_at: new Date().toISOString(), access_revoked_by: userData.user?.id || null }
            : { access_revoked: false, access_revoked_at: null, access_revoked_by: null }

        const { data, error } = await supabase.from("sistema_assets").update(updates).eq("id", assetId).select("id").maybeSingle()
        if (error) throw error
        if (!data) return { success: false, error: NO_PERMISSION }
        return { success: true }
    } catch (error) {
        console.error("Error updating asset access:", error)
        return { success: false, error: extractErrorMessage(error) }
    }
}

/** Una referencia es material interno: no se muestra ni se entrega al cliente. */
export async function setAssetReference(assetId: string, isReference: boolean) {
    const supabase = await createClient()
    const { data, error } = await supabase.from("sistema_assets").update({ is_reference: isReference }).eq("id", assetId).select("id").maybeSingle()
    if (error) return { success: false, error: extractErrorMessage(error) }
    return data ? { success: true } : { success: false, error: NO_PERMISSION }
}

export async function getAnnotations(assetVersionId: string) {
    const supabase = await createClient()

    try {
        const { data, error } = await supabase
            .from("sistema_annotations")
            .select("*")
            .eq("asset_version_id", assetVersionId)
            .order("created_at", { ascending: true })

        if (error) throw error
        return { success: true, data: data as Annotation[] }
    } catch (error) {
        console.error("Error fetching annotations:", error)
        return { success: false, error: "Error al cargar anotaciones" }
    }
}

export async function createAnnotation(data: {
    asset_version_id: string
    x_percent: number
    y_percent: number
    feedback_type: string
    contenido: string
    author_name?: string
}) {
    const supabase = await createClient()

    try {
        const { data: userData } = await supabase.auth.getUser()
        const userId = userData.user?.id

        const annotationData: any = {
            ...data,
            author_id: userId,
        }

        // If no logged in user (e.g. client viewing shared link), ensure author_name is provided
        // Ideally the client portal would handle this differently, but for now we assume system usage mainly

        const { data: newAnnotation, error } = await supabase
            .from("sistema_annotations")
            .insert(annotationData)
            .select()
            .single()

        if (error) throw error

        // Revalidate paths might be needed if viewed in server component context, 
        // but annotations are mostly client-side fetched in the modal.
        return { success: true, data: newAnnotation as Annotation }
    } catch (error) {
        console.error("Error creating annotation:", error)
        return { success: false, error: "Error al crear anotación" }
    }
}

export async function resolveAnnotation(id: string, resolved: boolean) {
    const supabase = await createClient()

    try {
        const { data: userData } = await supabase.auth.getUser()

        const updates = {
            resolved,
            resolved_by: resolved ? userData.user?.id : null,
            resolved_at: resolved ? new Date().toISOString() : null
        }

        const { data, error } = await supabase
            .from("sistema_annotations")
            .update(updates)
            .eq("id", id)
            .select("id")
            .maybeSingle()

        if (error) throw error
        if (!data) return { success: false, error: NO_PERMISSION }
        return { success: true }
    } catch (error) {
        console.error("Error updating annotation:", error)
        return { success: false, error: "Error al actualizar anotación" }
    }
}

const PENDING_ASSETS_SHOWN = 10

function firstRelation<T>(value: T | T[] | null): T | null {
    return Array.isArray(value) ? value[0] ?? null : value
}

export async function getPendingAssets() {
    const supabase = await createClient()
    const countByStatus = (status: "pending_review" | "changes_requested") => supabase
        .from("sistema_assets")
        .select("id, project:sistema_projects!inner(id)", { count: "exact", head: true })
        .eq("access_revoked", false)
        .eq("is_reference", false)
        .eq("approval_status", status)
        .is("project.archived_at", null)

    try {
        const [assets, pending, changes] = await Promise.all([
            supabase
                .from("sistema_assets")
                .select(`
                    *,
                    active_project:sistema_projects!inner ( id ),
                    task:task_id ( id, titulo, project:project_id ( id, nombre, color ) ),
                    versions:sistema_asset_versions ( id, file_url, thumbnail_url, storage_path, thumbnail_path, preview_path, file_type, original_filename, created_at )
                `)
                .eq("access_revoked", false)
                .eq("is_reference", false)
                .in("approval_status", ["pending_review", "changes_requested"])
                .is("active_project.archived_at", null)
                .order("updated_at", { ascending: false })
                .limit(PENDING_ASSETS_SHOWN),
            countByStatus("pending_review"),
            countByStatus("changes_requested"),
        ])

        const error = assets.error || pending.error || changes.error
        if (error) throw error
        const hydrated = await hydrateAssetUrls((assets.data || []) as unknown as AssetWithVersions[])
        return {
            success: true,
            data: hydrated as any[],
            pendingTotal: pending.count || 0,
            changesTotal: changes.count || 0,
        }
    } catch (error) {
        console.error("Error fetching pending assets:", error)
        return { success: false, error: "No se pudieron cargar las revisiones pendientes" }
    }
}

/**
 * Aprueba solo los archivos que la persona vio y confirmó, en la versión que vio.
 * Los que ya no están en revisión o recibieron otra versión se omiten.
 */
export async function approvePendingAssets(input: PendingApproval[]) {
    try {
        const selection = parsePendingApprovals(input)
        if (!selection) return { success: false as const, error: "La selección no es válida. Recargá la página." }
        const { server } = await requireSistemaUser()

        // Misma regla que al aprobar de a uno: con correcciones abiertas no se aprueba.
        const { data: corrections, error: correctionsError } = await server
            .from("sistema_annotations")
            .select("version:sistema_asset_versions!inner ( asset_id, version_number )")
            .in("version.asset_id", selection.map(({ id }) => id))
            .eq("resolved", false)
            .in("feedback_type", ["correction_critical", "correction_minor"])
        if (correctionsError) return { success: false as const, error: describeError(correctionsError) }
        const blocked = new Set((corrections || []).map((row) => {
            const version = firstRelation(row.version)
            return `${version?.asset_id}:${version?.version_number}`
        }))
        const approvable = selection.filter(({ id, version }) => !blocked.has(`${id}:${version}`))

        const results = await Promise.all(approvable.map(({ id, version }) => server
            .from("sistema_assets")
            .update({ approval_status: "approved_final" })
            .eq("id", id)
            .eq("current_version", version)
            .eq("approval_status", "pending_review")
            .eq("access_revoked", false)
            .eq("is_reference", false)
            .select("id")))

        const failed = results.find((result) => result.error)
        const approved = results.reduce((total, result) => total + (result.data?.length || 0), 0)
        if (failed) console.error("Error approving pending assets:", failed.error)
        if (failed && approved === 0) return { success: false as const, error: describeError(failed.error) }
        return { success: true as const, approved, skipped: selection.length - approved }
    } catch (error) {
        console.error("Error approving pending assets:", error)
        return {
            success: false as const,
            error: error instanceof SistemaAccessError ? error.message : describeError(error),
        }
    }
}

/** Guarda el orden completo del carrusel: todo el grupo o nada. */
export async function reorderCarouselAssets(groupId: string, assetIds: string[]) {
    const supabase = await createClient()
    const { error } = await supabase.rpc("sistema_reorder_carousel", { p_group_id: groupId, p_asset_ids: assetIds })
    if (!error) return { success: true }
    console.error("Error reordering assets:", error)
    return { success: false, error: extractErrorMessage(error) }
}

/** Renombra todas las piezas del carrusel con su posición: todas o ninguna. */
export async function renameCarouselAssets(groupId: string, newName: string) {
    const supabase = await createClient()
    const { error } = await supabase.rpc("sistema_rename_carousel", { p_group_id: groupId, p_name: newName })
    if (!error) return { success: true }
    console.error("Error renaming carousel:", error)
    return { success: false, error: extractErrorMessage(error) }
}

export async function deleteCarouselGroup(groupId: string) {
    const supabase = await createClient()
    const { data, error } = await supabase.from("sistema_assets").delete().eq("group_id", groupId).select("id")
    if (!error && data?.length) return { success: true }
    if (error) console.error("Error deleting carousel group:", error)
    return { success: false, error: error ? extractErrorMessage(error) : NO_PERMISSION }
}

/**
 * Get the next group_order value for adding slides to an existing carousel.
 */
export async function getNextGroupOrder(groupId: string): Promise<number> {
    const supabase = await createClient()

    try {
        const { data, error } = await supabase
            .from("sistema_assets")
            .select("group_order")
            .eq("group_id", groupId)
            .order("group_order", { ascending: false })
            .limit(1)

        if (error) throw error
        return (data?.[0]?.group_order ?? -1) + 1
    } catch (error) {
        console.error("Error getting next group order:", error)
        return 0
    }
}
