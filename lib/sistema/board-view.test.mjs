import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_FILTER, cardLabels, cardTitle, columnLabel, dateGroup, matchesFilter, nextDateKey, reviewState, shortDay, taskDates, taskFormat } from './board-view.ts'

const TODAY = '2026-12-29'
const task = (titulo, extra = {}) => ({ titulo, labels: [], task_type: null, deadline: null, due_date: null, planned_publish_at: null, assets: [], completed: false, assignee_id: null, descripcion: null, ...extra })

test('reconoce el formato por tipo, título o etiqueta', () => {
  assert.equal(taskFormat(task('REEL · La fila')), 'reel')
  assert.equal(taskFormat(task('Idea reel — POV: el río')), 'reel')
  assert.equal(taskFormat(task('HISTORIA VIDEO "¡Feliz 2027!" (01/01)')), 'story')
  assert.equal(taskFormat(task('Checklist', { labels: ['Diciembre', 'Carrusel'] })), 'carousel')
  assert.equal(taskFormat(task('Cualquiera', { task_type: 'diseno' })), 'diseno')
  assert.equal(taskFormat(task('Reeleer el contrato')), null)
})

test('el título no repite formato ni fecha, pero no esconde una fecha distinta', () => {
  const planned_publish_at = '2027-01-01T12:00:00+00:00'
  assert.equal(cardTitle(task('HISTORIA VIDEO "¡Feliz 2027!" (01/01)', { planned_publish_at })), '¡Feliz 2027!')
  assert.equal(cardTitle(task('REEL · Dejá en el 2026 (30/12)', { planned_publish_at })), 'Dejá en el 2026 (30/12)')
  assert.equal(cardTitle(task('Historia 01/01 · Que el 2027 los encuentre juntos', { planned_publish_at })), 'Que el 2027 los encuentre juntos')
  assert.equal(cardTitle(task('Historia 31/12 · La noche', { planned_publish_at })), 'Historia 31/12 · La noche')
  assert.equal(cardTitle(task('Saludo · Feliz Navidad (feed + historia)')), 'Saludo · Feliz Navidad (feed + historia)')
  assert.equal(cardTitle(task('Reel ·')), 'Reel ·')
  // El tipo elegido a mano dice otra cosa: el título queda como está.
  assert.equal(cardTitle(task('Reel · Portada', { task_type: 'diseno' })), 'Reel · Portada')
})

test('las etiquetas dejan afuera el formato y el mes que ya se ven', () => {
  const labels = ['Reel', 'guion', 'Diciembre', 'Enero']
  assert.deepEqual(cardLabels(task('x', { labels, deadline: '2026-12-30T12:00:00' })), ['guion', 'Enero'])
  assert.deepEqual(cardLabels(task('x', { labels })), ['guion', 'Diciembre', 'Enero'])
})

test('la salida se lee en hora de Córdoba y manda lo que pasa primero', () => {
  const night = task('x', { planned_publish_at: '2027-01-01T01:30:00+00:00' })
  assert.deepEqual(taskDates(night).publish, { key: '2026-12-31', time: '22:30' })
  assert.equal(nextDateKey({ ...night, deadline: '2026-12-30T12:00:00' }), '2026-12-30')
  assert.equal(nextDateKey(task('x', { planned_publish_at: 'roto' })), null)
})

test('agrupa y nombra los días', () => {
  const group = (deadline) => dateGroup(task('x', { deadline }), TODAY)
  assert.deepEqual(['2026-12-28', '2026-12-29', '2027-01-05', '2027-01-06', null].map(group), ['late', 'today', 'week', 'later', 'none'])
  assert.equal(shortDay('2026-12-30', TODAY), 'Mañana')
  assert.match(shortDay('2027-01-02', TODAY), /^sáb 2$/)
  assert.match(shortDay('2027-01-14', TODAY), /14.*ene/)
})

test('las columnas en mayúsculas se leen como texto normal', () => {
  assert.equal(columnLabel('EN EDICION'), 'En edición')
  assert.equal(columnLabel('PLANIFICACIÓN'), 'Planificación')
  assert.equal(columnLabel('Fijos mensuales'), 'Fijos mensuales')
  assert.equal(columnLabel('QA'), 'QA')
})

test('los filtros se combinan y la búsqueda ignora tildes', () => {
  const item = task('REEL · Mirá el río', { assets: [{ approval_status: 'changes_requested' }], deadline: '2026-12-20', labels: ['guion'] })
  const match = (extra) => matchesFilter(item, { ...EMPTY_FILTER, ...extra }, TODAY)
  assert.equal(reviewState(item), 'changes')
  assert.ok(match({}) && match({ text: 'GUIÓN rio' }) && match({ focus: 'late', format: 'reel' }) && match({ focus: 'review', person: 'none' }))
  assert.ok(!match({ text: 'mar' }) && !match({ focus: 'soon' }) && !match({ person: 'u1' }) && !match({ format: 'story' }))
})
