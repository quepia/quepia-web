import test from 'node:test'
import assert from 'node:assert/strict'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
const { createUploadLinkToken, verifyUploadLinkToken } = projectModule('lib/zernio/upload-link.ts')

const TASK_A = '44444444-4444-4444-8444-444444444444'
const TASK_B = '55555555-5555-4555-8555-555555555555'
const USER = '11111111-1111-4111-8111-111111111111'
const NOW = Date.UTC(2026, 10, 28, 12)

test('an upload link grants exactly its cards until it expires', () => {
  const { token, expiresAt } = createUploadLinkToken({ taskIds: [TASK_A, TASK_B, TASK_A], actorUserId: USER, now: NOW })
  assert.deepEqual(verifyUploadLinkToken(token, NOW + 1000), { taskIds: [TASK_A, TASK_B], actorUserId: USER, expiresAt })
  assert.equal(expiresAt, NOW / 1000 + 24 * 60 * 60)
  assert.equal(verifyUploadLinkToken(token, expiresAt * 1000), null)
})

test('a tampered, foreign or malformed upload link is refused', () => {
  const { token } = createUploadLinkToken({ taskIds: [TASK_A], actorUserId: USER, now: NOW })
  const [version, , signature] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ t: [TASK_B], u: USER, e: NOW / 1000 + 3600 })).toString('base64url')
  assert.equal(verifyUploadLinkToken(`${version}.${forged}.${signature}`, NOW), null)
  assert.equal(verifyUploadLinkToken(`v2.${token.split('.').slice(1).join('.')}`, NOW), null)
  assert.equal(verifyUploadLinkToken(`${token}.extra`, NOW), null)
  assert.equal(verifyUploadLinkToken('', NOW), null)

  process.env.SUPABASE_SERVICE_ROLE_KEY = 'another-key'
  assert.equal(verifyUploadLinkToken(token, NOW), null)
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
  assert.ok(verifyUploadLinkToken(token, NOW))
})

test('an upload link needs between 1 and 20 real cards', () => {
  assert.throws(() => createUploadLinkToken({ taskIds: [], actorUserId: USER }))
  assert.throws(() => createUploadLinkToken({ taskIds: ['not-a-uuid'], actorUserId: USER }))
  assert.throws(() => createUploadLinkToken({
    taskIds: Array.from({ length: 21 }, (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`),
    actorUserId: USER,
  }))
})
