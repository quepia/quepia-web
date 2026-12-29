import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test, { beforeEach } from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

// Recorre la ruta real /api/social/mcp/* con una base en memoria y Zernio
// simulado a nivel de red. Ninguna prueba sale a Internet.
process.env.ZERNIO_API_KEY = 'test-key'
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROJECT = id(1), TASK = id(2), USER = id(3), IMAGE = id(10), REEL = id(11), OTHER = id(12)
const IG = 'ig-acc', FB = 'fb-acc'
const inHours = (hours) => new Date(Math.floor(Date.now() / 1000) * 1000 + hours * 3600_000).toISOString()

let tables, zernio, authorization

function query(table) {
  const filters = []
  let action = 'select', values, order, limit = Infinity, single = null
  const run = () => {
    const all = (tables[table] ||= [])
    if (action === 'insert') {
      if (values.request_id && all.some((row) => row.request_id === values.request_id)) {
        return { data: null, error: { code: '23505', message: 'duplicate key' } }
      }
      const row = { id: crypto.randomUUID(), zernio_post_id: null, submitted_at: null, request_fingerprint: null, platform_results: [], error_message: null, created_at: new Date().toISOString(), ...values }
      all.push(row)
      return { data: single ? { ...row } : [{ ...row }], error: null }
    }
    let rows = all.filter((row) => filters.every((filter) => filter(row)))
    if (action === 'update') {
      const failure = tables.failUpdates?.(table, values)
      if (failure) return { data: null, error: { message: failure } }
      rows.forEach((row) => Object.assign(row, values))
    }
    if (order) rows = [...rows].sort((a, b) => String(a[order]) < String(b[order]) ? -1 : 1)
    rows = structuredClone(rows.slice(0, limit))
    return { data: single ? rows[0] ?? null : rows, error: null }
  }
  const where = (check) => (column, value) => { filters.push((row) => check(row[column] ?? null, value)); return builder }
  const builder = {
    select: () => builder,
    insert(value) { action = 'insert'; values = value; return builder },
    update(value) { action = 'update'; values = value; return builder },
    eq: where((a, b) => a === b), is: where((a, b) => a === b), in: where((a, b) => b.includes(a)),
    gt: where((a, b) => a !== null && Date.parse(a) > Date.parse(b)),
    gte: where((a, b) => a >= b), lte: where((a, b) => a <= b),
    not: (column, _op, value) => { filters.push((row) => (row[column] ?? null) !== value); return builder },
    order(column) { order ||= column; return builder },
    limit(value) { limit = value; return builder },
    single() { single = true; return builder }, maybeSingle() { single = true; return builder },
    then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
  }
  return builder
}
const db = { from: query, rpc: async () => ({ data: { ok: true }, error: null }) }

const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input)
  assert.equal(url.host, 'zernio.com', `salida de red inesperada: ${url}`)
  const path = url.pathname.replace('/api/v1', '')
  const method = options.method || 'GET'
  const call = { method, path, query: url.searchParams, headers: options.headers, body: options.body ? JSON.parse(options.body) : null }
  zernio.calls.push(call)
  if (path === '/accounts') return reply({ accounts: [] })
  if (path === '/tools/validate/post') return zernio.validate?.(call) ?? reply({ valid: true })
  if (path === '/posts' && method === 'POST') return zernio.create(call)
  if (path === '/posts') return zernio.list ? zernio.list(call) : reply({ posts: zernio.posts.filter((post) => post.externalId === url.searchParams.get('externalId')) })
  const post = zernio.posts.find((item) => path.startsWith(`/posts/${item._id}`))
  if (!post) return reply({ error: 'not found' }, 404)
  if (method === 'DELETE') { zernio.posts = zernio.posts.filter((item) => item !== post); return reply({ message: 'ok' }) }
  if (method === 'PUT') Object.assign(post, call.body)
  return reply({ post })
}
const sent = () => zernio.calls.filter((call) => call.path === '/posts' && call.method === 'POST')
const accept = (call) => {
  const post = { _id: `z-${zernio.posts.length + 1}`, status: call.body.isDraft ? 'draft' : 'scheduled', platforms: [], externalId: call.body.externalId, metadata: call.body.metadata }
  zernio.posts.push(post)
  return post
}

