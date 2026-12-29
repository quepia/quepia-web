import assert from 'node:assert/strict'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const { publishRequestId, forgetPublishRequest, isUncertainPublish } = projectModule('lib/zernio/publish-request.ts')
const memory = () => {
  const data = new Map()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) }
}

test('repetir el mismo pedido usa la misma clave; otro pedido o tarea, otra', () => {
  const store = memory()
  let n = 0
  const create = () => `id-${++n}`
  assert.equal(publishRequestId(store, 't1', 'a', create), 'id-1')
  assert.equal(publishRequestId(store, 't1', 'a', create), 'id-1')
  assert.equal(publishRequestId(store, 't2', 'a', create), 'id-2')
  assert.equal(publishRequestId(store, 't1', 'b', create), 'id-3')
  forgetPublishRequest(store, 't1')
  assert.equal(publishRequestId(store, 't1', 'b', create), 'id-4')
})

test('sin almacenamiento igual se puede publicar', () => {
  const broken = { getItem: () => '{', setItem: () => { throw new Error('lleno') }, removeItem: () => { throw new Error('no') } }
  assert.equal(publishRequestId(broken, 't', 'a', () => 'x'), 'x')
  forgetPublishRequest(broken, 't')
})

test('solo un corte o un envío sin confirmar quedan en duda', () => {
  assert.equal(isUncertainPublish(null), true)
  assert.equal(isUncertainPublish({ details: { outcome: 'unconfirmed' } }), true)
  assert.equal(isUncertainPublish({ publication: { status: 'preparing' } }), true)
  assert.equal(isUncertainPublish({ publication: { status: 'scheduled' } }), false)
  assert.equal(isUncertainPublish({ error: 'La fecha no es válida' }), false)
  assert.equal(isUncertainPublish({ details: { publication_status: 'failed' } }), false)
})
