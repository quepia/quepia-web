export const ZERNIO_TIME_ZONE = "America/Argentina/Cordoba"
export const ZERNIO_MEDIA_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
export const INSTAGRAM_REEL_MIN_SECONDS = 3
export const INSTAGRAM_REEL_MAX_SECONDS = 15 * 60
export const ZERNIO_REEL_MAX_SOURCE_BYTES = 250 * 1024 * 1024
export const ZERNIO_REEL_MAX_PREPARED_BYTES = 250 * 1024 * 1024

const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

type LocalDateTimeParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

export type ZernioAccountTarget = {
  platform: string
  zernio_account_id: string
}

export type ZernioReelAsset = {
  assetType: string
  fileType: string | null
}

export type InstagramUserTag = {
  username: string
  x?: number
  y?: number
  mediaIndex?: number
}

export type InstagramPublishingOptions = {
  contentType?: "story"
  shareToFeed: boolean
  commentsEnabled: boolean
  isAiGenerated: boolean
  locationId?: string
  collaborators?: string[]
  userTags?: InstagramUserTag[]
  audioName?: string
  muteAudio?: boolean
  audioConfiguration?: {
    audioId: string
    audioVolume: number
    videoVolume: number
  }
  trialParams?: {
    graduationStrategy: "MANUAL" | "SS_PERFORMANCE"
  }
  isPaidPartnership?: boolean
  brandedContentSponsors?: string[]
  firstComment?: string
}

function parseLocalDateTime(value: string): LocalDateTimeParts {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value)
  if (!match) throw new Error("La fecha programada no tiene un formato válido")

  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  }
  const candidate = new Date(Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  ))
  if (
    candidate.getUTCFullYear() !== parts.year
    || candidate.getUTCMonth() !== parts.month - 1
    || candidate.getUTCDate() !== parts.day
    || candidate.getUTCHours() !== parts.hour
    || candidate.getUTCMinutes() !== parts.minute
    || candidate.getUTCSeconds() !== parts.second
  ) {
    throw new Error("La fecha programada no es válida")
  }
  return parts
}

function partsInTimeZone(date: Date, timeZone: string): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
  const values = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  )
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  }
}

function partsAsUtc(parts: LocalDateTimeParts) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
}

export function localDateTimeToUtcIso(value: string, timeZone = ZERNIO_TIME_ZONE) {
  const requested = parseLocalDateTime(value)
  const wallClockAsUtc = partsAsUtc(requested)

  let instant = wallClockAsUtc
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const represented = partsInTimeZone(new Date(instant), timeZone)
    instant += wallClockAsUtc - partsAsUtc(represented)
  }

  const represented = partsInTimeZone(new Date(instant), timeZone)
  if (partsAsUtc(represented) !== wallClockAsUtc) {
    throw new Error("La fecha programada no existe en la zona horaria configurada")
  }
  return new Date(instant).toISOString()
}

/**
 * Pasa un instante con zona explícita (ISO con Z u offset, como lo manda el
 * MCP) a la hora de reloj de la zona de Zernio, que es el formato que usa el
 * panel y el que esperan localDateTimeToUtcIso y la API de Zernio.
 */
export function instantToLocalDateTime(value: string, timeZone = ZERNIO_TIME_ZONE) {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())
  const instant = hasZone ? new Date(value.trim()) : null
  if (!instant || Number.isNaN(instant.getTime())) {
    throw new Error("La fecha programada no tiene un formato válido")
  }
  const parts = partsInTimeZone(instant, timeZone)
  const pad = (number: number, length = 2) => String(number).padStart(length, "0")
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`
}

export function scheduledForDatabaseValue(
  value: string | null,
  now = Date.now(),
  timeZone = ZERNIO_TIME_ZONE,
) {
  if (!value) return null
  const scheduledFor = localDateTimeToUtcIso(value, timeZone)
  if (new Date(scheduledFor).getTime() <= now) {
    throw new Error("La fecha programada debe estar en el futuro")
  }
  return scheduledFor
}

export function buildZernioTimingFields(scheduledFor: string | null, isDraft = false) {
  if (isDraft) return { isDraft: true }
  return scheduledFor ? { scheduledFor } : { publishNow: true }
}

export function validateMediaScheduleWindow(
  scheduledForDatabase: string | null,
  hasMedia: boolean,
  now = Date.now(),
) {
  if (
    scheduledForDatabase
    && hasMedia
    && new Date(scheduledForDatabase).getTime() - now > ZERNIO_MEDIA_RETENTION_MS
  ) {
    throw new Error("Las publicaciones con assets deben programarse dentro de los próximos 7 días por la vigencia temporal del archivo en Zernio")
  }
}

/** Instagram solo documenta MP4 y MOV para cualquier video (Reel, historia o carrusel). */
export function isInstagramVideoType(contentType: string) {
  return ["video/mp4", "video/quicktime"].includes(contentType)
}

export function validateReelAssets(assets: ZernioReelAsset[]) {
  const hasReel = assets.some((asset) => asset.assetType === "reel")
  if (!hasReel) return false
  if (assets.length !== 1) {
    throw new Error("Para publicar un Reel seleccioná únicamente un video")
  }

  const [asset] = assets
  if (asset.fileType && !asset.fileType.startsWith("video/")) {
    throw new Error("El asset marcado como Reel no contiene un video")
  }
  if (asset.fileType && !isInstagramVideoType(asset.fileType)) {
    throw new Error("Instagram admite Reels en formato MP4 o MOV")
  }
  return true
}

export function buildZernioPlatformTargets(
  accounts: ZernioAccountTarget[],
  options: {
    isInstagramReel: boolean
    instagram: InstagramPublishingOptions
    instagramThumbnail?: string | null
  },
) {
  return accounts.map((account) => {
    const target: Record<string, unknown> = {
      platform: account.platform,
      accountId: account.zernio_account_id,
    }
    if (account.platform.toLowerCase() === "instagram") {
      const instagram = options.instagram
      const isStory = instagram.contentType === "story"
      const platformSpecificData: Record<string, unknown> = { isAiGenerated: instagram.isAiGenerated }
      if (isStory) platformSpecificData.contentType = "story"
      if (instagram.userTags?.length) platformSpecificData.userTags = instagram.userTags
      if (isStory && instagram.muteAudio) platformSpecificData.muteAudio = true

      if (!isStory) {
        platformSpecificData.commentsEnabled = instagram.commentsEnabled
        if (instagram.locationId) platformSpecificData.locationId = instagram.locationId
        if (instagram.collaborators?.length) platformSpecificData.collaborators = instagram.collaborators
        if (instagram.isPaidPartnership) platformSpecificData.isPaidPartnership = true
        if (instagram.brandedContentSponsors?.length) {
          platformSpecificData.brandedContentSponsors = instagram.brandedContentSponsors
        }
        if (instagram.firstComment) {
          platformSpecificData.firstComment = instagram.firstComment
        }
      }

      if (options.isInstagramReel && !isStory) {
        platformSpecificData.shareToFeed = instagram.shareToFeed
        if (options.instagramThumbnail) platformSpecificData.instagramThumbnail = options.instagramThumbnail
        if (instagram.audioName) platformSpecificData.audioName = instagram.audioName
        if (instagram.muteAudio) platformSpecificData.muteAudio = true
        if (instagram.audioConfiguration) platformSpecificData.audioConfiguration = instagram.audioConfiguration
        if (instagram.trialParams) platformSpecificData.trialParams = instagram.trialParams
      }
      target.platformSpecificData = platformSpecificData
    }
    return target
  })
}
