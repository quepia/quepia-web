export type SaveResult = { ok: true; superseded?: boolean } | { ok: false; error: string }

export interface TaskSaveState {
  status: "idle" | "saving" | "saved" | "error"
  failed: { field: string; label: string; error: string }[]
}

interface SaveJob {
  field: string
  label: string
  value: unknown
  run: () => Promise<SaveResult>
  status: "saving" | "saved" | "error"
  error?: string
  promise: Promise<SaveResult>
}

const IDLE: TaskSaveState = { status: "idle", failed: [] }

/**
 * Guardados de una tarea, de a uno y en orden. Un valor nuevo del mismo campo
 * reemplaza al que todavía no salió, y un fallo queda disponible para reintentar.
 */
export function createTaskSaveQueue() {
  const jobs = new Map<string, Map<string, SaveJob>>()
  const chains = new Map<string, Promise<unknown>>()
  const states = new Map<string, TaskSaveState>()
  const listeners = new Set<() => void>()

  const publish = (taskId: string) => {
    const list = [...(jobs.get(taskId)?.values() || [])]
    const failed = list
      .filter((job) => job.status === "error")
      .map(({ field, label, error }) => ({ field, label, error: error || "No se pudo guardar" }))
    states.set(taskId, {
      failed,
      status: list.some((job) => job.status === "saving")
        ? "saving"
        : failed.length > 0 ? "error" : list.length > 0 ? "saved" : "idle",
    })
    listeners.forEach((listener) => listener())
  }

  function save(taskId: string, input: Pick<SaveJob, "field" | "label" | "value" | "run">): Promise<SaveResult> {
    const taskJobs = jobs.get(taskId) || new Map<string, SaveJob>()
    jobs.set(taskId, taskJobs)

    // Enter seguido de pérdida de foco pide guardar dos veces lo mismo.
    const current = taskJobs.get(input.field)
    if (current?.status === "saving" && Object.is(current.value, input.value)) return current.promise

    const job = { ...input, status: "saving" } as SaveJob
    const previous = chains.get(taskId) || Promise.resolve()
    job.promise = previous.then(async (): Promise<SaveResult> => {
      if (taskJobs.get(input.field) !== job) return { ok: true, superseded: true }
      let result: SaveResult
      try {
        result = await input.run()
      } catch (error) {
        result = { ok: false, error: error instanceof Error ? error.message : "No se pudo guardar" }
      }
      job.status = result.ok ? "saved" : "error"
      job.error = result.ok ? undefined : result.error
      publish(taskId)
      return result
    })
    taskJobs.set(input.field, job)
    chains.set(taskId, job.promise)
    publish(taskId)
    return job.promise
  }

  function retry(taskId: string) {
    const failed = [...(jobs.get(taskId)?.values() || [])].filter((job) => job.status === "error")
    return Promise.all(failed.map(({ field, label, value, run }) => save(taskId, { field, label, value, run })))
  }

  /** El usuario descartó el cambio que había fallado. */
  function dismiss(taskId: string, field: string) {
    const job = jobs.get(taskId)?.get(field)
    if (job?.status !== "error") return
    jobs.get(taskId)?.delete(field)
    publish(taskId)
  }

  return {
    save,
    retry,
    dismiss,
    getState: (taskId: string) => states.get(taskId) || IDLE,
    hasPending: () => [...states.values()].some((state) => state.status === "saving"),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const taskSaveQueue = createTaskSaveQueue()
