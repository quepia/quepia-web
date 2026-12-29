import test from 'node:test'
import assert from 'node:assert/strict'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const NOW = Date.parse('2026-12-29T15:00:00Z')
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString()
const record = (version, access, status, minutes = 0) =>
  ({ asset_version_id: version, client_access_id: access, status, updated_at: ago(minutes) })

const { planDeliveries, versionsFullyDelivered } = projectModule('lib/sistema/delivery-plan.ts')

test('un reintento solo manda lo que falta a quien le falta', () => {
  const records = [record('v1', 'ana', 'sent'), record('v2', 'ana', 'sent'), record('v1', 'beto', 'sent'), record('v2', 'beto', 'failed')]
  assert.deepEqual(planDeliveries(['v1', 'v2'], ['ana', 'beto'], records, NOW), [{ accessId: 'beto', versionIds: ['v2'] }])
  assert.deepEqual(versionsFullyDelivered(['v1', 'v2'], ['ana', 'beto'], records), ['v1'])
})

test('un envío en curso no se repite, salvo que haya quedado colgado', () => {
  assert.deepEqual(planDeliveries(['v1'], ['ana'], [record('v1', 'ana', 'sending', 5)], NOW), [])
  assert.equal(planDeliveries(['v1'], ['ana'], [record('v1', 'ana', 'sending', 11)], NOW).length, 1)
})

test('sin destinatarios no hay nada entregado', () => {
  assert.deepEqual(versionsFullyDelivered(['v1'], [], []), [])
})

test('el portal entiende los dos nombres de campos y el comentario general', () => {
  const { normalizeAnnotation, isDeliverable, compareNewestFirst } = projectModule('lib/sistema/client-portal-payload.ts')
  const old = normalizeAnnotation({ id: 'a', x: 0, y: '40', content: 'Hola' }, 'v1')
  assert.deepEqual([old.x_percent, old.y_percent, old.contenido, old.asset_version_id], [0, 40, 'Hola', 'v1'])
  const general = normalizeAnnotation({ id: 'b', x_percent: null, contenido: 'General' }, 'v1')
  assert.deepEqual([general.x_percent, general.y_percent], [-1, -1])

  assert.equal(isDeliverable({ id: '1', current_version_id: 'v', storage_path: 'x' }), true)
  assert.equal(isDeliverable({ id: '1', current_version_id: 'v', storage_path: 'x', access_revoked: true }), false)
  assert.equal(isDeliverable({ id: '1', storage_path: 'x' }), false)

  const rows = [{ id: 'sin fecha' }, { id: 'vieja', version_created_at: ago(90) }, { id: 'nueva', asset_created_at: ago(1) }]
  assert.deepEqual(rows.sort(compareNewestFirst).map((row) => row.id), ['nueva', 'vieja', 'sin fecha'])
})

test('la sesión nunca dura más que el acceso', () => {
  const { sessionExpiry } = projectModule('lib/sistema/auth/client-session.ts', {
    '@/lib/sistema/supabase/admin': {}, 'next/headers': {}, 'server-only': {},
  })
  const soon = new Date(NOW + 60_000).toISOString()
  assert.equal(sessionExpiry(7, soon, NOW), soon)
  assert.equal(sessionExpiry(7, null, NOW), new Date(NOW + 7 * 86400_000).toISOString())
  assert.equal(sessionExpiry(7, ago(1), NOW), null)
})

test('el copy conserva los párrafos al separar hashtags', () => {
  const { splitSocialCopy } = projectModule('lib/sistema/social-copy.ts')
  assert.deepEqual(splitSocialCopy('Primera línea\n\nSegunda #niñez #Quepia_ok'), { hashtags: ['#niñez', '#Quepia_ok'], text: 'Primera línea\n\nSegunda' })
  assert.deepEqual(splitSocialCopy(null), { hashtags: [], text: '' })
})

test('el brief solo manda lo que cambió y permite vaciar un campo', () => {
  const { changedBriefFields } = projectModule('lib/sistema/hooks/useClientBrief.ts', { '@/lib/sistema/supabase/client': {} })
  assert.deepEqual(changedBriefFields({ a: '', b: 'x', c: ['1'], d: undefined }, { a: null, b: 'x', c: ['1'], d: 'queda' }), {})
  assert.deepEqual(changedBriefFields({ a: '', c: ['2'] }, { a: 'antes', c: ['1'] }), { a: '', c: ['2'] })
})

test('un carrusel mantiene el orden elegido y un grupo propio', () => {
  const { planCarousel } = projectModule('lib/sistema/asset-upload.ts', {
    '@/lib/sistema/supabase/client': {}, '@/lib/sistema/actions/assets': {},
    './supabase/client': {}, './actions/assets': {},
  })
  const files = [{ name: 'b.jpg' }, { name: 'a.jpg' }]
  const plan = planCarousel(files, ' Verano ')
  assert.deepEqual(plan.items.map((item) => [item.file.name, item.groupOrder, item.assetName]), [['b.jpg', 0, 'Verano (1/2)'], ['a.jpg', 1, 'Verano (2/2)']])
  assert.notEqual(plan.groupId, planCarousel(files).groupId)
})
