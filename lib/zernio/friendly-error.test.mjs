import assert from 'node:assert/strict'
import test from 'node:test'
import { projectModule } from '../../scripts/lib/load-project-module.mjs'

const { friendlyZernioError } = projectModule('lib/zernio/friendly-error.ts')

test('los errores de las redes salen en español y con qué hacer', () => {
  for (const [message, expected] of [
    ['Error validating access token: Session has expired', /Reconectala/],
    ['(#10) Application does not have permission for this action', /permisos/],
    ['The aspect ratio is not supported.', /proporción/],
    ['Media upload has failed with error code 2207026', /formato/],
    ['Failed to download media from URL', /descargar el archivo/],
    ['Caption is too long (max 2200)', /Acortalo/],
    ['Rate limit exceeded', /Esperá unos minutos/],
    ['You have reached the daily posting limit', /máximo de publicaciones por día/],
    ['The operation was aborted due to timeout', /respuesta a tiempo/],
    ['An unknown error has occurred. Please try again later.', /momentáneo/],
    ['Zernio respondió con estado 502', /502/],
  ]) assert.match(friendlyZernioError(message), expected, message)
})

test('un mensaje propio queda igual, uno desconocido conserva el detalle y uno vacío no queda mudo', () => {
  assert.equal(friendlyZernioError('Zernio ya no tiene esta publicación'), 'Zernio ya no tiene esta publicación')
  assert.match(friendlyZernioError('Weird failure XZ-9'), /Weird failure XZ-9/)
  assert.match(friendlyZernioError(null), /No se informó el motivo/)
  assert.equal(friendlyZernioError('Ese pedido falló y no se publicó nada. Corregí la causa y repetilo con una idempotency_key nueva.'), 'Ese pedido falló y no se publicó nada. Corregí la causa y repetilo.')
  assert.doesNotMatch(friendlyZernioError('Esa idempotency_key ya se usó con otra publicación'), /idempotency/)
})
