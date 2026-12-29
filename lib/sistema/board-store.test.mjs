import test from 'node:test'
import assert from 'node:assert/strict'
import { BoardStore, describeError, taskPatch, taskPlacement } from './board-store.ts'
import { applyTaskPatchToList, getKnownTask, rememberColumns, rememberTasks } from './task-sync.ts'

const column = (id, orden) => ({ id, orden, project_id: 'p', nombre: id, wip_limit: null, color: null, created_at: '' })
const task = (id, column_id, orden, extra = {}) => ({ id, column_id, orden, titulo: id, priority: 'P4', completed: false, created_at: '', ...extra })
const board = () => ({ columns: [column('a', 0), column('b', 1)], tasks: [task('t1', 'a', 0), task('t2', 'a', 1), task('t3', 'b', 0)] })
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const tick = () => new Promise(setImmediate)
const quiet = async (fn) => { const original = console.error; console.error = () => {}; try { return await fn() } finally { console.error = original } }

function setup(load = async () => structuredClone(board()), extra = {}) {
  const loads = []
  const store = new BoardStore({
    load: (completed) => { loads.push(completed); return load(loads.length, completed) },
    signThumbnails: async () => {}, applyThumbnails: (tasks) => tasks, ...extra,
  })
  return { store, loads }
}
const ids = (store, id) => store.getSnapshot().columns.find((item) => item.id === id).tasks.map((item) => item.id)

test('una actualización sin cambios conserva columnas y tarjetas; un cambio toca solo la suya', async () => {
  let title = 't1'
  const { store } = setup(async () => { const data = board(); data.tasks[0].titulo = title; return data })
  await store.open(false)
  const before = store.getSnapshot()
  await store.refresh()
  assert.equal(store.getSnapshot().columns, before.columns)
  title = 'otro'
  await store.refresh()
  const after = store.getSnapshot()
  assert.notEqual(after.columns[0], before.columns[0])
  assert.equal(after.columns[0].tasks[1], before.columns[0].tasks[1])
  assert.equal(after.columns[1], before.columns[1])
})

test('una lectura vieja que llega tarde no pisa a la nueva', async () => {
  const slow = deferred(), fast = deferred()
  const { store } = setup((n) => (n === 1 ? slow.promise : fast.promise))
  store.refresh(); store.refresh()
  const fresh = board(); fresh.tasks = [task('nueva', 'a', 0)]
  fast.resolve(fresh); await tick()
  slow.resolve(board()); await tick()
  assert.deepEqual(ids(store, 'a'), ['nueva'])
})

test('una lectura que empezó antes de un movimiento no lo deshace en pantalla', async () => {
  const stale = deferred(), save = deferred()
  const moved = board(); moved.tasks[0].column_id = 'b'; moved.tasks[0].orden = 1
  const { store, loads } = setup((n) => (n === 1 ? Promise.resolve(board()) : n === 2 ? stale.promise : Promise.resolve(moved)))
  await store.open(false)
  store.refresh()
  const write = store.write({ key: 't1', ...taskPatch(store.getData(), 't1', { column_id: 'b', orden: 1 }), commit: () => save.promise })
  assert.deepEqual(ids(store, 'b'), ['t3', 't1'], 'se mueve sin esperar la red')
  stale.resolve(board()); await tick()
  assert.deepEqual(ids(store, 'b'), ['t3', 't1'])
  save.resolve(); await write; await tick()
  assert.deepEqual(ids(store, 'b'), ['t3', 't1'])
  assert.equal(loads.length, 3, 'relee al terminar de guardar')
})

test('si falla una acción vuelve solo ese cambio y el tablero sigue visible', () => quiet(async () => {
  const save = deferred(), never = deferred()
  const { store } = setup((n) => (n === 1 ? Promise.resolve(board()) : never.promise))
  await store.open(false)
  const failing = store.write({ key: 't1', ...taskPatch(store.getData(), 't1', { column_id: 'b', orden: 1 }), commit: () => save.promise })
  await store.write({ key: 't2', ...taskPatch(store.getData(), 't2', { titulo: 'editada' }), commit: async () => {} })
  save.reject(Object.assign(new Error('x'), { code: '42501' }))
  assert.deepEqual(await failing, { ok: false, error: 'No tenés permiso para hacer este cambio.' })
  assert.deepEqual(ids(store, 'a'), ['t1', 't2'])
  assert.equal(store.getData().tasks[1].titulo, 'editada')
  assert.equal(store.getSnapshot().loadError, null)
}))

