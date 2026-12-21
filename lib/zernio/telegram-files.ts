import { createAdminClient } from "@/lib/sistema/supabase/admin"
import { ASSET_BUCKET, isStoragePath } from "@/lib/sistema/assets-storage"
import { extractGoogleDriveFileId, fetchDriveFile } from "@/lib/sistema/google-drive-backup"

type Job = {
  project_id: string; project_name: string; account_id: string
  notice_id: string; position: number; total: number; lease: string; attempts: number; title?: string
  version?: { storage_path?: string; file_url: string; file_type: string; file_size: number
    original_filename?: string; drive_file_id?: string }
}
type Admin = ReturnType<typeof createAdminClient>
const maxBytes = 50_000_000

export async function prepareDocument(admin: Admin, job: Job, chat: string) {
  const v = job.version
  if (!v || !/^\d+$/.test(chat)) throw Error("Adjunto o chat privado inválido")
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(job.project_id) ||
      !job.project_name?.trim() || !job.account_id) throw Error("Proyecto o cuenta sin identificar")
  const path = v.storage_path || (isStoragePath(v.file_url) ? v.file_url : null)
  const drive = v.drive_file_id || extractGoogleDriveFileId(v.file_url || "")
  if (path && (!path.startsWith(job.project_id + "/") || path.includes("..") || /%2e|%2f|%5c|\\/i.test(path))) throw Error("Ruta inválida")
  if (!path && !drive) throw Error("Sin origen")
  const label = [job.project_name.trim().slice(0, 150), job.title?.slice(0, 300), job.position + "/" + job.total].filter(Boolean).join(" · ")
  const body = new FormData()
  body.set("chat_id", chat)
  const storage = admin.storage.from(ASSET_BUCKET)
  if (v.file_size > maxBytes) {
    const url = path ? (await storage.createSignedUrl(path, 86400)).data?.signedUrl
      : "https://drive.google.com/file/d/" + encodeURIComponent(drive!) + "/view"
    if (!url) throw Error("Descarga no disponible")
    body.set("text", label + "\nArchivo de más de 50 MB · " + (path ? "Descarga por 24 h" : "Google Drive") + "\n" + url)
    body.set("disable_web_page_preview", "true")
    return { method: "sendMessage", body }
  }
  let blob = path ? (await storage.download(path)).data : null
  if (!blob && drive) blob = await (await fetchDriveFile(drive, { maxBytes })).blob()
  if (!blob?.size || blob.size > maxBytes || (v.file_size && blob.size !== v.file_size)) throw Error("Descarga incompleta")
  const filename = (v.original_filename || path?.split("/").pop() || "archivo").replace(/[\/\\\r\n]/g, "_")
  body.set("caption", label)
  body.set("document", blob, filename)
  return { method: "sendDocument", body }
}

export async function dispatchTelegramFiles(admin: Admin, deadline: number) {
  const chat = process.env.TELEGRAM_CHAT_ID?.trim()
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim()
  if (!chat || !token) return
  while (deadline - Date.now() > 8000) {
    const {data, error} = await admin.rpc("claim_telegram_publication_file")
    if (error) throw error
    if (!data) return
    const job = data as Job
    async function update(values: Record<string, unknown>) {
      const result = await admin.from("sistema_telegram_publication_files").update(values)
        .eq("notice_id",job.notice_id).eq("position",job.position).eq("lease",job.lease).select("status").single()
      if (result.error || !result.data) throw Error("Entrega sin reserva")
    }
    const retry = (reason: string, seconds = 60) => update({
      status: job.attempts >= 6 ? "review" : "pending", lease:null, error_message:reason,
      available_at:new Date(Date.now()+1000*Math.max(seconds, 15 * 2 ** Math.min(job.attempts,7))).toISOString()
    })
    let payload
    try { payload = await prepareDocument(admin,job,chat) }
    catch { await retry("No se pudo cargar el adjunto de la tarea"); continue }
    if (deadline - Date.now() < 5000) { await retry("Tiempo insuficiente"); return }
    await update({status:"sending"})
    try {
      const response = await fetch("https://api.telegram.org/bot"+token+"/"+payload.method, {
        method:"POST", body:payload.body, signal:AbortSignal.timeout(Math.max(1000,deadline-Date.now())), cache:"no-store"
      })
      const result = await response.json()
      if (result.ok === false) {
        await retry("Telegram "+response.status,Number(result.parameters?.retry_after)||60)
        return
      }
      const msg = result.result
      if (!msg?.message_id || String(msg.chat?.id)!==chat || msg.chat.type!=="private" ||
          (payload.method==="sendDocument" && msg.document?.file_size!==(payload.body.get("document") as Blob).size))
        throw Error("Entrega incierta")
      await update({status:"sent",message_id:msg.message_id,sent_at:new Date().toISOString(),lease:null,error_message:null})
    } catch {
      await update({status:"review",error_message:"Verificar Telegram antes de reenviar",lease:null})
      return
    }
    if(job.position<job.total) await new Promise(resolve=>setTimeout(resolve,1100))
  }
}
