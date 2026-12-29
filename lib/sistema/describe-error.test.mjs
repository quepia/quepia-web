import test from 'node:test'
import assert from 'node:assert/strict'
import { describeError, UserError } from './describe-error.ts'

test('traduce los errores conocidos y nunca muestra texto técnico', () => {
  assert.match(describeError({ code: '23505', message: 'duplicate key value' }), /Ya existe/)
  assert.match(describeError(new TypeError('Failed to fetch')), /conexión/)
  assert.match(describeError({ message: 'new row violates row-level security policy' }), /permiso/)
  assert.match(describeError({ code: 'XX000', message: 'internal thing' }), /inesperado/)
  assert.match(describeError(undefined), /inesperado/)
})

test('respeta los mensajes escritos para la persona', () => {
  assert.equal(describeError(new UserError('El saldo cambió.')), 'El saldo cambió.')
  assert.equal(describeError({ code: 'P0001', message: 'El cobro ya tiene factura.' }), 'El cobro ya tiene factura.')
})
