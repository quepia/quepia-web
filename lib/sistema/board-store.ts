import type { Column, ColumnWithTasks, Task } from '@/types/sistema';

export interface BoardData {
  columns: Column[];
  tasks: Task[];
}

export interface BoardApi {
  load: (includeCompleted: boolean) => Promise<BoardData>;
  /** Firma lo que falte y deja las URLs en la caché de miniaturas. */
  signThumbnails: (tasks: Task[]) => Promise<void>;
  applyThumbnails: (tasks: Task[]) => Task[];
}

export interface BoardSnapshot {
  columns: ColumnWithTasks[];
  /** Hay datos para mostrar, aunque se estén actualizando por detrás. */
  loaded: boolean;
  completedLoaded: boolean;
  /** Error de la última lectura. Los errores de una acción nunca llegan acá. */
  loadError: string | null;
}

export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

interface Write<T> {
  /** Las escrituras con la misma clave salen de a una y en orden. */
  key: string;
  apply?: (data: BoardData) => BoardData;
  /** Deshace solo este cambio sobre el estado actual. */
  revert?: (data: BoardData) => BoardData;
  commit: () => Promise<T>;
  refreshAfter?: boolean;
}

export function describeError(error: unknown): string {
  const record = (error && typeof error === 'object' ? error : {}) as { message?: unknown; code?: unknown; name?: unknown };
  const message = typeof record.message === 'string' ? record.message : '';
  if (record.name === 'TimeoutError' || record.name === 'AbortError' || /timed? ?out|aborted/i.test(message)) {
    return 'La conexión tardó demasiado.';
  }
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(message)) return 'No hay conexión con el sistema.';
  if (record.code === '42501') return 'No tenés permiso para hacer este cambio.';
  if (/jwt/i.test(message)) return 'Tu sesión venció. Volvé a iniciar sesión.';
  // P0001 y los errores propios ya están escritos para la persona.
  if (record.code === 'P0001' || (error instanceof Error && !record.code)) return message;
  return 'El sistema no pudo guardar el cambio.';
}

const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Reutiliza los objetos que no cambiaron, para que sus tarjetas no se vuelvan a dibujar. */
function reuse<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const byId = new Map(previous.map((item) => [item.id, item]));
  return next.map((item) => {
    const old = byId.get(item.id);
    return old && sameJson(old, item) ? old : item;
  });
}

export class BoardStore {
  lastLoadedAt = 0;

  private api: BoardApi;
  private data: BoardData = { columns: [], tasks: [] };
  private snapshot: BoardSnapshot = { columns: [], loaded: false, completedLoaded: false, loadError: null };
  private listeners = new Set<() => void>();
  private wantCompleted = false;
  /** Cambia al empezar y al terminar cada escritura: una lectura que la cruza no sirve. */
  private version = 0;
  private pendingWrites = 0;
  private needsRefresh = false;
  private lastRequest = 0;
  private inFlight: { version: number; includeCompleted: boolean; promise: Promise<void> } | null = null;
  private queues = new Map<string, Promise<unknown>>();

  constructor(api: BoardApi) {
    this.api = api;
  }

  getSnapshot = () => this.snapshot;
  getData = () => this.data;
  /** Hay un tablero en pantalla. Los demás se actualizan al abrirlos. */
  isVisible = () => this.listeners.size > 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(data: BoardData, extra: Partial<Omit<BoardSnapshot, 'columns'>> = {}) {
    this.data = data;
    const previous = new Map(this.snapshot.columns.map((column) => [column.id, column]));
    const grouped = new Map<string, Task[]>();
    for (const task of data.tasks) {
      const list = grouped.get(task.column_id);
      if (list) list.push(task);
      else grouped.set(task.column_id, [task]);
    }
    const columns = [...data.columns].sort((a, b) => a.orden - b.orden).map((column): ColumnWithTasks => {
      const tasks = (grouped.get(column.id) || []).sort((a, b) => a.orden - b.orden);
      const old = previous.get(column.id);
      const unchanged = old
        && old.tasks.length === tasks.length
        && old.tasks.every((task, index) => task === tasks[index])
        && sameJson({ ...old, tasks: null }, { ...column, tasks: null });
      return unchanged ? old : { ...column, tasks };
    });
    const sameColumns = columns.length === this.snapshot.columns.length
      && columns.every((column, index) => column === this.snapshot.columns[index]);
    this.snapshot = { ...this.snapshot, ...extra, columns: sameColumns ? this.snapshot.columns : columns };
    this.listeners.forEach((listener) => listener());
  }

  /** Al abrir el tablero: aprovecha una lectura en curso (React monta dos veces en desarrollo). */
  open(includeCompleted: boolean): Promise<void> {
    this.wantCompleted = includeCompleted;
    const current = this.inFlight;
    if (current && current.version === this.version && (current.includeCompleted || !includeCompleted)) {
      return current.promise;
    }
    return this.refresh();
  }

