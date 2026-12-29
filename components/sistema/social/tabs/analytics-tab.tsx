"use client"

import { useState } from "react"
import { formatValue, paramsQuery, useSocialData } from "../social-api"
import { DataTable, Empty, ErrorState, LineChart, Loading, Metrics, Panel, Select, shortDay, StatusTag, Warnings } from "../social-ui"
import type { TabProps } from "../social-module"

type Comparison = { current: number | null; previous: number | null; absolute_change: number | null; percent_change: number | null; percent_change_unavailable_reason: string | null; current_status?: string }
type CompareResult = { result: {
  comparison: Record<string, Comparison>
  interaction_decomposition: { total_change?: number; volume_effect?: number; rate_effect?: number; interactions_per_post_current?: number; interactions_per_post_previous?: number; eligible_posts_current?: number; eligible_posts_previous?: number; formula?: string; unavailable_reason?: string }
  previous_period: { from: string; to: string }
  warnings: string[]
} }
type SeriesResult = { result: { metric: string; series: { total: Array<{ bucket: string; value: number | null; posts?: number; accounts_reporting?: number; complete?: boolean; observations_without_previous_day?: number }>; semantics: string } } }
type OverviewResult = { result: { account_insights: { rows: Array<{ account_id: string; metric: string; value: number | null; unavailable_reason: string | null; period_start: string; period_end: string }>; note: string } } }

const METRICS = [
  { key: "views", label: "Vistas" },
  { key: "reach", label: "Suma de alcances", hint: "Suma de alcances por publicación: no son personas únicas." },
  { key: "likes", label: "Me gusta" },
  { key: "comments", label: "Comentarios" },
  { key: "shares", label: "Compartidos" },
  { key: "saves", label: "Guardados" },
]

const delta = (item?: Comparison) => item ? { absolute: item.absolute_change, percent: item.percent_change, reason: item.percent_change_unavailable_reason } : null

