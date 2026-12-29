/** Motivo legible de un error de Supabase, de red o propio. */
export function getErrorMessage(error: unknown, fallback = "Probá de nuevo en un momento."): string {
  const message = error instanceof Error
    ? error.message
    : typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : ""
  if (!message) return fallback
  if (/failed to fetch|networkerror|load failed/i.test(message)) return "No hay conexión con el servidor. Revisá internet."
  if (/row-level security|permission denied/i.test(message)) return "No tenés permiso para hacer este cambio."
  return message
}
