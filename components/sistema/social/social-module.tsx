"use client"

import dynamic from "next/dynamic"
import { useMemo, useState } from "react"
import { ListFilter } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Button, INPUT, Page, TabBar } from "../ui"
import { shiftDate, todayLocal, useSocialData, useSocialScope, type SocialScope } from "./social-api"
import { ErrorState, Loading, Notice, PLATFORM_LABEL, Select } from "./social-ui"

export type ScopesResult = {
  result: {
    clients: Array<{ id: string; name: string }>
    projects: Array<{ id: string; name: string; client_id: string }>
    accounts: Array<{ id: string; client_id: string; platform: string; username: string | null; health_status: string; project_ids: string[] }>
    unassigned: { profiles: number; accounts: number; projects: number }
  }
}

export type TabProps = { scope: SocialScope; scopes: ScopesResult["result"] }

const tabFallback = () => <Loading />
const AgencyTab = dynamic(() => import("./tabs/agency-tab").then((mod) => mod.AgencyTab), { loading: tabFallback })
const AnalyticsTab = dynamic(() => import("./tabs/analytics-tab").then((mod) => mod.AnalyticsTab), { loading: tabFallback })
const ContentTab = dynamic(() => import("./tabs/content-tab").then((mod) => mod.ContentTab), { loading: tabFallback })
const InboxTab = dynamic(() => import("./tabs/inbox-tab").then((mod) => mod.InboxTab), { loading: tabFallback })
const AutomationsTab = dynamic(() => import("./tabs/automations-tab").then((mod) => mod.AutomationsTab), { loading: tabFallback })
const ConnectionsTab = dynamic(() => import("./tabs/connections-tab").then((mod) => mod.ConnectionsTab), { loading: tabFallback })
const AiTab = dynamic(() => import("./tabs/ai-tab").then((mod) => mod.AiTab), { loading: tabFallback })

const TABS: Array<{ id: string; label: string }> = [
  { id: "agency", label: "Agencia" },
  { id: "analytics", label: "Analítica" },
  { id: "content", label: "Contenido" },
  { id: "inbox", label: "Bandeja" },
  { id: "automations", label: "Automatizaciones" },
  { id: "ai", label: "Análisis con IA" },
  { id: "connections", label: "Conexiones" },
]

const PERIODS = [
  { value: "7", label: "Últimos 7 días" },
  { value: "30", label: "Últimos 30 días" },
  { value: "90", label: "Últimos 90 días" },
  { value: "custom", label: "Personalizado" },
]