const route = projectModule('app/api/social/mcp/[action]/route.ts', {
  'server-only': {},
  'next/server': {
    after() {},
    NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) },
  },
  '@/lib/mcp/oauth-bearer-client': { mcpOAuthBearerClient: async () => ({ client: { rpc: async () => ({ data: authorization, error: null }) } }) },
  '@/lib/sistema/supabase/admin': { createAdminClient: () => db },
  '@/lib/sistema/supabase/server': {},
  '@/lib/sistema/auth/authorization': {},
  '@/lib/sistema/google-drive-backup': { extractGoogleDriveFileId: () => null },
  '@/lib/sistema/assets-storage': { ASSET_BUCKET: 'assets', sanitizeFilename: (value) => value, isStoragePath: () => false, createSignedUrl: async () => null },
  '@/lib/zernio/publication-telegram': { dispatchPublicationTelegramNotices: async () => {} },
  '@/lib/zernio/reel-preparation': { prepareReelForZernio: async () => null },
  '@/lib/zernio/upload-link': { UPLOAD_LINK_MAX_TASKS: 20 },
})
async function call(action, body) {
  const response = await route.POST(new Request('https://quepia.test/x', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ action }) })
  return { status: response.status, ...await response.json() }
}
const asset = (assetId, type, file_type, approval_status = 'pending_review') => ({
  id: assetId, task_id: TASK, nombre: `pieza-${assetId.slice(-2)}`, asset_type: type, current_version: 1, approval_status, group_order: 0,
  versions: [{ id: crypto.randomUUID(), version_number: 1, file_type, file_url: 'https://cdn.quepia.test/pieza' }],
})
const publish = (extra = {}) => call('publish', {
  task_id: TASK, idempotency_key: id(100), mode: 'schedule', scheduled_for: tables.when, content: 'Copy nuevo', account_ids: [IG], asset_ids: [IMAGE], ...extra,
})
const task = () => tables.sistema_tasks[0]
const publications = () => tables.sistema_zernio_publications
const image = () => tables.sistema_assets[0]

beforeEach(() => {
  authorization = { ok: true, data: { user_id: USER } }
  zernio = { calls: [], posts: [], create: (request) => reply({ post: accept(request) }) }
  tables = {
    when: inHours(24),
    sistema_tasks: [{ id: TASK, project_id: PROJECT, titulo: 'Tarjeta', social_copy: 'Copy original', type_metadata: null, task_type: 'story', planned_publish_at: null }],
    sistema_projects: [{ id: PROJECT, nombre: 'Cliente' }],
    sistema_zernio_profiles: [{ id: 'integration', project_id: PROJECT, zernio_profile_id: 'profile' }],
    sistema_zernio_accounts: [[IG, 'instagram'], [FB, 'facebook']].map(([zernio_account_id, platform]) => ({ integration_id: 'integration', zernio_account_id, platform, is_active: true, needs_reconnection: false })),
    sistema_assets: [asset(IMAGE, 'single', 'image/jpeg'), asset(REEL, 'reel', 'video/mp4'), asset(OTHER, 'single', 'video/webm')],
    sistema_zernio_publications: [],
    sistema_story_generations: [],
    sistema_task_publication_targets: [],
  }
})
const untouched = () => {
  assert.equal(task().social_copy, 'Copy original')
  assert.equal(image().approval_status, 'pending_review')
  assert.equal(task().planned_publish_at, null)
}

test('al confirmar Zernio se guardan copy, aprobación y fecha del tablero', async () => {
  const result = await publish({ approve_assets: true })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.data.publication.status, 'scheduled')
  assert.equal(result.data.warnings, undefined)
  assert.equal(task().social_copy, 'Copy nuevo')
  assert.equal(image().approval_status, 'approved_final')
  assert.equal(Date.parse(task().planned_publish_at), Date.parse(tables.when))
  const [request] = sent()
  assert.equal(request.headers['Idempotency-Key'], id(100))
  assert.equal(request.body.externalId, publications()[0].id)
  assert.ok(publications()[0].submitted_at)
})

