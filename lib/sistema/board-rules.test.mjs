import test from 'node:test'
import assert from 'node:assert/strict'
import { findMoveBlocker, orderWithTaskAt, sortTasks } from './board-rules.ts'

const task = (id, extra = {}) => ({ id, titulo: id, column_id: 'a', orden: 0, priority: 'P4', completed: false, created_at: '', ...extra })
const column = (id, tasks = [], extra = {}) => ({ id, nombre: id, wip_limit: null, tasks, ...extra })

test('ordena por vencimiento, prioridad o a mano', () => {
  const list = [task('sin', { orden: 0 }), task('p1', { orden: 1, priority: 'P1' }), task('hoy', { orden: 2, deadline: '2026-12-29T12:00:00+00:00' })]
  const ids = (order) => sortTasks(list, order).map((t) => t.id)
  assert.deepEqual(ids('deadline'), ['hoy', 'p1', 'sin'])
  assert.deepEqual(ids('priority'), ['p1', 'sin', 'hoy'])
  assert.deepEqual(ids('manual'), ['sin', 'p1', 'hoy'])
})

test('ubica una tarea antes de otra o al final', () => {
  const list = ['a', 'b', 'c'].map((id) => task(id))
  assert.deepEqual(orderWithTaskAt(list, 'c', 'a'), ['c', 'a', 'b'])
  assert.deepEqual(orderWithTaskAt(list, 'a', null), ['b', 'c', 'a'])
  assert.deepEqual(orderWithTaskAt(list, 'nueva', 'b'), ['a', 'nueva', 'b', 'c'])
})

test('el límite de la columna no cuenta las completadas', () => {
  const moving = task('m')
  const target = column('b', [task('x', { completed: true }), task('y')], { wip_limit: 2 })
  assert.equal(findMoveBlocker(moving, target, [column('a', [moving]), target]), null)
  target.tasks.push(task('z'))
  assert.match(findMoveBlocker(moving, target, [column('a', [moving]), target]).title, /completa/)
})

test('explica las dependencias y subtareas pendientes sin consultar la red', () => {
  const dependency = task('previa')
  const moving = task('m', { dependency_ids: ['previa'] })
  const last = column('fin'); const middle = column('medio')
  const first = column('a', [dependency, moving])
  assert.match(findMoveBlocker(moving, middle, [first, middle, last]).description, /«previa»/)
  dependency.completed = true
  assert.equal(findMoveBlocker(moving, middle, [first, middle, last]), null)
  const blocked = task('s', { blocking_subtasks: true, subtasks: [{ completed: false }, { completed: true }] })
  assert.equal(findMoveBlocker(blocked, middle, [first, middle, last]), null)
  assert.match(findMoveBlocker(blocked, last, [first, middle, last]).description, /1 subtarea /)
})
