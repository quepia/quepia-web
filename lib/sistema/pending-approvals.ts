export type PendingApproval = { id: string; version: number }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAX_APPROVALS = 50

/** Devuelve la selección sin repetidos, o null si no es válida. */
export function parsePendingApprovals(input: unknown): PendingApproval[] | null {
    if (!Array.isArray(input) || input.length === 0 || input.length > MAX_APPROVALS) return null
    const selection = new Map<string, PendingApproval>()
    for (const item of input) {
        const { id, version } = (item || {}) as Partial<PendingApproval>
        if (typeof id !== "string" || !UUID.test(id) || !Number.isInteger(version) || version! < 1) return null
        selection.set(id, { id, version: version! })
    }
    return [...selection.values()]
}

export function describeApproval(approved: number, skipped: number) {
    const title = approved === 0
        ? "No se aprobó ningún archivo"
        : approved === 1 ? "1 archivo aprobado" : `${approved} archivos aprobados`
    const description = skipped === 0
        ? undefined
        : `${skipped === 1 ? "1 quedó" : `${skipped} quedaron`} sin aprobar: hubo cambios desde que abriste la página, hay correcciones sin resolver o no tenés permiso.`
    return { title, description, variant: skipped === 0 ? "success" as const : "warning" as const }
}
