type Cell = string | number | null | undefined

export function toCsv(rows: Cell[][]): string {
    return rows
        .map((row) => row.map((cell) => {
            // Una celda que empieza como fórmula se ejecutaría al abrir la planilla.
            const text = typeof cell === "string" && /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : String(cell ?? "")
            return `"${text.replace(/"/g, '""')}"`
        }).join(","))
        .join("\n")
}

export function downloadCsv(filename: string, rows: Cell[][]) {
    // El BOM hace que Excel lea bien los acentos.
    const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
}
