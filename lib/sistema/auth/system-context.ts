import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"

// Marca las llamadas que hace el propio servidor (tareas programadas y webhooks)
// después de verificar su secreto. Es un contexto del proceso: quien invoca una
// acción desde el navegador no tiene forma de activarlo.
const globalStore = globalThis as typeof globalThis & {
  __quepiaSystemContext?: AsyncLocalStorage<true>
}
const systemContext = (globalStore.__quepiaSystemContext ??= new AsyncLocalStorage<true>())

export function runAsSystem<T>(task: () => Promise<T>): Promise<T> {
  return systemContext.run(true, task)
}

export function isSystemContext(): boolean {
  return systemContext.getStore() === true
}
