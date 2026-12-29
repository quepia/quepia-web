import test from 'node:test'
import assert from 'node:assert/strict'
import { createTaskSaveQueue } from './task-save-queue.ts'
import { clearTaskDraft, getTaskDraft, setTaskDraft } from './task-drafts.ts'
import { applyRecentTaskPatches, applyTaskPatchToColumns, mergeTaskPatch, publishTaskPatch } from './task-sync.ts'
import { fromDateTimeInput, toDateTimeInput, formatCivilDate } from './zoned-datetime.ts'

const job = (field, value, run) => ({ field, label: field, value, run })
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }

test('Enter y pérdida de foco guardan una sola vez', async () => {
  const queue = createTaskSaveQueue()
  let calls = 0
  const run = async () => { calls += 1; return { ok: true } }
  await Promise.all([queue.save('a', job('titulo', 'x', run)), queue.save('a', job('titulo', 'x', run))])
  assert.equal(calls, 1)
  assert.equal(queue.getState('a').status, 'saved')
})

test('los guardados de una tarea salen en orden y el valor nuevo reemplaza al que espera', async () => {
  const queue = createTaskSaveQueue()
  const first = deferred()
  const written = []
  const write = (value, gate) => async () => { await gate; written.push(value); return { ok: true } }
  const a = queue.save('a', job('priority', 'P1', write('P1', first.promise)))
  await Promise.resolve()
  const b = queue.save('a', job('titulo', 'uno', write('uno')))
  const c = queue.save('a', job('titulo', 'dos', write('dos')))
  first.resolve()
  assert.deepEqual(await Promise.all([a, b, c]), [{ ok: true }, { ok: true, superseded: true }, { ok: true }])
  assert.deepEqual(written, ['P1', 'dos'])
})

test('un fallo queda visible en su tarea y se puede reintentar', async () => {
  const queue = createTaskSaveQueue()
  let fail = true
  const run = async () => { if (fail) throw new Error('sin red'); return { ok: true } }
  assert.deepEqual(await queue.save('a', job('copy', 'x', run)), { ok: false, error: 'sin red' })
  assert.equal(queue.getState('a').failed[0].error, 'sin red')
  assert.equal(queue.getState('b').status, 'idle')
  fail = false
  await queue.retry('a')
  assert.equal(queue.getState('a').status, 'saved')
})

test('los borradores no pasan de una tarea a otra ni se pierden si se siguió escribiendo', () => {
  setTaskDraft('a', 'comment', 'hola')
  assert.equal(getTaskDraft('b', 'comment'), undefined)
  setTaskDraft('a', 'comment', 'hola, ¿cómo va?')
  clearTaskDraft('a', 'comment', 'hola')
  assert.equal(getTaskDraft('a', 'comment'), 'hola, ¿cómo va?')
  clearTaskDraft('a', 'comment', 'hola, ¿cómo va?')
  assert.equal(getTaskDraft('a', 'comment'), undefined)
})

const board = () => [
  { id: 'c1', tasks: [{ id: 't', column_id: 'c1', titulo: 'viejo', orden: 1, priority: 'P4', assets: [{ id: 'x' }] }] },
  { id: 'c2', tasks: [{ id: 'u', column_id: 'c2', titulo: 'otra', orden: 2 }] },
]

test('un cambio confirmado no lo deshace una lectura anterior, pero sí manda una posterior', () => {
  const before = Date.now()
  publishTaskPatch('t', { titulo: 'nuevo' })
  assert.equal(applyRecentTaskPatches(board(), before)[0].tasks[0].titulo, 'nuevo')
  assert.equal(applyRecentTaskPatches(board(), Date.now() + 5)[0].tasks[0].titulo, 'viejo')
})

test('mover y eliminar se reflejan en las columnas', () => {
  const moved = applyTaskPatchToColumns(board(), 't', { column_id: 'c2' })
  assert.deepEqual(moved.map((c) => c.tasks.map((t) => t.id)), [[], ['t', 'u']])
  assert.deepEqual(moved[1].tasks[0].assets, [{ id: 'x' }])
  assert.deepEqual(applyTaskPatchToColumns(board(), 't', null)[0].tasks, [])
})

test('la miniatura de YouTube firmada no vuelve a la ruta privada', () => {
  const task = { type_metadata: { youtube: { thumbnail_path: 'p/a.jpg', thumbnail_url: 'https://firmada' } } }
  const same = mergeTaskPatch(task, { type_metadata: { youtube: { title: 'x', thumbnail_path: 'p/a.jpg', thumbnail_url: 'p/a.jpg' } } })
  assert.equal(same.type_metadata.youtube.thumbnail_url, 'https://firmada')
  const other = mergeTaskPatch(task, { type_metadata: { youtube: { thumbnail_path: 'p/b.jpg', thumbnail_url: 'p/b.jpg' } } })
  assert.equal(other.type_metadata.youtube.thumbnail_url, null)
})

test('la hora de Córdoba va y vuelve sin correrse, incluso a fin de año', () => {
  assert.equal(fromDateTimeInput('2026-12-31T21:30'), '2027-01-01T00:30:00.000Z')
  assert.equal(toDateTimeInput('2027-01-01T00:30:00.000Z'), '2026-12-31T21:30')
  assert.equal(formatCivilDate('2026-12-29'), '29/12/2026')
})
