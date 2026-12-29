import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

class ZernioRouteError extends Error {
  constructor(status, message) { super(message); this.status = status }
}
const { isPublicAddress, resolvePublicHttpsUrl, downloadPublicFile, pinnedGet } = projectModule('lib/zernio/public-download.ts', {
  '@/lib/zernio/server': { ZernioRouteError },
})

const PRIVATE = [
  '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
  '192.0.0.1', '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
  '::', '::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'fe80::1%en0', 'fec0::1', 'ff02::1',
  '64:ff9b::a00:1', '64:ff9b:1::1', '2002:7f00:1::', '2001::1', '2001:db8::1', '::7f00:1',
  '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:c0a8:0101', '::FFFF:192.168.1.1',
]
const PUBLIC = [
  '8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.128.0.1', '104.16.0.1',
  '2606:4700:4700::1111', '2a00:1450:4001:81b::200e', '::ffff:8.8.8.8', '::ffff:808:808',
]

test('public IPv4 and IPv6 pass and internal networks stay blocked, however they are written', () => {
  for (const ip of PUBLIC) assert.equal(isPublicAddress(ip), true, ip)
  for (const ip of PRIVATE) assert.equal(isPublicAddress(ip), false, ip)
  assert.equal(isPublicAddress('no-es-una-ip'), false)
})

test('IP literals in the URL follow the same rule, including odd notations', async () => {
  for (const host of ['8.8.8.8', '[2606:4700:4700::1111]', '[::ffff:8.8.8.8]']) {
    assert.equal((await resolvePublicHttpsUrl(`https://${host}/a.mp4`)).addresses.length, 1)
  }
  for (const host of ['127.0.0.1', '2130706433', '0x7f.1', '0177.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:a9fe:a9fe]']) {
    await assert.rejects(resolvePublicHttpsUrl(`https://${host}/a.mp4`), /red privada/, host)
  }
})

const address = (...ips) => ips.map((ip) => ({ address: ip, family: ip.includes(':') ? 6 : 4 }))
const resolver = (table) => async (host) => address(...(table[host] || []))

test('a DNS answer that mixes public and private addresses is refused', async () => {
  const resolve = resolver({
    ok: ['8.8.8.8', '2606:4700:4700::1111'], mixed4: ['8.8.8.8', '10.0.0.1'], mixed6: ['8.8.8.8', '::1'],
    mapped: ['2606:4700:4700::1111', '::ffff:192.168.0.1'],
  })
  assert.equal((await resolvePublicHttpsUrl('https://ok/a.mp4', { resolve })).addresses.length, 2)
  for (const host of ['mixed4', 'mixed6', 'mapped']) {
    await assert.rejects(resolvePublicHttpsUrl(`https://${host}/a.mp4`, { resolve }), /red privada/)
  }
  await assert.rejects(resolvePublicHttpsUrl('https://nada/a.mp4', { resolve }), /resolver/)
})

test('only plain https on port 443 without credentials is accepted', async () => {
  for (const raw of ['http://8.8.8.8/a', 'https://u:p@8.8.8.8/a', 'https://8.8.8.8:8443/a', 'file:///etc/passwd', 'x']) {
    await assert.rejects(resolvePublicHttpsUrl(raw), { status: 400 })
  }
})

function reply(statusCode, headers = {}, body = '') {
  return Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { statusCode, headers })
}

test('each redirect is checked again and never reaches an internal host', async () => {
  const table = { cdn: ['8.8.8.8'], final: ['1.1.1.1'], interno: ['169.254.169.254'] }
  const visited = []
  const transport = (routes) => ({
    resolve: resolver(table),
    get: async (url, addresses) => { visited.push([url.hostname, addresses[0].address]); return routes[url.pathname]() },
  })
  const ok = await downloadPublicFile('https://cdn/start', { maxBytes: 100 }, transport({
    '/start': () => reply(302, { location: 'https://final/a.mp4' }),
    '/a.mp4': () => reply(200, { 'content-type': 'video/mp4; x=1' }, 'video'),
  }))
  assert.equal(ok.bytes.toString(), 'video')
  assert.equal(ok.contentType, 'video/mp4')
  assert.equal(ok.url.hostname, 'final')

  visited.length = 0
  for (const location of ['https://interno/latest', 'https://127.0.0.1/', 'https://[::ffff:10.0.0.1]/', 'http://final/a.mp4']) {
    await assert.rejects(downloadPublicFile('https://cdn/start', { maxBytes: 100 }, transport({
      '/start': () => reply(302, { location }),
    })), { status: 400 })
  }
  assert.ok(visited.every(([host]) => host === 'cdn'))
  await assert.rejects(downloadPublicFile('https://cdn/start', { maxBytes: 100 }, transport({
    '/start': () => reply(302, { location: '/start' }),
  })), /demasiadas veces/)
})

test('size, status, empty and network failures give a clear error', async () => {
  const run = (get) => downloadPublicFile('https://8.8.8.8/a.mp4', { maxBytes: 4 }, { resolve: resolver({}), get })
  await assert.rejects(run(async () => reply(200, { 'content-length': '5' }, 'x')), { status: 413 })
  await assert.rejects(run(async () => reply(200, {}, 'cinco')), { status: 413 })
  await assert.rejects(run(async () => reply(404)), /estado 404/)
  await assert.rejects(run(async () => reply(200)), /vacío/)
  await assert.rejects(run(async () => { throw new Error('ECONNRESET 10.1.2.3') }), { status: 502, message: 'No se pudo conectar con el servidor del archivo' })
})

test('the connection uses the address that was checked, not a second DNS answer', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'quepia-tls-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=archivo.invalid',
    '-addext', 'subjectAltName=DNS:archivo.invalid', '-keyout', join(dir, 'key'), '-out', join(dir, 'cert')], { stdio: 'ignore' })
  const cert = readFileSync(join(dir, 'cert'))
  let host
  const server = https.createServer({ key: readFileSync(join(dir, 'key')), cert }, (req, res) => { host = req.headers.host; res.end('ok') })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  // archivo.invalid no existe en ningún DNS: solo puede responder si se usa la dirección dada.
  const url = new URL(`https://archivo.invalid:${server.address().port}/a`)
  const response = await pinnedGet(url, address('127.0.0.1'), AbortSignal.timeout(5000), { ca: cert })
  assert.equal(response.statusCode, 200)
  assert.match(host, /^archivo\.invalid/)
  response.resume()
})