test('si algo falla, la tarjeta queda como estaba', async () => {
  const failures = [
    ['cuenta ajena', { account_ids: ['otra'] }],
    ['pieza inexistente', { asset_ids: [id(99)] }],
    ['fecha pasada', { scheduled_for: inHours(-1) }],
    ['más de 7 días', { scheduled_for: inHours(24 * 8) }],
    ['Zernio no valida', {}, () => { zernio.validate = () => reply({ valid: false, errors: [{ error: 'no va' }] }) }],
    ['Zernio rechaza', {}, () => { zernio.create = () => reply({ error: 'duplicado' }, 409) }],
    ['sin conexión', {}, () => { zernio.create = () => { throw new TypeError('fetch failed') } }],
  ]
  for (const [index, [name, extra, prepare]] of failures.entries()) {
    prepare?.()
    const result = await publish({ approve_assets: true, idempotency_key: id(200 + index), ...extra })
    assert.equal(result.ok, false, name)
    untouched()
    zernio.validate = undefined
  }
})

test('las aprobaciones se validan sin escribir', async () => {
  assert.match((await publish()).error.message, /approve_assets: true/)
  image().approval_status = 'changes_requested'
  assert.match((await publish({ approve_assets: true })).error.message, /cambios pedidos/)
  assert.equal(image().approval_status, 'changes_requested')
  assert.equal(publications().length, 0)
  assert.equal(sent().length, 0)
})

test('un problema al guardar después del envío es un aviso, no un fallo', async () => {
  tables.failUpdates = (table, values) => table === 'sistema_tasks' && values.social_copy ? 'base caída' : null
  const result = await publish({ approve_assets: true })
  assert.equal(result.ok, true)
  assert.match(result.data.warnings.join(), /copy/)
})

test('repetir el mismo pedido devuelve la publicación sin tocar nada', async () => {
  await publish({ approve_assets: true })
  task().social_copy = 'Editado después por una persona'
  const again = await publish({ approve_assets: true })
  assert.equal(again.ok, true)
  assert.equal(again.data.publication.replayed, true)
  assert.equal(task().social_copy, 'Editado después por una persona')
  assert.equal(sent().length, 1)
})

test('la misma clave con otro pedido es un conflicto y no cambia nada', async () => {
  await publish({ approve_assets: true })
  const before = structuredClone([task(), publications()])
  const changes = {
    contenido: { content: 'Otro' }, cuentas: { account_ids: [FB] }, horario: { scheduled_for: inHours(30) },
    archivos: { asset_ids: [REEL] }, modo: { mode: 'draft', scheduled_for: undefined }, opciones: { instagram: { publication_type: 'story' } },
  }
  for (const [name, extra] of Object.entries(changes)) {
    const result = await publish({ approve_assets: true, ...extra })
    assert.equal(result.status, 409, name)
    assert.equal(result.error.code, 'conflict')
    assert.equal(result.error.details.publication_id, publications()[0].id)
  }
  assert.deepEqual([task(), publications()], before)
  assert.equal(sent().length, 1)
})

test('una publicación anterior a la huella se compara por lo guardado', async () => {
  await publish({ approve_assets: true })
  publications()[0].request_fingerprint = null
  assert.equal((await publish({ approve_assets: true })).ok, true)
  assert.equal((await publish({ approve_assets: true, content: 'Otro' })).status, 409)
})

test('repetir una clave fallida o cancelada no parece un éxito', async () => {
  zernio.create = () => reply({ error: 'Cuenta sin permisos' }, 403)
  await publish({ approve_assets: true })
  assert.equal(publications()[0].status, 'failed')
  const again = await publish({ approve_assets: true })
  assert.equal(again.ok, false)
  assert.match(again.error.message, /Cuenta sin permisos.*idempotency_key nueva/)
  assert.equal(sent().length, 1)
  publications()[0].status = 'cancelled'
  assert.match((await publish({ approve_assets: true })).error.message, /cancelada/)
})

test('respuesta perdida: si Zernio la tiene, se adopta en el momento', async () => {
  zernio.create = (request) => { accept(request); throw new TypeError('socket hang up') }
  const result = await publish({ approve_assets: true })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(publications()[0].zernio_post_id, 'z-1')
  assert.equal(task().social_copy, 'Copy nuevo')
  assert.equal(sent().length, 1)
})

