"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Check, Film, Loader2, Upload, X } from "lucide-react"

type CardAsset = {
  id: string
  name: string
  file_type: string | null
  preview_url: string | null
  removable: boolean
}

type Card = {
  task_id: string
  title: string
  task_type: string | null
  assets: CardAsset[]
}

type Transfer = {
  key: string
  taskId: string
  name: string
  progress: number
  error: string | null
}

const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  m4v: "video/x-m4v",
}
const ACCEPT = Object.keys(EXTENSION_TYPES).map((extension) => `.${extension}`).join(",")
const MAX_BYTES = 250 * 1024 * 1024

function contentTypeOf(file: File) {
  if (Object.values(EXTENSION_TYPES).includes(file.type)) return file.type
  return EXTENSION_TYPES[file.name.split(".").pop()?.toLowerCase() || ""] || ""
}

async function call<T>(token: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/social/upload-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, ...body }),
  })
  const payload = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: string } | null
  if (!response.ok || !payload?.ok) throw new Error(payload?.error || "No se pudo completar el pedido")
  return payload.data as T
}

function put(url: string, file: File, contentType: string, onProgress: (value: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("PUT", url)
    request.setRequestHeader("Content-Type", contentType)
    request.setRequestHeader("x-upsert", "false")
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    request.onload = () => (request.status >= 200 && request.status < 300
      ? resolve()
      : reject(new Error(`El almacenamiento rechazó el archivo (estado ${request.status})`)))
    request.onerror = () => reject(new Error("Se cortó la conexión durante la subida"))
    request.send(file)
  })
}

