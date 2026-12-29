"use client"

import { paramsQuery, relativeAge, formatValue, useSocialData } from "../social-api"
import { Status } from "../../ui"
import { DataTable, DeltaText, Empty, ErrorState, Loading, Metrics, Panel, PLATFORM_LABEL, StatusTag, Warnings } from "../social-ui"
import type { TabProps } from "../social-module"

type MetricCell = { value: number | null; status: string; posts_with_value?: number; posts_total?: number }
type AccountContent = {
  account_id: string; client_id: string; platform: string; username: string | null; posts_published: number
  data_as_of: string | null; metrics: Record<string, MetricCell>
  engagement_rate_reach: { value: number | null; eligible_posts: number; excluded_posts: number; unavailable_reason: string | null }
}
type Comparison = { current: number | null; previous: number | null; absolute_change: number | null; percent_change: number | null; percent_change_unavailable_reason: string | null; current_status?: string }
type CompareResult = {
  result: {
    current_period: { from: string; to: string; incomplete: boolean }
    previous_period: { from: string; to: string }
    comparison: Record<string, Comparison>
    current: { content: { per_account: AccountContent[]; totals: { warnings: string[]; metrics: Record<string, MetricCell & { label_note?: string }> } }; followers: { per_account: Array<{ account_id: string; change: number | null; percent_change: number | null; end: { value: number } | null; status: string }>; totals: { note: string } } }
    warnings: string[]
  }
  evidence: { data_as_of: string | null; timezone: string; generated_at: string }
}
type CoverageResult = { result: { accounts: Array<{ account_id: string; client_name: string; health_status: string; needs_reconnection: boolean; provider_analytics_synced_at: string | null; latest_post_metrics_at: string | null; followers_last_day: string | null; posts_without_metrics: number }>; queue: { queued: number; dead_or_failed_24h: number; oldest_queued_minutes: number | null } } }
type AttentionResult = { result: { pending_now: { threads: number; oldest_pending_minutes: number | null; unassigned: number }; first_human_response_minutes: { median_wall: number | null; p90_wall: number | null }; episodes_opened: number } }

const delta = (item?: Comparison) => item ? { absolute: item.absolute_change, percent: item.percent_change, reason: item.percent_change_unavailable_reason } : null

function Health({ status, reconnect }: { status: string; reconnect: boolean }) {
  if (reconnect || status === "needs_reconnect" || status === "error") return <Status tone="danger">Reconectar</Status>
  if (status === "warning") return <Status tone="warn">Advertencia</Status>
  return <Status className="font-normal">{status === "removed" ? "Eliminada" : status === "healthy" ? "Sana" : "Sin verificar"}</Status>
}

