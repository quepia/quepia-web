import assert from 'node:assert/strict'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const PROJECT = 'p-1'
const TASK = 't-1'

// Base en memoria con el subconjunto del query builder de Supabase que usa el módulo.
function memoryDb(tables, { missingTables = [] } = {}) {
  const writes = []
  function from(table) {
    const filters = []
    let update = null
    let insert = null
    let limitValue = Infinity
    const run = () => {
      if (missingTables.includes(table)) return { data: null, error: { code: '42P01', message: `relation ${table} does not exist` } }
      if (insert) { writes.push({ table, insert }); return { data: null, error: { message: 'insert not allowed in test' } } }
      const rows = (tables[table] || []).filter((row) => filters.every((fn) => fn(row)))
      if (update) {
        for (const row of rows) Object.assign(row, update)
        writes.push({ table, update, ids: rows.map((row) => row.id) })
        return { data: rows.map((row) => ({ id: row.id })), error: null }
      }
      return { data: rows.slice(0, limitValue).map((row) => ({ ...row })), error: null }
    }
    const query = {
      select() { return query },
      insert(value) { insert = value; return query },
      update(value) { update = value; return query },
      eq(column, value) { filters.push((row) => row[column] === value); return query },
      gte(column, value) { filters.push((row) => row[column] != null && row[column] >= value); return query },
      lte(column, value) { filters.push((row) => row[column] != null && row[column] <= value); return query },
      in(column, values) { filters.push((row) => values.includes(row[column])); return query },
      not(column, op, value) { filters.push((row) => !(op === 'is' && value === null && row[column] == null)); return query },
      order() { return query },
      limit(value) { limitValue = value; return query },
      then(resolve, reject) { try { resolve(run()) } catch (error) { reject(error) } },
    }
    return query
  }
  return { db: { from }, writes }
}

class ZernioApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

function load(db, provider) {
  const calls = []
  const zernioRequest = async (path, options = {}) => {
    calls.push({ path, method: options.method || 'GET', body: options.body })
    return provider(path, options)
  }
  const mod = projectModule('lib/zernio/list-publications.ts', {
    '@/lib/sistema/supabase/admin': { createAdminClient: () => db },
    './client': { zernioRequest, ZernioApiError },
  })
  return { mod, calls }
}

function publication(overrides = {}) {
  return {
    id: 'pub-1',
    project_id: PROJECT,
    task_id: TASK,
    zernio_post_id: 'z-1',
    content: 'Copy',
    scheduled_for: '2026-12-10T22:00:00.000Z',
    timezone: 'America/Argentina/Cordoba',
    status: 'scheduled',
    account_ids: ['ig-acc'],
    asset_ids: [],
    platform_results: [],
    error_message: null,
    created_at: '2026-12-09T10:00:00.000Z',
    updated_at: '2026-12-09T10:00:00.000Z',
    ...overrides,
  }
}

const nativeFacebookTarget = {
  task_id: TASK,
  publication_id: null,
  platform: 'facebook',
  provider_account_id: 'fb-page',
  replication_mode: 'meta_native_crosspost',
  is_active_attempt: true,
  status: 'unverifiable',
  evidence_type: 'none',
  unverifiable_reason: null,
  public_url: null,
  platform_post_id: null,
  published_at: null,
  error_message: null,
  last_verified_at: null,
}

const instagramPublished = {
  post: {
    status: 'published',
    scheduledFor: '2026-12-10T22:00:00Z',
    platforms: [{
      platform: 'instagram',
      accountId: { _id: 'ig-acc' },
      status: 'published',
      platformPostId: '17890000000',
      platformPostUrl: 'https://www.instagram.com/reel/abc/',
      publishedAt: '2026-12-10T22:00:05Z',
    }],
  },
}

test('refresca desde Zernio ANTES de filtrar: un post recién publicado aparece al pedir "published"', async () => {
  const { db } = memoryDb({ sistema_zernio_publications: [publication()], sistema_task_publication_targets: [] })
  const { mod } = load(db, async () => instagramPublished)
  const result = await mod.listProjectPublications({ project_id: PROJECT, task_id: TASK, statuses: ['published'] })
  assert.equal(result.publications.length, 1)
  assert.equal(result.publications[0].status, 'published')
  assert.equal(result.publications[0].sync_outcome, 'verified')
  const [ig] = result.publications[0].destinations
  assert.equal(ig.verification_status, 'published')
  assert.equal(ig.public_url, 'https://www.instagram.com/reel/abc/')
})

test('Instagram publicado + réplica nativa de Facebook sin confirmar: Facebook queda «sin verificar» y no se crea otro post', async () => {
  const { db, writes } = memoryDb({
    sistema_zernio_publications: [publication()],
    sistema_task_publication_targets: [nativeFacebookTarget],
  })
  const { mod, calls } = load(db, async () => instagramPublished)
  const result = await mod.listProjectPublications({ project_id: PROJECT, task_id: TASK })

  const destinations = result.publications[0].destinations
  assert.equal(destinations.length, 2)
  const ig = destinations.find((item) => item.platform === 'instagram')
  const fb = destinations.find((item) => item.platform === 'facebook')
  assert.equal(ig.verification_status, 'published')
  assert.equal(ig.verification_label, 'publicado')
  assert.equal(fb.origin, 'meta_native_crosspost')
  assert.equal(fb.verification_status, 'unverifiable')
  assert.equal(fb.verification_label, 'sin verificar')
  assert.equal(fb.reason, 'facebook_replication_not_verifiable_in_provider')
  assert.equal(fb.public_url, null)
  assert.equal(fb.error_message, null)

  // Solo lecturas al proveedor y ninguna fila nueva: no se publica ni se duplica.
  assert.deepEqual(calls.map((call) => `${call.method} ${call.path}`), ['GET /posts/z-1'])
  assert.equal(calls.every((call) => call.body === undefined), true)
  assert.equal(writes.some((write) => write.insert), false)
  assert.deepEqual(writes.map((write) => write.table), ['sistema_zernio_publications'])
})