  /** Siempre lee de nuevo: quien la llama puede haber cambiado datos fuera del tablero. */
  refresh = (): Promise<void> => {
    if (this.pendingWrites > 0) {
      this.needsRefresh = true;
      return Promise.resolve();
    }
    this.needsRefresh = false;
    const request = ++this.lastRequest;
    const version = this.version;
    const includeCompleted = this.wantCompleted;
    const promise = this.read(request, version, includeCompleted).finally(() => {
      if (this.inFlight?.promise === promise) this.inFlight = null;
    });
    this.inFlight = { version, includeCompleted, promise };
    return promise;
  };

  /** Un cambio ya guardado desde otra parte del sistema, por ejemplo la ficha. */
  applySaved(change: (data: BoardData) => BoardData) {
    this.version += 1;
    this.publish(change(this.data));
  }

  private async read(request: number, version: number, includeCompleted: boolean) {
    try {
      const loaded = await this.api.load(includeCompleted);
      if (request !== this.lastRequest) return;
      if (version !== this.version) {
        // Alguien escribió mientras se leía: esta foto es vieja.
        if (this.pendingWrites > 0) this.needsRefresh = true;
        else await this.refresh();
        return;
      }
      this.lastLoadedAt = Date.now();
      this.publish(
        {
          columns: reuse(this.data.columns, loaded.columns),
          tasks: reuse(this.data.tasks, this.api.applyThumbnails(loaded.tasks)),
        },
        { loaded: true, completedLoaded: includeCompleted, loadError: null },
      );
      void this.hydrateThumbnails();
    } catch (error) {
      if (request !== this.lastRequest) return;
      console.error('Error al cargar el tablero:', error);
      this.publish(this.data, { loadError: describeError(error) });
    }
  }

  private async hydrateThumbnails() {
    try {
      await this.api.signThumbnails(this.data.tasks);
      const tasks = this.api.applyThumbnails(this.data.tasks);
      if (tasks !== this.data.tasks) this.publish({ ...this.data, tasks });
    } catch {
      // Sin miniatura queda el ícono; el tablero sigue funcionando.
    }
  }

  async write<T>({ key, apply, revert, commit, refreshAfter }: Write<T>): Promise<WriteResult<T>> {
    this.version += 1;
    this.pendingWrites += 1;
    if (apply) this.publish(apply(this.data));
    const run = (this.queues.get(key) ?? Promise.resolve()).then(commit);
    const settled = run.then(() => undefined, () => undefined);
    this.queues.set(key, settled);
    try {
      const value = await run;
      if (refreshAfter) this.needsRefresh = true;
      return { ok: true, value };
    } catch (error) {
      console.error('Error al guardar un cambio del tablero:', error);
      if (revert) this.publish(revert(this.data));
      this.needsRefresh = true;
      return { ok: false, error: describeError(error) };
    } finally {
      if (this.queues.get(key) === settled) this.queues.delete(key);
      this.version += 1;
      this.pendingWrites -= 1;
      if (this.pendingWrites === 0 && this.needsRefresh) void this.refresh();
    }
  }
}

/** Cambia campos de una tarea y sabe deshacer solo esos, si nadie los tocó después. */
export function taskPatch(data: BoardData, id: string, updates: Partial<Task>) {
  const before = data.tasks.find((task) => task.id === id);
  const keys = Object.keys(updates) as (keyof Task)[];
  const patch = (tasks: Task[], change: (task: Task) => Task) => tasks.map((task) => (task.id === id ? change(task) : task));
  return {
    apply: (current: BoardData): BoardData => ({ ...current, tasks: patch(current.tasks, (task) => ({ ...task, ...updates })) }),
    revert: (current: BoardData): BoardData => ({
      ...current,
      tasks: patch(current.tasks, (task) => {
        if (!before) return task;
        const restored: Record<string, unknown> = { ...task };
        for (const field of keys) if (sameJson(task[field], updates[field])) restored[field] = before[field];
        return restored as unknown as Task;
      }),
    }),
  };
}

/** Ubica una tarea en una columna y renumera la columna. */
export function taskPlacement(data: BoardData, taskId: string, columnId: string, orderedIds: string[]) {
  const position = new Map(orderedIds.map((id, index) => [id, index]));
  const before = new Map(data.tasks.map((task) => [task.id, { column_id: task.column_id, orden: task.orden }]));
  const affected = (task: Task) => position.has(task.id) && (task.id === taskId || task.column_id === columnId);
  return {
    apply: (current: BoardData): BoardData => ({
      ...current,
      tasks: current.tasks.map((task) => {
        const orden = position.get(task.id);
        if (orden === undefined || !affected(task)) return task;
        return task.orden === orden && task.column_id === columnId ? task : { ...task, column_id: columnId, orden };
      }),
    }),
    revert: (current: BoardData): BoardData => ({
      ...current,
      tasks: current.tasks.map((task) => {
        const old = before.get(task.id);
        const untouched = affected(task) && task.column_id === columnId && task.orden === position.get(task.id);
        return old && untouched ? { ...task, ...old } : task;
      }),
    }),
  };
}
