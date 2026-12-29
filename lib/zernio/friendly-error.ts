// Traduce al español los errores que devuelven Zernio y las redes, con qué hacer
// en cada caso. Sin dependencias: se usa en pantalla y en pruebas.

const RULES: Array<[RegExp, string]> = [
  [/idempotency/i, "Ese pedido ya se había enviado. Actualizá la lista y revisá su estado antes de repetirlo."],
  [/(publishing|posting|post) limit|daily limit|limit.*(24 ?h|per day)|too many posts/i, "La cuenta llegó al máximo de publicaciones por día que permite la red. Programala para mañana."],
  [/rate.?limit|too many (requests|calls)|request limit|quota|\b429\b/i, "Se hicieron demasiados pedidos seguidos. Esperá unos minutos y reintentá."],
  [/reconnect|session (has|was|is).*(invalid|expired)|token.*(expired|invalid|revoked)|(expired|invalid|revoked).*token|oauthexception|unauthori[sz]ed|\b401\b/i, "La cuenta perdió la conexión con la red. Reconectala y reintentá."],
  [/permission|missing scope|insufficient scope|not authorized|\(#(10|200)\)|\b403\b|forbidden/i, "La cuenta no tiene los permisos necesarios. Reconectala y aceptá todos los permisos."],
  [/aspect.?ratio/i, "La proporción de la imagen o el video no es compatible con la red. Ajustala con «Previsualizar y preparar» y reintentá."],
  [/(video|reel|media).*(duration|too (long|short))|duration.*(exceed|limit|invalid)/i, "La duración del video no es compatible con la red. Subí una versión más corta o más larga."],
  [/hashtag/i, "El copy tiene demasiados hashtags. Instagram admite hasta 30."],
  [/(caption|text|content|message|comment).*(too long|exceed|maximum|limit)|character limit/i, "El texto es demasiado largo para esta red. Acortalo y reintentá."],
  [/(file|image|video|media).*(too (large|big)|size)|size.*(exceed|limit)|payload too large|\b413\b/i, "El archivo pesa más de lo que admite la red. Subí una versión más liviana."],
  [/(fetch|download|retrieve|access).*(media|video|image|file|url|uri)|(media|video|image|file|url|uri).*(fetch|download|retriev|not accessible|unreachable)/i, "La red no pudo descargar el archivo. Reintentá; si se repite, volvé a subirlo a la tarea."],
  [/unsupported|codec|invalid.*(format|media)|(format|media).*(invalid|not supported)|\b2207026\b/i, "La red no admite el formato del archivo. Exportalo como MP4 (H.264 y AAC) o JPG y volvé a subirlo."],
  [/copyright|rights (holder|manager)/i, "La red frenó la publicación por derechos de autor. Cambiá la música o el material."],
  [/duplicate|already (been )?(posted|published)/i, "La red detectó contenido repetido. Revisá si ya está publicado antes de reintentar."],
  [/spam|action (is )?blocked|restricted|checkpoint|suspicious/i, "La red frenó la acción por seguridad. Entrá a la cuenta desde la aplicación, resolvé el aviso y reintentá."],
  [/schedul.*past|past.*schedul|must be in the future/i, "El horario elegido ya pasó. Elegí uno nuevo."],
  [/time.?d? ?out|aborted|etimedout|econn|fetch failed|failed to fetch|network|socket/i, "No hubo respuesta a tiempo. Actualizá el estado antes de volver a intentarlo."],
  [/not found|does not exist|\b404\b/i, "Ya no existe en la red o en Zernio."],
  [/unknown error|unexpected|internal (server )?error|try again|temporar|unavailable|estado 5\d\d|\b50[0-4]\b/i, "La red tuvo un problema momentáneo. Reintentá en unos minutos."],
]

const SPANISH = /[áéíóúñ¿¡]|\b(el|la|los|las|un|una|para|este|esta|esa|ese|cuenta|publicación|se|por|con|permitid[oa]|autorizad[oa]|pendiente|inexistente|operación)\b/i

/** Mensaje para mostrar. Lo que ya está en español queda igual. */
export function friendlyZernioError(message: string | null | undefined): string {
  // Los mensajes propios se escribieron también para la IA: se saca su jerga.
  const text = String(message || "").trim()
    .replace(/ con (social_retry_publication|una idempotency_key nueva)/g, "")
    .replace(/ usá otra idempotency_key/g, " usá «Reutilizar como nueva»")
  if (!text) return "No se informó el motivo. Actualizá el estado y reintentá."
  if (SPANISH.test(text) && !/idempotency/i.test(text)) return text
  const rule = RULES.find(([pattern]) => pattern.test(text))
  return rule ? rule[1] : `La red rechazó la operación. Detalle: ${text.slice(0, 240)}`
}
