"use client"

import { useCallback, useState } from "react"
import { Radio, RefreshCw } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Button, EmptyState, IconButton, Loading, Modal, Section, Status, SURFACE } from "../ui"
import { BOARD_BUTTON } from "./board-popover"

const PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "tiktok", label: "TikTok" },
  { id: "youtube", label: "YouTube" },
  { id: "twitter", label: "X / Twitter" },
  { id: "threads", label: "Threads" },
] as const

const platformLabel = (id: string) => PLATFORMS.find((platform) => platform.id === id)?.label ?? id

type ZernioAccount = {
  id: string
  zernio_account_id: string
  platform: string
  username: string | null
  display_name: string | null
  is_active: boolean
  needs_reconnection: boolean
}

type ProjectState = {
  configured: boolean
  canManage: boolean
  accounts: ZernioAccount[]
  syncError?: string | null
  profile?: {
    name: string
    status: string
    lastSyncedAt?: string | null
  }
}

export function ZernioProjectControl({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<ProjectState | null>(null)
  const [loading, setLoading] = useState(false)
  const [action, setAction] = useState<string | null>(null)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const response = await fetch(`/api/zernio/project?projectId=${encodeURIComponent(projectId)}`, {
        cache: "no-store",
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo consultar Zernio")
      setState(data as ProjectState)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "No se pudo consultar Zernio")
    } finally {
      setLoading(false)
    }
  }, [projectId])

  const handleOpen = () => {
    setOpen(true)
    void load()
  }

  const activate = async () => {
    setAction("activate")
    setError("")
    try {
      const response = await fetch("/api/zernio/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "No se pudo activar Zernio")
      setState({ ...data, canManage: true } as ProjectState)
    } catch (activateError) {
      setError(activateError instanceof Error ? activateError.message : "No se pudo activar Zernio")
    } finally {
      setAction(null)
    }
  }

  const connect = async (platform: string, loginMethod?: "facebook_login") => {
    setAction(loginMethod ? `${platform}:${loginMethod}` : platform)
    setError("")
    try {
      const response = await fetch("/api/zernio/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, platform, loginMethod }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.authUrl) throw new Error(data?.error || "No se pudo iniciar la conexión")
      window.location.assign(data.authUrl)
    } catch (connectError) {
      setError(connectError instanceof Error ? connectError.message : "No se pudo iniciar la conexión")
      setAction(null)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className={BOARD_BUTTON}
        title="Canales sociales conectados con Zernio"
      >
        <Radio className="h-3.5 w-3.5" />
        Zernio
      </button>

      {open && (
        <div className="relative z-[80]">
          <Modal title="Publicación social" description="Cuentas de Zernio conectadas a este proyecto." size="sm" onClose={() => setOpen(false)}>
            {loading && !state ? <Loading /> : !state?.configured ? (
              <EmptyState
                title="Este proyecto todavía no está vinculado."
                description="Se creará un perfil aislado en Zernio para sus cuentas."
                action={state?.canManage
                  ? <Button variant="primary" loading={action === "activate"} onClick={activate}>Activar Zernio</Button>
                  : <p className="text-[13px] text-sys-warn">Solo un administrador puede activarlo.</p>}
              />
            ) : (
              <>
                <Section
                  first
                  title="Cuentas conectadas"
                  count={state.accounts.length}
                  actions={<IconButton label="Actualizar cuentas" onClick={() => void load()} disabled={loading}><RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /></IconButton>}
                >
                  {state.accounts.length === 0 ? (
                    <p className="text-[13px] text-sys-dim">Todavía no hay cuentas conectadas.</p>
                  ) : (
                    <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
                      {state.accounts.map((account) => (
                        <li key={account.zernio_account_id} className="flex min-h-12 items-center justify-between gap-3 px-3 py-2 text-[13px]">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-sys-strong">{account.display_name || account.username || "Cuenta conectada"}</p>
                            <p className="text-[12px] text-sys-dim">{platformLabel(account.platform)}</p>
                          </div>
                          {account.is_active && !account.needs_reconnection ? (
                            <Status tone="ok">Lista</Status>
                          ) : state.canManage ? (
                            <Button loading={action === account.platform} disabled={Boolean(action)} onClick={() => void connect(account.platform)} className="text-sys-warn">Reconectar</Button>
                          ) : (
                            <Status tone="warn">Desconectada</Status>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {state.profile?.name && <p className="mt-2 text-[12px] text-sys-dim">Perfil de Zernio: {state.profile.name}</p>}
                </Section>

                {state.canManage && (
                  <Section title="Conectar otra cuenta" className="pb-2 pt-4">
                    <div className="flex flex-wrap gap-2">
                      {PLATFORMS.map((platform) => (
                        <Button key={platform.id} loading={action === platform.id} disabled={Boolean(action)} onClick={() => void connect(platform.id)}>{platform.label}</Button>
                      ))}
                    </div>
                    <p className="mt-3 text-[12px] text-sys-dim">
                      Instagram se conecta con su propio usuario. Para usar música de Instagram o colaboración pagada,{" "}
                      <button
                        type="button"
                        onClick={() => void connect("instagram", "facebook_login")}
                        disabled={Boolean(action)}
                        className="text-sys-soft underline underline-offset-2 hover:text-sys-accent disabled:opacity-40"
                      >
                        conectalo a través de Facebook
                      </button>
                      .
                    </p>
                  </Section>
                )}
              </>
            )}

            {(error || state?.syncError) && (
              <p role="alert" className="mt-4 text-[13px] text-sys-danger">{error || state?.syncError}</p>
            )}
          </Modal>
        </div>
      )}
    </>
  )
}
