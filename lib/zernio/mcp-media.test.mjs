import assert from 'node:assert/strict'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

class ZernioRouteError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const task = { id: 'task', project_id: 'project', titulo: 'Tarjeta' }
let inserts, downloads, objects
const db = {
  from: (table) => ({
    insert(value) {
      inserts.push([table, value])
      const result = { data: { id: `asset-${inserts.length}`, ...value }, error: null }
      return { select: () => ({ single: async () => result }), then: (resolve) => resolve(result) }
    },
  }),
  storage: { from: () => ({
    createSignedUploadUrl: async () => ({ data: { signedUrl: 'https://firmada.test' } }),
    upload: async () => ({ error: null }), remove: async () => ({}),
    list: async () => ({ data: objects, error: null }),
  }) },
}
const media = projectModule('lib/zernio/mcp-media.ts', {
  'server-only': {},
  '@/lib/sistema/assets-storage': { ASSET_BUCKET: 'assets', sanitizeFilename: (value) => value },
  '@/lib/sistema/supabase/admin': { createAdminClient: () => db },
  '@/lib/zernio/server': { ZernioRouteError },
  '@/lib/zernio/publish-task': { APPROVABLE_ASSET_STATUSES: [] },
  '@/lib/zernio/public-download': {
    async downloadPublicFile(raw, options) {
      const url = new URL(raw)
      const contentType = options.inspect('application/octet-stream', url)
      downloads++
      return { bytes: Buffer.from('x'), contentType, url }
    },
  },
})
const attach = (urls, assetType) => {
  inserts = []; downloads = 0
  return media.attachMcpMedia({ task, actorUserId: 'user', assetType, items: urls.map((name) => ({ source_url: `https://cdn.test/${name}` })) })
}

test('un reel WEBM o M4V se rechaza al adjuntar, sin bajar el archivo ni crear nada', async () => {
  for (const file of ['a.webm', 'a.m4v']) {
    await assert.rejects(attach([file]), { status: 415, message: /MP4 o MOV/ })
    await assert.rejects(attach([file], 'reel'), { status: 415 })
    assert.deepEqual([downloads, inserts.length], [0, 0])
  }
  objects = [{ name: 'a.webm', metadata: { size: 5, mimetype: 'video/webm' } }]
  await assert.rejects(media.attachMcpMedia({ task, actorUserId: 'u', items: [{ upload_path: 'project/task/mcp/a.webm' }] }), { status: 415 })
})

test('MP4 y MOV entran como reel sin avisos', async () => {
  for (const file of ['a.mp4', 'a.mov']) {
    const result = await attach([file])
    assert.equal(result.asset_type, 'reel')
    assert.equal(result.warnings, undefined)
  }
})

test('en otros usos el formato se guarda, pero con aviso', async () => {
  assert.match((await attach(['a.webm', 'b.jpg'])).warnings[0], /Instagram no los acepta/)
  assert.match((await attach(['a.m4v'], 'single')).warnings[0], /MP4 o MOV/)
})

test('la subida avisa antes del PUT, y el enlace de subida rechaza', async () => {
  const input = { filename: 'a.webm', content_type: 'video/webm', size_bytes: 10 }
  assert.match((await media.createMcpMediaUpload(task, input)).warnings[0], /MP4 o MOV/)
  await assert.rejects(media.createMcpMediaUpload(task, { ...input, as_reel: true }), { status: 415 })
  assert.equal((await media.createMcpMediaUpload(task, { ...input, content_type: 'video/mp4', as_reel: true })).warnings, undefined)
})