test('envío sin confirmar: queda «preparing», nunca se reenvía y se concilia después', async () => {
  let late
  for (const answer of [() => { throw new TypeError('socket hang up') }, () => reply({}), () => reply({ error: 'x' }, 500), () => reply({ code: 'idempotency_conflict', error: 'en curso' }, 409)]) {
    tables.sistema_zernio_publications = []
    zernio.create = (request) => { late = request; return answer() }
    const result = await publish({ approve_assets: true })
    assert.equal(result.ok, false)
    assert.equal(result.error.details.outcome, 'unconfirmed')
    assert.equal(publications()[0].status, 'preparing')
  }
  const count = sent().length
  // Todavía sin respuesta: repetir informa que sigue en curso.
  assert.equal((await publish({ approve_assets: true })).data.publication.status, 'preparing')
  untouched()
  // Zernio lo terminó de guardar: repetir lo adopta y recién ahí cambia la tarjeta.
  accept(late)
  const settled = await publish({ approve_assets: true })
  assert.equal(settled.data.publication.status, 'scheduled')
  assert.equal(task().social_copy, 'Copy nuevo')
  assert.equal(sent().length, count)
})

const stuck = (extra) => publications().push({
  id: id(50), project_id: PROJECT, task_id: TASK, request_id: id(100), status: 'preparing', zernio_post_id: null, request_fingerprint: 'x',
  submitted_at: null, content: '', account_ids: [IG], asset_ids: [], platform_results: [], error_message: null,
  scheduled_for: null, created_at: inHours(-1), updated_at: inHours(-1), ...extra,
})

test('un registro trabado se puede cancelar sin riesgo', async () => {
  // Nunca salió: se cancela sin preguntar.
  stuck({})
  assert.equal((await call('cancel', { publication_id: id(50) })).data.publication.status, 'cancelled')
  // Salió y Zernio lo tiene: se borra allá.
  tables.sistema_zernio_publications = []
  stuck({ submitted_at: inHours(-1) })
  zernio.posts.push({ _id: 'z-9', status: 'scheduled', platforms: [], externalId: id(50) })
  assert.equal((await call('cancel', { publication_id: id(50) })).data.publication.status, 'cancelled')
  assert.equal(zernio.posts.length, 0)
  // Salió hace mucho y Zernio no lo tiene.
  tables.sistema_zernio_publications = []
  stuck({ submitted_at: inHours(-1) })
  assert.equal((await call('cancel', { publication_id: id(50) })).data.publication.status, 'cancelled')
  // Recién salió, o Zernio no contesta: no se puede afirmar nada.
  for (const prepare of [() => {}, () => { zernio.list = () => reply({ error: 'caído' }, 500) }]) {
    tables.sistema_zernio_publications = []
    stuck({ submitted_at: new Date().toISOString() })
    prepare()
    assert.equal((await call('cancel', { publication_id: id(50) })).ok, false)
    assert.equal(publications()[0].status, 'preparing')
  }
  assert.equal(sent().length, 0)
})

test('cancelar mientras se preparan los archivos impide que salga', async () => {
  zernio.validate = () => { Object.assign(publications()[0], { status: 'cancelled' }); return undefined }
  const result = await publish({ approve_assets: true })
  assert.equal(result.status, 409)
  assert.equal(publications()[0].status, 'cancelled')
  assert.equal(sent().length, 0)
  untouched()
})

test('el listado concilia los trabados y reintentar no los reenvía', async () => {
  stuck({ submitted_at: inHours(-1) })
  zernio.posts.push({ _id: 'z-9', status: 'scheduled', platforms: [], externalId: id(50), scheduledFor: tables.when })
  assert.equal((await call('retry', { publication_id: id(50) })).data.publication.status, 'scheduled')
  tables.sistema_zernio_publications = []
  stuck({ submitted_at: inHours(-1) })
  const listed = await call('publications', { project_id: PROJECT })
  assert.deepEqual([listed.data.publications[0].status, listed.data.publications[0].zernio_post_id], ['scheduled', 'z-9'])
  // Recién enviado y sin rastro todavía: «sin verificar», no «sin programar».
  tables.sistema_zernio_publications = []
  zernio.posts = []
  stuck({ submitted_at: new Date().toISOString() })
  const [waiting] = (await call('publications', { project_id: PROJECT })).data.publications
  assert.deepEqual([waiting.status, waiting.sync_outcome, waiting.destinations[0].reason], ['preparing', 'unconfirmed', 'send_not_confirmed'])
  // Un filtro que Zernio ignorara no puede adoptar un post ajeno.
  tables.sistema_zernio_publications = []
  stuck({ submitted_at: inHours(-1) })
  zernio.list = () => reply({ posts: [{ _id: 'ajeno', status: 'scheduled', externalId: 'otro' }] })
  await call('publications', { project_id: PROJECT })
  assert.deepEqual([publications()[0].status, publications()[0].zernio_post_id], ['failed', null])
  assert.equal(sent().length, 0)
})

