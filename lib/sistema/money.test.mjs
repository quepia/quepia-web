import test from 'node:test'
import assert from 'node:assert/strict'
import { moneyToInput, parseMoney } from './money.ts'

test('lee importes con formato argentino', () => {
  const cases = {
    '150.000': 150000,
    '150.000,50': 150000.5,
    '1.234.567': 1234567,
    '$ 1.500': 1500,
    'US$ 20,5': 20.5,
    '1050,5': 1050.5,
    '1050,375': 1050.375,
    '20.00': 20,
    '20.5': 20.5,
    '1050.5': 1050.5,
    '0.500': 0.5,
    '0,75': 0.75,
    '1,234.50': 1234.5,
    '608000': 608000,
    '-1.500': -1500,
    '0': 0,
  }
  for (const [text, expected] of Object.entries(cases)) assert.equal(parseMoney(text), expected, text)
})

test('rechaza lo que no es un importe claro', () => {
  for (const text of ['', ' ', 'abc', '1,500', '1.2.3', '1.50.000', '12a', ',5', '1,2,3', null, undefined, NaN]) {
    assert.equal(parseMoney(text), null, String(text))
  }
})

test('editar un importe guardado no lo cambia', () => {
  for (const amount of [0, 150, 1050.5, 1050.37, 20, 150000, 608000.01, -1.36]) {
    assert.equal(parseMoney(moneyToInput(amount)), amount)
  }
  assert.equal(parseMoney(moneyToInput('20.00')), 20)
  assert.equal(moneyToInput(null), '')
})
