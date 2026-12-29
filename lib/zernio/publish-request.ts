// Clave de cada envío del panel. Repetir el mismo pedido después de un corte usa
// la misma clave, así el servidor averigua qué pasó en vez de publicar dos veces.

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">
const storageKey = (taskId: string) => `quepia:zernio-request:${taskId}`

export function publishRequestId(store: Store, taskId: string, body: string, create: () => string = () => crypto.randomUUID()) {
  try {
    const saved = JSON.parse(store.getItem(storageKey(taskId)) || "null") as { id?: string; body?: string } | null
    if (saved?.id && saved.body === body) return saved.id
  } catch { /* dato ilegible: se reemplaza */ }
  const id = create()
  try { store.setItem(storageKey(taskId), JSON.stringify({ id, body })) } catch { /* sin espacio: vale para este envío */ }
  return id
}

/** ¿Quedó en duda si Zernio lo recibió? `response` es null si no llegó una respuesta legible. */
export function isUncertainPublish(response: { details?: unknown; publication?: { status?: string } } | null) {
  if (!response) return true
  const details = response.details as { outcome?: unknown } | undefined
  // «preparing» en una repetición: Zernio todavía no dijo si aquel envío le llegó.
  return details?.outcome === "unconfirmed" || response.publication?.status === "preparing"
}

export function forgetPublishRequest(store: Store, taskId: string) {
  try { store.removeItem(storageKey(taskId)) } catch { /* nada que limpiar */ }
}