export function UploadLinkClient({ token }: { token: string }) {
  const [project, setProject] = useState("")
  const [cards, setCards] = useState<Card[] | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [dragOver, setDragOver] = useState<string | null>(null)
  const inputs = useRef(new Map<string, HTMLInputElement>())

  const load = useCallback(async () => {
    try {
      const data = await call<{ project: string; cards: Card[] }>(token, { op: "cards" })
      setProject(data.project)
      setCards(data.cards)
    } catch (error) {
      setFatal(error instanceof Error ? error.message : "No se pudo abrir el enlace")
    }
  }, [token])

  useEffect(() => { void load() }, [load])

  const patch = (key: string, change: Partial<Transfer>) =>
    setTransfers((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))

  const upload = async (taskId: string, files: File[]) => {
    for (const file of files) {
      const key = `${taskId}-${Date.now()}-${Math.random().toString(36).slice(2)}`
      setTransfers((current) => [...current, { key, taskId, name: file.name, progress: 0, error: null }])
      const contentType = contentTypeOf(file)
      try {
        if (!contentType) throw new Error("Formato no compatible. Usá JPG, PNG, WEBP, MP4, MOV, WEBM o M4V.")
        if (file.size > MAX_BYTES) throw new Error("El archivo supera 250 MB")
        const signed = await call<{ upload_url: string; upload_path: string }>(token, {
          op: "sign", task_id: taskId, filename: file.name, content_type: contentType, size_bytes: file.size,
        })
        await put(signed.upload_url, file, contentType, (progress) => patch(key, { progress }))
        await call(token, {
          op: "attach", task_id: taskId, upload_path: signed.upload_path,
          name: file.name.replace(/\.[^.]+$/, "").slice(0, 120) || undefined,
        })
        setTransfers((current) => current.filter((item) => item.key !== key))
        await load()
      } catch (error) {
        patch(key, { error: error instanceof Error ? error.message : "No se pudo subir" })
      }
    }
  }

  const remove = async (taskId: string, assetId: string) => {
    try {
      await call(token, { op: "remove", task_id: taskId, asset_id: assetId })
      await load()
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "No se pudo quitar")
    }
  }

  if (fatal) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0a0a0a] p-6 text-white">
        <div className="max-w-sm text-center">
          <h1 className="text-base font-semibold">No se puede usar este enlace</h1>
          <p className="mt-2 text-sm text-white/60">{fatal}</p>
        </div>
      </main>
    )
  }

  if (!cards) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0a0a0a] text-white/60">
        <Loader2 className="h-5 w-5 animate-spin" aria-label="Cargando" />
      </main>
    )
  }

  const busy = transfers.some((item) => !item.error)
  const ready = cards.filter((card) => card.assets.length > 0).length
  const allReady = cards.length > 0 && ready === cards.length && !busy

  return (
    <main className="min-h-screen bg-[#0a0a0a] px-4 py-8 text-white sm:px-6">
      <div className="mx-auto max-w-2xl">
        <header className="mb-6">
          <p className="text-xs text-white/50">{project || "Quepia"}</p>
          <h1 className="mt-1 text-lg font-semibold">Subí cada pieza a su tarjeta</h1>
          <p className="mt-1 text-sm text-white/60">
            Arrastrá el archivo sobre la tarjeta o tocá para elegirlo. Se guarda solo; no hay que confirmar nada.
          </p>
        </header>

        <ul className="flex flex-col gap-2">
          {cards.map((card) => {
            const own = transfers.filter((item) => item.taskId === card.task_id)
            const active = dragOver === card.task_id
            return (
              <li
                key={card.task_id}
                onDragOver={(event) => { event.preventDefault(); setDragOver(card.task_id) }}
                onDragLeave={() => setDragOver((current) => (current === card.task_id ? null : current))}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragOver(null)
                  void upload(card.task_id, Array.from(event.dataTransfer.files))
                }}
                className={`rounded-lg border bg-[#111111] p-3 transition-colors ${active ? "border-white/50 bg-[#161616]" : "border-white/10"}`}
              >
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{card.title}</p>
                    <p className="mt-0.5 text-xs text-white/50">
                      {card.assets.length === 0
                        ? "Sin archivo"
                        : card.assets.length === 1 ? "1 archivo cargado" : `${card.assets.length} archivos cargados`}
                    </p>
                  </div>
                  <input
                    ref={(node) => { if (node) inputs.current.set(card.task_id, node); else inputs.current.delete(card.task_id) }}
                    type="file"
                    accept={ACCEPT}
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      const files = Array.from(event.target.files || [])
                      event.target.value = ""
                      void upload(card.task_id, files)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => inputs.current.get(card.task_id)?.click()}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors ${
                      card.assets.length === 0
                        ? "border-white bg-white text-black hover:bg-white/90"
                        : "border-white/10 text-white/70 hover:bg-white/5"
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {card.assets.length === 0 ? "Elegir archivo" : "Agregar otro"}
                  </button>
                </div>

                {(card.assets.length > 0 || own.length > 0) && (
                  <div className="mt-3 flex flex-col gap-1.5">
                    {card.assets.map((asset) => (
                      <div key={asset.id} className="flex items-center gap-2.5 text-xs">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded border border-white/10 bg-black">
                          {asset.preview_url && asset.file_type?.startsWith("image/")
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={asset.preview_url} alt="" className="h-full w-full object-cover" />
                            : <Film className="h-4 w-4 text-white/40" />}
                        </div>
                        <span className="min-w-0 flex-1 truncate text-white/80">{asset.name}</span>
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-label="Cargado" />
                        {asset.removable && (
                          <button
                            type="button"
                            onClick={() => void remove(card.task_id, asset.id)}
                            className="shrink-0 rounded p-1 text-white/40 hover:bg-white/5 hover:text-white"
                            aria-label={`Quitar ${asset.name}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                    {own.map((item) => (
                      <div key={item.key} className="flex items-center gap-2.5 text-xs">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-white/10">
                          {item.error ? <X className="h-4 w-4 text-red-400" /> : <Loader2 className="h-4 w-4 animate-spin text-white/50" />}
                        </div>
                        <span className="min-w-0 flex-1 truncate text-white/80">{item.name}</span>
                        {item.error
                          ? <span className="max-w-[55%] text-right text-red-400">{item.error}</span>
                          : <span className="tabular-nums text-white/50">{item.progress}%</span>}
                        {item.error && (
                          <button
                            type="button"
                            onClick={() => setTransfers((current) => current.filter((entry) => entry.key !== item.key))}
                            className="shrink-0 rounded p-1 text-white/40 hover:bg-white/5 hover:text-white"
                            aria-label="Descartar"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>

        <p className="mt-5 text-sm text-white/60" aria-live="polite">
          {allReady
            ? "Listo. Volvé al chat y avisale a Claude que ya subiste las piezas."
            : `${ready} de ${cards.length} tarjetas con archivo.`}
        </p>
      </div>
    </main>
  )
}
