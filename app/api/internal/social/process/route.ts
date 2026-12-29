import { dispatchPublicationTelegramNotices } from "@/lib/zernio/publication-telegram"
import { createServerWorker, isScheduledTrigger, json, workerId } from "@/lib/social/server"
import { errorBody } from "@/lib/social/errors"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
// El trabajo en curso puede pasarse del presupuesto del worker: con 60 s la
// función se cortaba a la mitad y perdía lo que faltaba.
export const maxDuration = 300

// Procesamiento programado del módulo social. Lo invoca cada 10 minutos el
// programador de la base (pg_cron) y, de respaldo, el workflow de GitHub.
async function handle(request: Request) {
  if (!process.env.CRON_SECRET) return json({ error: "CRON_SECRET no configurado" }, 503)
  try {
    if (!await isScheduledTrigger(request)) return json({ error: "No autorizado" }, 401)
    if (!process.env.ZERNIO_API_KEY) return json({ error: "ZERNIO_API_KEY no configurada" }, 503)
    const result = await createServerWorker().runOnce({ workerId: workerId("scheduled"), budgetMs: 48_000 })
    // Después del worker: así avisa lo que se acaba de confirmar.
    const telegram = process.env.TELEGRAM_BOT_TOKEN ? await dispatchPublicationTelegramNotices() : "sin configurar"
    return json({ ok: true, ...result, telegram })
  } catch (error) {
    // Sin migraciones aplicadas responde 503 "setup_required" en vez de 500.
    const { status, body } = errorBody(error)
    return json(body, status)
  }
}

export const GET = handle
export const POST = handle