export function AnalyticsTab({ scope, scopes }: TabProps) {
  const [metric, setMetric] = useState("followers")
  const [attribution, setAttribution] = useState("publish")
  const [granularity, setGranularity] = useState("day")
  const compare = useSocialData<CompareResult>(`/api/admin/social/analytics?op=compare_periods&${paramsQuery(scope)}`)
  const series = useSocialData<SeriesResult>(`/api/admin/social/analytics?op=timeseries&${paramsQuery({ ...scope, metric, attribution, granularity })}`)
  const overview = useSocialData<OverviewResult>(`/api/admin/social/overview?${paramsQuery(scope)}`)

  if (compare.loading && !compare.data) return <Loading />
  if (compare.error) return <ErrorState error={compare.error} onRetry={compare.reload} />
  const data = compare.data?.result
  const decomposition = data?.interaction_decomposition

  const accountName = new Map(scopes.accounts.map((account) => [account.id, account.username]))

  return (
    <div>
      {data && (
        <Metrics className="pb-6" columns={4} items={[
          ...METRICS.map((item) => ({ label: item.label, definition: item.hint, value: data.comparison[item.key]?.current, status: data.comparison[item.key]?.current_status, delta: delta(data.comparison[item.key]) })),
          { label: "Engagement / alcance", unit: "ratio", value: data.comparison.engagement_rate_reach?.current, delta: delta(data.comparison.engagement_rate_reach),
            definition: "suma de interacciones sobre suma de alcances, en publicaciones con los cinco componentes soportados." },
          { label: "Cambio de seguidores", value: data.comparison.followers_change?.current, delta: delta(data.comparison.followers_change),
            definition: "suma de cambios de cada cuenta; no es audiencia deduplicada." },
        ]} />
      )}
      <Panel title="Evolución" actions={
        <>
          <Select inline label="Métrica" value={metric} onChange={setMetric} options={[
            { value: "followers", label: "Seguidores" }, { value: "posts_published", label: "Publicaciones" },
            ...METRICS.map((item) => ({ value: item.key, label: item.label })),
          ]} />
          {!["followers", "posts_published"].includes(metric) && (
            <Select inline label="Atribución" value={attribution} onChange={setAttribution} options={[
              { value: "publish", label: "Por fecha de publicación" }, { value: "received", label: "Por día en que se recibió" },
            ]} />
          )}
          <Select inline label="Agrupar" value={granularity} onChange={setGranularity} options={[
            { value: "day", label: "Por día" }, { value: "week", label: "Por semana" }, { value: "month", label: "Por mes" },
          ]} />
        </>
      }>
        {series.loading && !series.data ? <Loading /> : <ErrorState error={series.error} onRetry={series.reload} />}
        {series.data && (
          <>
            <LineChart title={metric === "followers" ? "Seguidores acumulados de las cuentas elegidas" : `Total por ${granularity === "day" ? "día" : granularity === "week" ? "semana" : "mes"}`}
              points={series.data.result.series.total.map((point) => ({
                label: point.bucket,
                value: point.value === null ? null : Number(point.value),
                note: point.complete === false ? `Sin dato de todas las cuentas (${point.accounts_reporting} reportaron): no se suma parcialmente` : point.observations_without_previous_day ? `${point.observations_without_previous_day} observación(es) sin día previo` : undefined,
              }))} />
            <p className="mt-2 max-w-[90ch] text-[12px] text-sys-dim">{series.data.result.series.semantics}</p>
          </>
        )}
      </Panel>
      {data && (
        <Panel title="¿Más publicaciones o mejor rendimiento por publicación?" description={`Comparado con ${data.previous_period.from} al ${data.previous_period.to}.`}>
          {decomposition?.unavailable_reason ? <p className="text-[13px] text-sys-dim">{decomposition.unavailable_reason}</p> : decomposition && (
            <>
              <Metrics columns={3} items={[
                { label: "Cambio total de interacciones", value: decomposition.total_change },
                { label: "Por cantidad de publicaciones", value: decomposition.volume_effect, note: `De ${formatValue(decomposition.eligible_posts_previous)} a ${formatValue(decomposition.eligible_posts_current)} publicaciones` },
                { label: "Por rendimiento de cada una", value: decomposition.rate_effect, note: `De ${formatValue(decomposition.interactions_per_post_previous)} a ${formatValue(decomposition.interactions_per_post_current)} por publicación` },
              ]} />
              <p className="mt-2 max-w-[90ch] text-[12px] text-sys-dim">{decomposition.formula}. Es una descomposición contable, no prueba causalidad.</p>
            </>
          )}
          <Warnings items={data.warnings} />
        </Panel>
      )}
      <Panel title="Datos de cuenta de Instagram" description={overview.data?.result.account_insights.note}>
        {overview.loading && !overview.data ? <Loading /> : <ErrorState error={overview.error} onRetry={overview.reload} />}
        {overview.data && overview.data.result.account_insights.rows.length === 0 && <Empty hint="Se sincronizan ventanas completas de 7 y 30 días. Probá con un período más largo.">No hay ventanas completas en este período.</Empty>}
        {overview.data && overview.data.result.account_insights.rows.length > 0 && (
          <DataTable label="Datos de cuenta de Instagram" minWidth={520} head={[{ label: "Métrica" }, { label: "Cuenta" }, { label: "Período" }, { label: "Valor", right: true }]}>
            {overview.data.result.account_insights.rows.map((row) => (
              <tr key={`${row.account_id}-${row.metric}-${row.period_start}`} className="align-top">
                <td className="text-sys-strong first-letter:uppercase">{row.metric.replace("ig_account_", "").replace(/_/g, " ")}</td>
                <td>{accountName.get(row.account_id) ? `@${accountName.get(row.account_id)}` : "—"}</td>
                <td className="whitespace-nowrap text-sys-dim">{shortDay(row.period_start)} al {shortDay(row.period_end)}</td>
                <td className="text-right tabular-nums text-sys-strong">{formatValue(row.value)}{row.value === null && <div className="text-[12px] text-sys-dim">{row.unavailable_reason ?? <StatusTag status="no_data" />}</div>}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </Panel>
    </div>
  )
}