export function SocialModule() {
  const { scope, tab, selected, update } = useSocialScope()
  const scopes = useSocialData<ScopesResult>("/api/admin/social/analytics?op=scopes")

  const options = useMemo(() => {
    const data = scopes.data?.result
    const accounts = (data?.accounts ?? []).filter((account) =>
      (!selected.client || account.client_id === selected.client)
      && (!selected.platform || account.platform === selected.platform)
      && (!selected.project || account.project_ids.includes(selected.project)))
    return {
      clients: data?.clients ?? [],
      projects: (data?.projects ?? []).filter((project) => !selected.client || project.client_id === selected.client),
      platforms: Array.from(new Set((data?.accounts ?? []).filter((account) => !selected.client || account.client_id === selected.client).map((account) => account.platform))),
      accounts,
    }
  }, [scopes.data, selected.client, selected.platform, selected.project])

  const today = todayLocal()
  const periodDays = scope.to === today && scope.from ? String(Math.round((Date.parse(scope.to) - Date.parse(scope.from)) / 86_400_000) + 1) : "custom"
  const period = selected.period === "custom" ? "custom" : PERIODS.some((item) => item.value === periodDays) ? periodDays : "custom"
  // Un cambio de alcance cierra detalles y descarta borradores del contexto
  // anterior antes de permitir otra acción (especialmente enviar respuestas).
  const scopeKey = JSON.stringify(scope)

  const [showFilters, setShowFilters] = useState(false)
  const extraFilters = [selected.project, selected.platform, selected.account].filter(Boolean).length
  const extra = cn(!showFilters && "hidden sm:block")

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[#0a0a0a] text-sys-strong">
      <div className="shrink-0 border-b border-sys-line">
        <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6 sm:pt-5">
          <h1 className="text-xl font-semibold">Gestión social</h1>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center" role="group" aria-label="Filtros">
            <Select inline label="Cliente" value={selected.client} onChange={(value) => update({ client: value || null })}
              options={[{ value: "", label: "Todos los clientes" }, ...options.clients.map((client) => ({ value: client.id, label: client.name }))]} />
            <Select inline label="Período" value={period} onChange={(value) => {
              if (value === "custom") {
                update({ period: "custom", from: scope.from, to: scope.to })
                return
              }
              update({ period: null, to: null, from: shiftDate(today, -(Number(value) - 1)) })
            }} options={PERIODS} />
            {period === "custom" && (
              <>
                <input type="date" aria-label="Desde" value={scope.from} max={scope.to} onChange={(event) => update({ from: event.target.value || null })} className={cn(INPUT, "h-8 py-0 sm:w-36 [@media(pointer:coarse)]:h-10")} />
                <input type="date" aria-label="Hasta" value={scope.to} min={scope.from} onChange={(event) => update({ to: event.target.value || null })} className={cn(INPUT, "h-8 py-0 sm:w-36 [@media(pointer:coarse)]:h-10")} />
              </>
            )}
            <Button className="col-span-2 sm:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((value) => !value)}>
              <ListFilter className="h-3.5 w-3.5" aria-hidden /> {showFilters ? "Menos filtros" : "Más filtros"}{extraFilters > 0 && ` (${extraFilters})`}
            </Button>
            <Select inline className={extra} label="Proyecto" value={selected.project} onChange={(value) => update({ project: value || null })}
              options={[{ value: "", label: "Todos los proyectos" }, ...options.projects.map((project) => ({ value: project.id, label: project.name }))]} />
            {selected.project && (
              <Select inline className={extra} label="Qué se cuenta del proyecto" value={selected.mode} onChange={(value) => update({ mode: value === "accounts" ? "accounts" : null })}
                options={[{ value: "attributed", label: "Contenido atribuido" }, { value: "accounts", label: "Cuentas vinculadas" }]} />
            )}
            <Select inline className={extra} label="Plataforma" value={selected.platform} onChange={(value) => update({ platform: value || null })}
              options={[{ value: "", label: "Todas las redes" }, ...options.platforms.map((platform) => ({ value: platform, label: PLATFORM_LABEL[platform] ?? platform }))]} />
            <Select inline className={extra} label="Cuenta" value={selected.account} onChange={(value) => update({ account: value || null })}
              options={[{ value: "", label: "Todas las cuentas" }, ...options.accounts.map((account) => ({ value: account.id, label: `@${account.username ?? account.id.slice(0, 6)}` }))]} />
          </div>
          <TabBar label="Secciones de gestión social" items={TABS} value={tab} onChange={(id) => update({ tab: id === "agency" ? null : id })} className="mt-2 border-b-0 [&>button]:mb-0" />
        </div>
      </div>
      <Page>
        {scopes.loading && !scopes.data && <Loading label="Cargando cuentas" />}
        <ErrorState error={scopes.error} onRetry={scopes.reload} />
        {scopes.data && (
          <>
            {scopes.data.result.unassigned.accounts > 0 && tab !== "connections" && (
              <Notice tone="warn" className="mb-5" action={<Button onClick={() => update({ tab: "connections" })}>Ir a Conexiones</Button>}>
                {scopes.data.result.unassigned.accounts === 1 ? "Hay 1 cuenta sin cliente asignado: no entra" : `Hay ${scopes.data.result.unassigned.accounts} cuentas sin cliente asignado: no entran`} en analítica ni bandeja.
              </Notice>
            )}
            {tab === "agency" && <AgencyTab scope={scope} scopes={scopes.data.result} />}
            {tab === "analytics" && <AnalyticsTab scope={scope} scopes={scopes.data.result} />}
            {tab === "content" && <ContentTab key={scopeKey} scope={scope} scopes={scopes.data.result} />}
            {tab === "inbox" && <InboxTab key={scopeKey} scope={scope} scopes={scopes.data.result} />}
            {tab === "automations" && <AutomationsTab key={scopeKey} scope={scope} scopes={scopes.data.result} />}
            {tab === "ai" && <AiTab key={scopeKey} scope={scope} scopes={scopes.data.result} />}
            {tab === "connections" && <ConnectionsTab scope={scope} scopes={scopes.data.result} onScopesChanged={scopes.reload} />}
          </>
        )}
      </Page>
    </div>
  )
}