export function AgencyTab({ scope, scopes }: TabProps) {
  const query = paramsQuery(scope)
  const compare = useSocialData<CompareResult>(`/api/admin/social/analytics?op=compare_periods&${query}`)
  const coverage = useSocialData<CoverageResult>(`/api/admin/social/analytics?op=coverage&${query}`)
  const attention = useSocialData<AttentionResult>(`/api/admin/social/analytics?op=attention&${query}`)

  if (compare.loading && !compare.data) return <Loading />
  if (compare.error) return <ErrorState error={compare.error} onRetry={compare.reload} />
  if (!compare.data) return null
  const data = compare.data.result
  const coverageByAccount = new Map((coverage.data?.result.accounts ?? []).map((row) => [row.account_id, row]))
  const clientName = new Map(scopes.clients.map((client) => [client.id, client.name]))
  const followersByAccount = new Map(data.current.followers.per_account.map((row) => [row.account_id, row]))

  const pending = attention.data?.result.pending_now.threads
  const unassigned = attention.data?.result.pending_now.unassigned
  const failures = coverage.data?.result.queue.dead_or_failed_24h

  return (
    <div>
      <div className="space-y-2 pb-6">
        {attention.error && <ErrorState error={new Error("No se pudieron cargar los pendientes de respuesta.")} onRetry={attention.reload} />}
        {coverage.error && <ErrorState error={new Error("No se pudo cargar la salud de las cuentas ni el estado de la sincronización.")} onRetry={coverage.reload} />}
        <Metrics columns={6} items={[
          { label: "Sin responder", value: pending, tone: pending ? "warn" : "default", definition: "hilos con mensajes o comentarios entrantes sin respuesta, incluidos los sin asignar." },
          { label: "Sin asignar", value: unassigned, tone: unassigned ? "warn" : "default" },
          { label: "Primera respuesta (min)", value: attention.data?.result.first_human_response_minutes.median_wall, definition: "mediana de la primera respuesta humana, en minutos de reloj. En Bandeja están el horario laboral y el p90." },
          { label: "Publicaciones", value: data.comparison.posts_published?.current, delta: delta(data.comparison.posts_published), definition: "una publicación multiplataforma cuenta una vez por cuenta." },
          { label: "Sincronizaciones en espera", value: coverage.data?.result.queue.queued },
          { label: "Fallas en 24 h", value: failures, tone: failures ? "danger" : "default" },
        ]} />
      </div>
      <Panel title="Cuentas" count={data.current.content.per_account.length} description={`Del ${data.current_period.from} al ${data.current_period.to}${data.current_period.incomplete ? " (incompleto: incluye hoy)" : ""}, comparado con ${data.previous_period.from} al ${data.previous_period.to}.`}>
        {data.current.content.per_account.length === 0 ? <Empty hint="Cambiá los filtros o asigná un cliente a las cuentas en Conexiones.">No hay cuentas con cliente asignado en este alcance.</Empty> : (
          <DataTable label="Cuentas" minWidth={960} head={[
            { label: "Cuenta" }, { label: "Salud" }, { label: "Publicaciones", right: true }, { label: "Vistas", right: true },
            { label: "Suma de alcances", right: true, title: "Suma de alcances por publicación: no son personas únicas" },
            { label: "Engagement / alcance", right: true, title: "(likes+comentarios+compartidos+guardados) / alcance, ponderado" },
            { label: "Seguidores", right: true }, { label: "Métricas" },
          ]}>
            {data.current.content.per_account.map((row) => {
              const cover = coverageByAccount.get(row.account_id)
              const followers = followersByAccount.get(row.account_id)
              return (
                <tr key={row.account_id} className="align-top">
                  <td className="max-w-60">
                    <div className="truncate font-medium text-sys-strong">@{row.username}</div>
                    <div className="truncate text-[12px] text-sys-dim">{clientName.get(row.client_id)} · {PLATFORM_LABEL[row.platform] ?? row.platform}</div>
                  </td>
                  <td>{cover ? <Health status={cover.health_status} reconnect={cover.needs_reconnection} /> : "—"}</td>
                  <td className="text-right tabular-nums">{row.posts_published}</td>
                  <td className="text-right tabular-nums">{formatValue(row.metrics.views?.value)}<div><StatusTag status={row.metrics.views?.status} /></div></td>
                  <td className="text-right tabular-nums">{formatValue(row.metrics.reach?.value)}<div><StatusTag status={row.metrics.reach?.status} /></div></td>
                  <td className="text-right tabular-nums" title={`${row.engagement_rate_reach.eligible_posts} publicaciones elegibles, ${row.engagement_rate_reach.excluded_posts} excluidas`}>
                    {row.engagement_rate_reach.value === null ? <span className="text-sys-dim">No disponible</span> : formatValue(row.engagement_rate_reach.value, "ratio")}
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums">
                    {followers?.end ? formatValue(followers.end.value) : "—"}
                    {followers && <div><DeltaText delta={{ absolute: followers.change, percent: followers.percent_change, reason: followers.change !== null && followers.percent_change === null ? "denominador_cero" : null }} /></div>}
                  </td>
                  <td className="whitespace-nowrap text-[12px] text-sys-dim">
                    {relativeAge(cover?.latest_post_metrics_at ?? row.data_as_of)}
                    {cover?.posts_without_metrics ? <span className="block text-sys-warn">{cover.posts_without_metrics} sin métricas</span> : null}
                  </td>
                </tr>
              )
            })}
          </DataTable>
        )}
        <Warnings items={[...data.warnings, ...data.current.content.totals.warnings]} />
        <p className="mt-3 max-w-[90ch] text-[12px] text-sys-dim">
          Datos: {compare.data.evidence.data_as_of ? relativeAge(compare.data.evidence.data_as_of) : "sin sincronizar"} (zona {compare.data.evidence.timezone}). El cambio de seguidores es de la cuenta completa, no se atribuye a proyectos.
          No hay un engagement global de agencia porque los denominadores de distintas cuentas y redes no son comparables.
        </p>
      </Panel>
    </div>
  )
}
