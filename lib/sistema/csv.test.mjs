import test from "node:test"
import assert from "node:assert/strict"
import { toCsv } from "./csv.ts"

test("escapa comillas y separadores, y no deja fórmulas activas", () => {
  const csv = toCsv([['Pago "final", noviembre', "=SUMA(A1)", -1500.5, null]])
  assert.match(csv, /"Pago ""final"", noviembre"/)
  assert.doesNotMatch(csv, /(^|[,;"])=SUMA/)
  assert.match(csv, /-1500/)
})
