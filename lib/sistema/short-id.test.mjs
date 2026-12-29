import assert from 'node:assert/strict'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const { shortIdRange } = projectModule('lib/sistema/short-id.ts')

test('un código corto cubre los UUID que empiezan igual', () => {
  assert.deepEqual(shortIdRange('A1B2c3d4'), { from: 'a1b2c3d4-0000-0000-0000-000000000000', to: 'a1b2c3d4-ffff-ffff-ffff-ffffffffffff' })
  const full = 'a1b2c3d4-1111-4222-8333-444455556666'
  assert.deepEqual(shortIdRange(full), { from: full, to: full })
})

test('lo que no es un código no busca nada', () => {
  for (const value of ['', 'a1', 'hola mundo', 'a1b2c3d4%', `${'a'.repeat(33)}`]) assert.equal(shortIdRange(value), null, value)
})
