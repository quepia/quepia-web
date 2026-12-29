import test from "node:test"
import assert from "node:assert/strict"
import { createEditorialDb } from "./editorial-harness.mjs"

const db = await createEditorialDb()
const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0]

test("usa la zona guardada y Córdoba por defecto", async () => {
  for (const [input, expected] of [
    ["America/New_York", "America/New_York"],
    [" UTC ", "UTC"],
    [null, "America/Argentina/Cordoba"],
    ["  ", "America/Argentina/Cordoba"],
  ]) {
    assert.equal(await one("SELECT private.editorial_effective_timezone($1)", [input]), expected)
  }
  assert.equal(
    await one("SELECT private.editorial_format_local('2026-12-29T15:00:00Z', NULL)"),
    "2026-12-29T12:00:00-03:00",
  )
})

test("una zona inválida se rechaza al guardar el proyecto", async () => {
  await assert.rejects(
    db.query("INSERT INTO public.sistema_projects(nombre, timezone) VALUES ('x', 'Marte/Olimpo')"),
    /Zona horaria no válida/,
  )
})

// La consulta a pg_timezone_names relee los archivos de zonas en cada llamada.
test("no vuelve a consultar el catálogo de zonas por tarjeta", async () => {
  const body = await one("SELECT prosrc FROM pg_proc WHERE proname = 'editorial_effective_timezone'")
  assert.doesNotMatch(body, /pg_timezone_names/)
})
