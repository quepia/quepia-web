import test from 'node:test'
import assert from 'node:assert/strict'
import { applyThumbnailUrls, pendingThumbnailPaths, rememberSignedUrls, safeThumbnailPath } from './task-thumbnails.ts'

const task = (...paths) => ({ id: 't', type_metadata: null, assets: paths.map((path, i) => ({ id: String(i), thumbnail_path: path, thumbnail_url: null })) })

test('un video nunca se usa como miniatura', () => {
  assert.equal(safeThumbnailPath('p/t/video.mp4'), null)
  assert.equal(safeThumbnailPath('p/t/VIDEO.MOV?token=1'), null)
  assert.equal(safeThumbnailPath(null), null)
  assert.equal(safeThumbnailPath('p/t/thumbs/foto-256.webp'), 'p/t/thumbs/foto-256.webp')
})

test('firma solo lo que se ve, una sola vez, y conserva las tareas sin cambios', () => {
  const tasks = [task('x/1.webp', 'x/2.webp', null, 'x/4.webp', 'x/oculta.webp')]
  assert.deepEqual(pendingThumbnailPaths(tasks, 0), ['x/1.webp', 'x/2.webp', 'x/4.webp'])
  rememberSignedUrls({ 'x/1.webp': 'https://s/1', 'x/2.webp': null, 'x/4.webp': 'x/original.png' }, 0)
  const next = applyThumbnailUrls(tasks, 1)
  assert.deepEqual(next[0].assets.map((a) => a.thumbnail_url), ['https://s/1', null, null, null, null])
  assert.equal(applyThumbnailUrls(next, 1), next)
  assert.deepEqual(pendingThumbnailPaths(next, 1), ['x/2.webp', 'x/4.webp'])
})

test('una firma vencida se vuelve a pedir', () => {
  rememberSignedUrls({ 'y/1.webp': 'https://s/y' }, 0)
  assert.deepEqual(pendingThumbnailPaths([task('y/1.webp')], 25 * 60 * 60 * 1000), ['y/1.webp'])
})
