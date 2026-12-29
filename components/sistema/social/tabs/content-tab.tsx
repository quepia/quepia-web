"use client"

import { useState } from "react"
import Image from "next/image"
import { Download, ExternalLink, ImageIcon } from "lucide-react"
import { formatDateTime, formatValue, paramsQuery, socialFetch, useSocialData, type SocialApiError } from "../social-api"
import { cn } from "@/lib/sistema/utils"
import { Modal, ROW, Section, Status, SURFACE } from "../../ui"
import { Button, DataTable, Empty, ErrorState, FORMAT_LABEL, LineChart, Loading, Metrics, Panel, PLATFORM_LABEL, Select } from "../social-ui"
import type { TabProps } from "../social-module"

const providerImageLoader = ({ src }: { src: string }) => src

type RankResult = { result: {
  rows: Array<{ rank: number; post_id: string; platform: string; format: string; origin: string; published_at: string; permalink: string | null; thumbnail_url: string | null; caption_excerpt: string | null; value: number }>
  sample: { posts_in_scope: number; ranked: number; excluded_not_supported: number; excluded_too_young: number; excluded_missing_observation: number }
  method: string
} }
type FormatsResult = { result: { groups: Array<{ format: string; platform: string; n: number; posts_total: number; median: number | null; p25: number | null; p75: number | null; max: number | null; small_sample: boolean }>; method: string } }
type PostResult = { result: {
  post: { id: string; client_id: string; platform: string; format: string; origin: string; published_at: string; permalink: string | null; caption_excerpt: string | null; task_id: string | null; provider_sync_status: string | null; metrics_observed_at: string | null }
  account: { username: string }
  projects: Array<{ project_id: string; name: string; source: string }>
  metrics: Array<{ metric: string; label: string; unit: string; status: string; value: number | null; provider_synced_at: string | null }>
  series: Record<string, Array<{ day: string; value: number; source: string }>>
  series_semantics: string
} }

const RANK_METRICS = [
  { value: "views", label: "Vistas" }, { value: "reach", label: "Alcance" }, { value: "interactions", label: "Interacciones" },
  { value: "engagement_rate_reach", label: "Engagement / alcance" }, { value: "saves", label: "Guardados" }, { value: "shares", label: "Compartidos" },
  { value: "comments", label: "Comentarios" }, { value: "ig_reels_avg_watch_time", label: "Tiempo medio (Reels)" },
]
const ORIGIN_LABEL: Record<string, string> = { quepia: "Publicado desde Quepia", zernio_api: "Vía API (fuera de Quepia)", external: "Publicado en la plataforma" }

