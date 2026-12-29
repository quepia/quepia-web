export interface DeliveryRecord {
  asset_version_id: string
  client_access_id: string
  status: "sending" | "sent" | "failed"
  updated_at: string
}

/** Un envío que quedó a medias se considera caído después de este tiempo. */
const SENDING_TIMEOUT_MS = 10 * 60_000

function latestStatus(records: DeliveryRecord[], versionId: string, accessId: string) {
  return records.filter((record) => record.asset_version_id === versionId && record.client_access_id === accessId).at(-1)
}

/** Qué versiones le faltan a cada destinatario. Quien ya las recibió no aparece. */
export function planDeliveries(versionIds: string[], accessIds: string[], records: DeliveryRecord[], now = Date.now()) {
  return accessIds.flatMap((accessId) => {
    const missing = versionIds.filter((versionId) => {
      const record = latestStatus(records, versionId, accessId)
      if (!record || record.status === "failed") return true
      return record.status === "sending" && now - new Date(record.updated_at).getTime() > SENDING_TIMEOUT_MS
    })
    return missing.length > 0 ? [{ accessId, versionIds: missing }] : []
  })
}

/** Las versiones que ya recibieron todos los destinatarios vigentes. */
export function versionsFullyDelivered(versionIds: string[], accessIds: string[], records: DeliveryRecord[]) {
  if (accessIds.length === 0) return []
  return versionIds.filter((versionId) => accessIds.every((accessId) => latestStatus(records, versionId, accessId)?.status === "sent"))
}