test('un fallo no deshace un cambio posterior del mismo campo y las escrituras salen en orden', () => quiet(async () => {
  const first = deferred(), never = deferred(), sent = []
  const { store } = setup((n) => (n === 1 ? Promise.resolve(board()) : never.promise))
  await store.open(false)
  const a = store.write({ key: 't1', ...taskPatch(store.getData(), 't1', { priority: 'P1' }), commit: () => { sent.push('P1'); return first.promise } })
  const b = store.write({ key: 't1', ...taskPatch(store.getData(), 't1', { priority: 'P2' }), commit: async () => { sent.push('P2') } })
  await tick()
  assert.deepEqual(sent, ['P1'])
  first.reject(new Error('Failed to fetch'))
  assert.equal((await a).error, 'No hay conexión con el sistema.')
  await b
  assert.deepEqual(sent, ['P1', 'P2'])
  assert.equal(store.getData().tasks[0].priority, 'P2')
}))

test('reordenar aplica el orden pedido y se deshace completo', () => {
  const data = board()
  const { apply, revert } = taskPlacement(data, 't3', 'a', ['t1', 't3', 't2'])
  const next = apply(data)
  assert.deepEqual(next.tasks.map((t) => [t.id, t.column_id, t.orden]), [['t1', 'a', 0], ['t2', 'a', 2], ['t3', 'a', 1]])
  assert.deepEqual(revert(next).tasks, data.tasks)
})

test('si falla la actualización queda lo último visto; si falla la primera carga hay error', () => quiet(async () => {
  const { store } = setup(async (n) => { if (n > 1) throw new Error('Failed to fetch'); return board() })
  await store.open(false); await store.refresh()
  assert.equal(store.getSnapshot().loaded, true)
  assert.equal(store.getSnapshot().columns.length, 2)
  assert.match(store.getSnapshot().loadError, /conexión/)
  const failed = setup(async () => { throw new Error('Failed to fetch') }).store
  await failed.open(false)
  assert.equal(failed.getSnapshot().loaded, false)
}))

test('las miniaturas llegan después y su falla no afecta al tablero', async () => {
  const signing = deferred()
  const { store } = setup(undefined, {
    signThumbnails: () => signing.promise,
    applyThumbnails: (tasks) => (signing.done ? tasks.map((t) => ({ ...t, thumb: true })) : tasks),
  })
  await store.open(false)
  assert.equal(store.getSnapshot().loaded, true)
  signing.done = true; signing.resolve(); await tick()
  assert.equal(store.getData().tasks[0].thumb, true)
  const broken = setup(undefined, { signThumbnails: async () => { throw new Error('504') } }).store
  await broken.open(false); await tick()
  assert.equal(broken.getSnapshot().loadError, null)
})

test('los errores técnicos no llegan en inglés a la persona', () => {
  assert.equal(describeError({ code: 'PGRST204', message: "Could not find the 'x' column" }), 'El sistema no pudo guardar el cambio.')
  assert.equal(describeError({ code: 'P0001', message: 'La columna ya no existe.' }), 'La columna ya no existe.')
  assert.equal(describeError(new DOMException('signal timed out', 'TimeoutError')), 'La conexión tardó demasiado.')
})

test('lo que guarda la ficha se ve al instante y una lectura anterior no lo pisa', async () => {
  const stale = deferred()
  const saved = board(); saved.tasks[0].titulo = 'desde la ficha'
  const { store } = setup((n) => (n === 1 ? Promise.resolve(board()) : n === 2 ? stale.promise : Promise.resolve(saved)))
  await store.open(false)
  store.refresh()
  store.applySaved((data) => ({ ...data, tasks: applyTaskPatchToList(data.tasks, 't1', { titulo: 'desde la ficha' }) }))
  const title = () => store.getData().tasks.find((item) => item.id === 't1').titulo
  assert.equal(title(), 'desde la ficha')
  stale.resolve(board()); await tick(); await tick()
  assert.equal(title(), 'desde la ficha')
})

test('la tarjeta no deja en la ficha una descripción recortada', () => {
  rememberTasks([task('k', 'a', 0, { descripcion: 'texto completo', social_copy: 'copy' })])
  rememberColumns([{ ...column('b', 1), tasks: [task('k', 'b', 3, { descripcion: 'texto…' }), task('x', 'b', 4, { descripcion: 'otro…' })] }])
  const known = getKnownTask('k')
  assert.deepEqual([known.descripcion, known.social_copy, known.column_id], ['texto completo', 'copy', 'b'])
  assert.equal(getKnownTask('x'), null)
})
