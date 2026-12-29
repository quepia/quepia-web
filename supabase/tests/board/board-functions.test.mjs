import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const migration = readFileSync(new URL('../../migrations/20261229172011_board_archive_and_order.sql', import.meta.url), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROJECT = id(1), A = id(10), B = id(11), OTHER = id(12)

// Una sola base para todo el archivo (arrancar PGlite es lo lento); cada caso
// vuelve a cargar los mismos datos.
const shared = (async () => {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.sistema_columns (id UUID PRIMARY KEY, project_id UUID NOT NULL);
    CREATE TABLE public.sistema_tasks (
      id UUID PRIMARY KEY, project_id UUID NOT NULL,
      column_id UUID NOT NULL REFERENCES public.sistema_columns(id) ON DELETE CASCADE,
      descripcion TEXT, orden INTEGER DEFAULT 0, completed BOOLEAN DEFAULT false);`)
  await db.exec(migration)
  return db
})()

async function database() {
  const db = await shared
  await db.exec(`
    TRUNCATE public.sistema_columns CASCADE;
    INSERT INTO public.sistema_columns VALUES ('${A}','${PROJECT}'),('${B}','${PROJECT}'),('${OTHER}','${id(2)}');
    INSERT INTO public.sistema_tasks (id, project_id, column_id, orden, completed) VALUES
      ('${id(100)}','${PROJECT}','${A}',0,false),('${id(101)}','${PROJECT}','${A}',1,false),
      ('${id(102)}','${PROJECT}','${A}',2,false),('${id(103)}','${PROJECT}','${B}',0,true);`)
  return db
}
const order = async (db, column) => (await db.query('SELECT id FROM sistema_tasks WHERE column_id=$1 AND NOT completed ORDER BY orden', [column])).rows.map((r) => r.id)
const place = (db, task, column, ids) => db.query('SELECT public.sistema_place_task($1,$2,$3::uuid[])', [task, column, `{${ids.join(',')}}`])

test('reordena dentro de la columna y mueve a otra en una posición', async () => {
  const db = await database()
  await place(db, id(102), A, [id(102), id(100), id(101)])
  assert.deepEqual(await order(db, A), [id(102), id(100), id(101)])
  await place(db, id(100), B, [id(100)])
  assert.deepEqual(await order(db, A), [id(102), id(101)])
  assert.deepEqual(await order(db, B), [id(100)])
})

test('no mueve a columnas de otro proyecto ni con un orden incompleto', async () => {
  const db = await database()
  await assert.rejects(place(db, id(100), OTHER, [id(100)]), /no tenés permiso/)
  await assert.rejects(place(db, id(100), id(99), [id(100)]), /ya no existe/)
  await assert.rejects(place(db, id(100), A, [id(101)]), /no incluye/)
})

test('solo se archivan completadas y reabrir las devuelve al tablero', async () => {
  const db = await database()
  await db.exec('UPDATE sistema_tasks SET archived_at = now()')
  const archived = async () => (await db.query('SELECT id FROM sistema_tasks WHERE archived_at IS NOT NULL')).rows.map((r) => r.id)
  assert.deepEqual(await archived(), [id(103)])
  await db.exec('UPDATE sistema_tasks SET completed = false')
  assert.deepEqual(await archived(), [])
})

test('eliminar una columna nunca arrastra tareas', async () => {
  const db = await database()
  const remove = async (column, to = null) => (await db.query('SELECT public.sistema_delete_empty_column($1,$2) AS r', [column, to])).rows[0].r
  assert.deepEqual(await remove(A), { open: 3, completed: 0, deleted: false })
  assert.deepEqual(await remove(B), { open: 0, completed: 1, deleted: false })
  assert.equal((await remove(B, A)).deleted, true)
  assert.equal((await db.query('SELECT count(*)::int n FROM sistema_tasks')).rows[0].n, 4)
  await assert.rejects(remove(B), /ya no existe/)
})
