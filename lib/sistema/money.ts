/**
 * Lee un importe escrito a mano con las costumbres de acá: el punto separa
 * miles y la coma, decimales. "150.000" es ciento cincuenta mil, nunca 150.
 *
 * Devuelve null cuando no es un número o cuando no se puede saber qué quiso
 * decir ("1,500"): es preferible pedir que se corrija a guardar otro importe.
 */
export function parseMoney(value: string | number | null | undefined): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null
    if (!value) return null

    const clean = value.replace(/US\$|U\$S|USD|ARS|\$/gi, "").replace(/\s/g, "")
    const negative = clean.startsWith("-")
    const digits = negative ? clean.slice(1) : clean

    let normalized: string | null = null
    if (/^\d+$/.test(digits)) {
        normalized = digits
    } else if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(digits)) {
        normalized = digits.replace(/\./g, "").replace(",", ".")
    } else if (/^[1-9]\d{0,2}(,\d{3})+\.\d{1,2}$/.test(digits)) {
        // Formato inglés completo, como lo pega un resumen del exterior.
        normalized = digits.replace(/,/g, "")
    } else if (/^[1-9]\d{0,2},\d{3}$/.test(digits)) {
        normalized = null
    } else if (/^\d+[.,]\d+$/.test(digits)) {
        normalized = digits.replace(",", ".")
    }

    if (normalized === null) return null
    const amount = Number(normalized)
    if (!Number.isFinite(amount)) return null
    return negative ? -amount : amount
}

/** Un importe guardado, listo para editar: "1050.5" se muestra "1050,5". */
export function moneyToInput(value: number | string | null | undefined): string {
    if (value === null || value === undefined || value === "") return ""
    const amount = Number(value)
    return Number.isFinite(amount) ? String(amount).replace(".", ",") : ""
}

export function formatMoney(amount: number | string | null | undefined, currency: string = "ARS"): string {
    const value = Number(amount ?? 0)
    return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: currency || "ARS",
        minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
        maximumFractionDigits: 2,
    }).format(Number.isFinite(value) ? value : 0)
}