test('la fecha del tablero sigue a la próxima publicación pendiente', async () => {
  const [early, late, moved] = [inHours(20), inHours(23), inHours(30)]
  await publish({ approve_assets: true, scheduled_for: early })
  await publish({ approve_assets: true, scheduled_for: late, idempotency_key: id(101) })
  assert.equal(Date.parse(task().planned_publish_at), Date.parse(early))
  const edited = await publish({ scheduled_for: moved, publication_id: publications()[0].id })
  assert.equal(edited.ok, true, JSON.stringify(edited))
  assert.equal(Date.parse(task().planned_publish_at), Date.parse(late))
  assert.equal(sent().length, 2)
})

test('un borrador no cambia la fecha del tablero', async () => {
  assert.equal((await publish({ mode: 'draft', scheduled_for: undefined })).ok, true)
  assert.equal(task().planned_publish_at, null)
})

test('primer comentario: sale en reels, y en historias se rechaza antes de publicar', async () => {
  task().task_type = 'post'
  const reel = await publish({ asset_ids: [REEL], instagram: { first_comment: 'Enlace' } })
  assert.equal(reel.ok, true, JSON.stringify(reel))
  assert.equal(sent()[0].body.platforms[0].platformSpecificData.firstComment, 'Enlace')
  const story = await publish({ idempotency_key: id(101), instagram: { publication_type: 'story', first_comment: 'Enlace' } })
  assert.match(story.error.message, /historias.*primer comentario/)
  const facebook = await publish({ idempotency_key: id(102), account_ids: [FB], instagram: { first_comment: 'Enlace' } })
  assert.match(facebook.error.message, /solo se envía a Instagram/)
  assert.equal(sent().length, 1)
})

test('un WEBM se rechaza para Instagram antes de crear nada', async () => {
  task().task_type = 'post'
  assert.match((await publish({ asset_ids: [OTHER] })).error.message, /MP4 o MOV/)
  assert.equal(publications().length, 0)
})

test('los errores dicen cuánto esperar, sin exponer el cuerpo de Zernio', async () => {
  zernio.create = () => reply({ error: 'Demasiados pedidos', details: { retryAfterSeconds: 40, scope: 'interno' } }, 429, { 'retry-after': '42' })
  const limited = await publish({ approve_assets: true })
  assert.equal(limited.error.code, 'rate_limited')
  assert.deepEqual(limited.error.details, { provider_status: 429, retry_after_seconds: 42 })
  authorization = { ok: false, error: { code: 'rate_limit_exceeded', message: 'x', details: { retry_after_seconds: 60 } } }
  const own = await publish()
  assert.equal(own.status, 429)
  assert.deepEqual(own.error.details, { retry_after_seconds: 60 })
})

test('dos reintentos a la vez salen una sola vez', async () => {
  zernio.posts.push({ _id: 'z-retry', status: 'publishing', platforms: [] })
  publications().push({ id: id(60), project_id: PROJECT, task_id: TASK, zernio_post_id: 'z-retry', status: 'failed', content: 'x', account_ids: [IG], asset_ids: [], platform_results: [], request_fingerprint: null, submitted_at: null, created_at: inHours(-1) })
  const results = await Promise.all([call('retry', { publication_id: id(60) }), call('retry', { publication_id: id(60) })])
  assert.equal(zernio.calls.filter((item) => item.path.endsWith('/retry')).length, 1)
  assert.equal(results.filter((item) => item.ok).length, 1)
})

test('cancelar algo que Zernio ya no tiene lo deja cancelado', async () => {
  publications().push({ id: id(61), project_id: PROJECT, task_id: TASK, zernio_post_id: 'z-borrado', status: 'scheduled', content: 'x', account_ids: [IG], asset_ids: [], platform_results: [], request_fingerprint: null, submitted_at: null, created_at: inHours(-1) })
  assert.equal((await call('cancel', { publication_id: id(61) })).data.publication.status, 'cancelled')
  assert.equal(publications().find((item) => item.id === id(61)).status, 'cancelled')
})
