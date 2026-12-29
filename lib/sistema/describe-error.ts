type ErrorLike = { message?: unknown; code?: unknown }

const CODE_MESSAGES: Record<string, string> = {
    "23505": "Ya existe un registro con esos datos.",
    "23503": "Está vinculado a otro registro que falta o que todavía lo usa.",
    "23502": "Falta completar un dato obligatorio.",
    "23514": "Hay un dato que no es válido.",
    "22P02": "Hay un dato con un formato que no es válido.",
    "22008": "La fecha no es válida.",
    "42501": "Tu usuario no tiene permiso para hacer esto.",
    PGRST301: "La sesión venció. Volvé a iniciar sesión.",
    PGRST303: "La sesión venció. Volvé a iniciar sesión.",
    "57014": "La base tardó demasiado en responder. Probá de nuevo.",
}

/**
 * Motivo de un error en español, apto para mostrar. Los mensajes que escribe
 * nuestra propia base (P0001) y los errores lanzados en español pasan tal cual.
 */
export function describeError(error: unknown): string {
    const { message, code } = (error && typeof error === "object" ? error : {}) as ErrorLike
    const text = typeof message === "string" ? message.trim() : typeof error === "string" ? error : ""

    if (/has an ARCA invoice/i.test(text)) {
        return "Este cobro tiene una factura de ARCA. Para anularlo, emití una nota de crédito."
    }
    if (typeof code === "string" && CODE_MESSAGES[code]) return CODE_MESSAGES[code]
    if (/failed to fetch|fetch failed|networkerror|load failed/i.test(text)) return "No hay conexión con el servidor."
    if (/jwt expired|invalid jwt|not authenticated/i.test(text)) return "La sesión venció. Volvé a iniciar sesión."
    if (/row-level security|permission denied/i.test(text)) return "Tu usuario no tiene permiso para hacer esto."
    if (/exceeded the maximum allowed size|payload too large/i.test(text)) return "El archivo es demasiado grande."
    if (/mime type .* is not supported/i.test(text)) return "Ese tipo de archivo no se admite."
    if (code === "P0001" || error instanceof UserError) return text
    return "Ocurrió un error inesperado. Probá de nuevo."
}

/** Error con un mensaje en español escrito para quien usa el sistema. */
export class UserError extends Error {}