export function ContentTab({ scope, scopes }: TabProps) {
  const [metric, setMetric] = useState("views")
  const [age, setAge] = useState("7")
  const [format, setFormat] = useState("")
  const [origin, setOrigin] = useState("")
  const [openPost, setOpenPost] = useState<string | null>(null)
  const filters = { ...scope, ...(format ? { formats: [format] } : {}), ...(origin ? { origins: [origin] } : {}) }
  const rankParams = { ...filters, metric, limit: 20, ...(age ? { age_days: Number(age) } : {}) }
  const rank = useSocialData<RankResult>(`/api/admin/social/posts?${paramsQuery(rankParams)}`)
  const formats = useSocialData<FormatsResult>(`/api/admin/social/analytics?op=compare_formats&${paramsQuery({ ...filters, metric: ["views", "reach", "likes", "comments", "shares", "saves"].includes(metric) ? metric : "views", ...(age ? { age_days: Number(age) } : {}) })}`)
  const unit = metric === "engagement_rate_reach" ? "ratio" : metric.startsWith("ig_reels") ? "milliseconds" : undefined

  const sample = rank.data?.result.sample

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <Select inline label="Ordenar por" value={metric} onChange={setMetric} options={RANK_METRICS} />
        <Select inline label="Edad comparable" value={age} onChange={setAge} options={[
          { value: "", label: "Valor vigente" }, { value: "1", label: "A 1 día" }, { value: "3", label: "A 3 días" },
          { value: "7", label: "A 7 días" }, { value: "14", label: "A 14 días" }, { value: "30", label: "A 30 días" },
        ]} />
        <Select inline label="Formato" value={format} onChange={setFormat} options={[{ value: "", label: "Todos los formatos" }, ...Object.entries(FORMAT_LABEL).map(([value, label]) => ({ value, label }))]} />
        <Select inline label="Origen" value={origin} onChange={setOrigin} options={[{ value: "", label: "Todos los orígenes" }, ...Object.entries(ORIGIN_LABEL).map(([value, label]) => ({ value, label }))]} />
        <a href={`/api/admin/social/export?op=rank_posts&${paramsQuery(rankParams)}`}
          className="col-span-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-sys-line px-3 text-[13px] text-sys-soft hover:bg-sys-line/60 hover:text-sys-strong sm:ml-auto [@media(pointer:coarse)]:h-10">
          <Download className="h-3.5 w-3.5" aria-hidden /> Descargar CSV
        </a>
      </div>
      <Panel first title="Ranking de publicaciones" count={sample ? `${sample.ranked} de ${sample.posts_in_scope}` : undefined} description={rank.data?.result.method}>
        {rank.loading && !rank.data ? <Loading /> : <ErrorState error={rank.error} onRetry={rank.reload} />}
        {rank.data && sample && (
          <>
            {rank.data.result.rows.length === 0 ? <Empty hint="Probá con un período más largo o con el valor vigente.">No hay publicaciones comparables con estos filtros.</Empty> : (
              <ol className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")}>
                {rank.data.result.rows.map((row) => (
                  <li key={row.post_id}>
                    <button type="button" onClick={() => setOpenPost(row.post_id)} className={cn(ROW, "w-full text-left focus-visible:!outline-offset-[-2px]")}>
                      <span className="w-5 shrink-0 text-right tabular-nums text-sys-dim">{row.rank}</span>
                      {row.thumbnail_url
                        ? <Image src={row.thumbnail_url} loader={providerImageLoader} unoptimized width={40} height={40} sizes="40px" alt="" className="h-10 w-10 shrink-0 rounded object-cover" referrerPolicy="no-referrer" />
                        : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-sys-line text-sys-dim"><ImageIcon className="h-4 w-4" aria-hidden /></span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sys-strong">{row.caption_excerpt || "Sin texto"}</span>
                        <span className="block truncate text-[12px] text-sys-dim">{FORMAT_LABEL[row.format] ?? row.format} · {PLATFORM_LABEL[row.platform] ?? row.platform} · {formatDateTime(row.published_at)} · {ORIGIN_LABEL[row.origin]}</span>
                      </span>
                      <span className="shrink-0 text-right font-medium tabular-nums text-sys-strong">{formatValue(row.value, unit)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {sample.posts_in_scope > sample.ranked && <p className="mt-2 text-[12px] text-sys-dim">
              Quedaron afuera: {sample.excluded_too_young} más nuevas que la edad elegida, {sample.excluded_missing_observation} sin dato a esa edad y {sample.excluded_not_supported} sin esa métrica.
            </p>}
          </>
        )}
      </Panel>
      <Panel title="Rendimiento por formato" description={formats.data?.result.method}>
        {formats.loading && !formats.data ? <Loading /> : <ErrorState error={formats.error} />}
        {formats.data && (formats.data.result.groups.length === 0 ? <Empty>Sin publicaciones en el período.</Empty> : (
          <DataTable label="Rendimiento por formato" minWidth={600} head={[
            { label: "Formato" }, { label: "Red" }, { label: "Con dato / total", right: true }, { label: "Mediana", right: true }, { label: "P25 a P75", right: true }, { label: "Máximo", right: true },
          ]}>
            {formats.data.result.groups.map((group) => (
              <tr key={`${group.platform}-${group.format}`}>
                <td className="text-sys-strong">{FORMAT_LABEL[group.format] ?? group.format}</td>
                <td>{PLATFORM_LABEL[group.platform] ?? group.platform}</td>
                <td className="text-right tabular-nums">{group.small_sample && <Status tone="warn" className="mr-2 font-normal">Muestra chica</Status>}{group.n}/{group.posts_total}</td>
                <td className="text-right font-medium tabular-nums text-sys-strong">{formatValue(group.median)}</td>
                <td className="text-right tabular-nums text-sys-dim">{formatValue(group.p25)} a {formatValue(group.p75)}</td>
                <td className="text-right tabular-nums text-sys-dim">{formatValue(group.max)}</td>
              </tr>
            ))}
          </DataTable>
        ))}
      </Panel>
      {openPost && <PostDetail postId={openPost} onClose={() => setOpenPost(null)} projects={scopes.projects} />}
    </div>
  )
}

function PostDetail({ postId, onClose, projects }: { postId: string; onClose: () => void; projects: TabProps["scopes"]["projects"] }) {
  const detail = useSocialData<PostResult>(`/api/admin/social/posts/${postId}`)
  const [attributing, setAttributing] = useState("")
  const [error, setError] = useState<SocialApiError | null>(null)
  const post = detail.data?.result
  const views = post?.series.views ?? []
  const clientProjects = projects.filter((project) => project.client_id === post?.post.client_id)
  return (
    <Modal title="Detalle de publicación" size="lg" onClose={onClose}>
      {detail.loading && <Loading />}
      <ErrorState error={detail.error} />
      {post && (
        <>
          <p className="whitespace-pre-wrap text-[13px] text-sys-strong">{post.post.caption_excerpt || "Sin texto"}</p>
          <p className="mt-2 text-[12px] text-sys-dim">
            @{post.account.username} · {FORMAT_LABEL[post.post.format]} · publicada {formatDateTime(post.post.published_at)} · métricas {formatDateTime(post.post.metrics_observed_at)}
          </p>
          {post.post.permalink && <a href={post.post.permalink} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex items-center gap-1 text-[13px] text-sys-accent hover:underline">Ver en {PLATFORM_LABEL[post.post.platform] ?? post.post.platform} <ExternalLink className="h-3 w-3" aria-hidden /></a>}
          <Metrics className="py-5" columns={4} items={post.metrics.filter((metric) => metric.status !== "not_supported").map((metric) => ({
            label: metric.label, unit: metric.unit,
            value: metric.status === "unverified" || metric.status === "alias" ? null : metric.value,
            status: metric.value === null && metric.status === "supported" ? "no_data" : metric.status === "supported" ? null : metric.status,
          }))} />
          {views.length > 0 && <LineChart title="Vistas acumuladas" points={views.map((point) => ({ label: point.day, value: point.value, note: point.source }))} />}
          <p className="mb-5 mt-2 text-[12px] text-sys-dim">{post.series_semantics}</p>
          <Section title="Proyecto" className="pb-0 pt-4">
            {post.projects.length > 0
              ? post.projects.map((project) => <p key={project.project_id} className="text-[13px] text-sys-strong">{project.name} <span className="text-sys-dim">({project.source === "publication" ? "heredado de la tarea" : "asignado manualmente"})</span></p>)
              : (
                <div className="flex flex-wrap items-end gap-2">
                  <Select className="min-w-0 flex-1 basis-56" label="Sin atribución (publicación externa)" value={attributing} onChange={setAttributing}
                    options={[{ value: "", label: "Elegir proyecto del cliente" }, ...clientProjects.map((project) => ({ value: project.id, label: project.name }))]} />
                  <Button disabled={!attributing} onClick={async () => {
                    try {
                      await socialFetch(`/api/admin/social/posts/${postId}`, { method: "PATCH", json: { project_id: attributing } })
                      detail.reload()
                    } catch (failure) { setError(failure as SocialApiError) }
                  }}>Atribuir</Button>
                </div>
              )}
            <ErrorState error={error} className="mt-3" />
          </Section>
        </>
      )}
    </Modal>
  )
}