test('una réplica nativa vinculada explícitamente sí cuenta como publicada', async () => {
  const linked = {
    ...nativeFacebookTarget,
    status: 'published',
    evidence_type: 'explicit_link',
    public_url: 'https://www.facebook.com/reel/1',
    platform_post_id: 'fb-1',
    last_verified_at: '2026-12-10T22:10:00.000Z',
  }
  const { db } = memoryDb({ sistema_zernio_publications: [publication()], sistema_task_publication_targets: [linked] })
  const { mod } = load(db, async () => instagramPublished)
  const result = await mod.listProjectPublications({ project_id: PROJECT, task_id: TASK })
  const fb = result.publications[0].destinations.find((item) => item.platform === 'facebook')
  assert.equal(fb.verification_status, 'published')
  assert.equal(fb.public_url, 'https://www.facebook.com/reel/1')
})

test('Instagram publicado + Facebook vía Zernio fallido: ambos resultados con enlace y motivo', async () => {
  const { db } = memoryDb({
    sistema_zernio_publications: [publication({ account_ids: ['ig-acc', 'fb-acc'] })],
    sistema_task_publication_targets: [],
  })
  const { mod } = load(db, async () => ({
    post: {
      status: 'partial',
      platforms: [
        instagramPublished.post.platforms[0],
        { platform: 'facebook', accountId: 'fb-acc', status: 'failed', errorMessage: 'Token de página vencido' },
      ],
    },
  }))
  const result = await mod.listProjectPublications({ project_id: PROJECT, statuses: ['partial'] })
  assert.equal(result.publications.length, 1)
  const [ig, fb] = result.publications[0].destinations
  assert.equal(ig.verification_status, 'published')
  assert.equal(ig.public_url, 'https://www.instagram.com/reel/abc/')
  assert.equal(fb.verification_status, 'failed')
  assert.equal(fb.error_message, 'Token de página vencido')
  assert.equal(result.publications[0].error_message, 'Token de página vencido')
})

test('si Zernio no responde, nada se marca publicado ni fallido y el filtro no lo incluye como publicado', async () => {
  const { db, writes } = memoryDb({
    sistema_zernio_publications: [publication()],
    sistema_task_publication_targets: [nativeFacebookTarget],
  })
  const { mod } = load(db, async () => { throw new Error('timeout') })
  const published = await mod.listProjectPublications({ project_id: PROJECT, statuses: ['published'] })
  assert.equal(published.publications.length, 0)
  assert.equal(published.sync.failed, 1)

  const all = await mod.listProjectPublications({ project_id: PROJECT })
  const statuses = all.publications[0].destinations.map((item) => item.verification_status)
  assert.deepEqual(statuses, ['unverifiable', 'unverifiable'])
  assert.equal(all.publications[0].destinations[0].reason, 'provider_sync_failed')
  assert.equal(writes.length, 0)
})

test('"published" sin ID ni URL del post en el proveedor no confirma publicación', async () => {
  const { db } = memoryDb({ sistema_zernio_publications: [publication()], sistema_task_publication_targets: [] })
  const { mod } = load(db, async () => ({
    post: { status: 'published', platforms: [{ platform: 'instagram', accountId: 'ig-acc', status: 'published' }] },
  }))
  const result = await mod.listProjectPublications({ project_id: PROJECT })
  const [ig] = result.publications[0].destinations
  assert.equal(ig.verification_status, 'unverifiable')
  assert.equal(ig.reason, 'published_without_provider_evidence')
})

test('una fila actualizada por un webhook durante la consulta no se pisa', async () => {
  const row = publication()
  const tables = { sistema_zernio_publications: [row], sistema_task_publication_targets: [] }
  const { db } = memoryDb(tables)
  const { mod } = load(db, async () => {
    // Llega un webhook más reciente mientras se consultaba a Zernio.
    Object.assign(row, { status: 'failed', updated_at: '2026-12-10T22:01:00.000Z', error_message: 'webhook' })
    return { post: { status: 'scheduled', platforms: [] } }
  })
  const result = await mod.listProjectPublications({ project_id: PROJECT })
  assert.equal(result.publications[0].sync_outcome, 'superseded')
  assert.equal(result.publications[0].status, 'failed')
  assert.equal(result.publications[0].error_message, 'webhook')
})

test('sin la tabla de destinos (migración pendiente) la cobertura externa es «desconocido»', async () => {
  const { db } = memoryDb(
    { sistema_zernio_publications: [publication({ status: 'published', zernio_post_id: 'z-1', platform_results: instagramPublished.post.platforms })] },
    { missingTables: ['sistema_task_publication_targets'] },
  )
  const { mod, calls } = load(db, async () => instagramPublished)
  const result = await mod.listProjectPublications({ project_id: PROJECT })
  assert.equal(calls.length, 0)
  assert.equal(result.sync.external_destinations_coverage, 'desconocido')
  assert.equal(result.publications[0].destinations[0].verification_status, 'published')
})
