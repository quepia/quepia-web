"use client"

import { useEffect, useState } from "react"
import { Plus } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { Field, INPUT, ROW, Status, SURFACE, type Tone } from "../../ui"
import { paramsQuery, socialFetch, useSocialData, SocialApiError } from "../social-api"
import { Button, Checkbox, Empty, ErrorState, Loading, Notice, Panel, PLATFORM_LABEL, Select } from "../social-ui"
import { useVisiblePolling } from "@/lib/hooks/use-visible-polling"
import { friendlyZernioError } from "@/lib/zernio/friendly-error"
import type { TabProps } from "../social-module"

type Conflict = { automation_id: string; name: string; status: string; severity: "blocking" | "warning"; reason: string }
type Automation = {
  id: string; client_id: string; account_id: string; account_username: string; platform: string; engine: string; name: string
  trigger: string | null; platform_post_id: string | null; status: string; version: number; config: Record<string, unknown>; config_hash: string
  daily_cap: number | null; last_provider_stats: Record<string, number> | null; last_error: string | null; conflicts: Conflict[]
  runs_24h: Record<string, number> | null
}
type Simulation = {
  simulation: { total: number; matched: number; results: Array<{ id: string; matched: boolean; reason: string }>; note: string }
  conflicts: Conflict[]; config_hash: string; provider_preview: Record<string, unknown> | null; external_effects: string
}
type Inventory = { admins: Array<{ id: string; name: string }> }

const ENGINE_LABEL: Record<string, string> = {
  zernio_comment_to_dm: "Comentario a mensaje directo (Zernio)", quepia_assignment: "Asignación automática (Quepia)", quepia_sla_reminder: "Recordatorio de SLA (Quepia)",
}
const STATUS_LABEL: Record<string, string> = {
  draft: "Borrador", pending_activation: "Activando…", active: "Activa", pending_pause: "Pausando…", paused: "Pausada",
  error: "Error", external_unmanaged: "Creada fuera de Quepia", archived: "Archivada",
}

const STATUS_TONE: Record<string, Tone> = { active: "ok", error: "danger", pending_activation: "warn", pending_pause: "warn" }
const TRIGGER_LABEL: Record<string, string> = { comment: "Comentario con palabra clave", story_reply: "Respuesta a historia" }
const MATCH_LABEL: Record<string, string> = { word: "Palabra completa", contains: "Contiene", exact: "Comentario exacto" }

/** La configuración en palabras. El JSON exacto queda siempre disponible debajo. */
function readableConfig(config: Record<string, unknown>, admins: Array<{ id: string; name: string }>) {
  const list = (value: unknown) => Array.isArray(value) && value.length ? value.join(", ") : null
  const admin = (value: unknown) => value ? admins.find((item) => item.id === value)?.name ?? String(value) : null
  const rows: Array<[string, unknown]> = [
    ["Se dispara con", config.trigger ? TRIGGER_LABEL[String(config.trigger)] ?? config.trigger : null],
    ["Palabras clave", Array.isArray(config.keywords) ? list(config.keywords) ?? "Cualquier comentario" : null],
    ["Excluye", list(config.exclude_keywords)],
    ["Coincidencia", config.match_mode ? `${MATCH_LABEL[String(config.match_mode)] ?? config.match_mode}${config.typo_tolerance === true ? ", tolera errores de tipeo" : ""}` : null],
    ["También por mensaje", config.also_match_in_dms === true ? "Sí" : null],
    ["Publicación", config.platform_post_id],
    ["Mensaje directo", config.dm_message],
    ["Respuesta pública", config.comment_reply],
    ["Asigna a", admin(config.assignee_id)],
    ["Tipo de conversación", config.kind === "dm" ? "Solo mensajes" : config.kind === "comment" ? "Solo comentarios" : null],
    ["Avisa después de", config.after_minutes ? `${config.after_minutes} minutos sin respuesta` : null],
    ["Si no hay responsable, avisa a", admin(config.fallback_admin_id)],
  ]
  return rows.filter(([, value]) => value) as Array<[string, string]>
}

export function AutomationsTab({ scope, scopes }: TabProps) {
  const list = useSocialData<{ automations: Automation[] }>(`/api/admin/social/automations?${paramsQuery({ client_ids: scope.client_ids, account_ids: scope.account_ids, platforms: scope.platforms })}`)
  const inventory = useSocialData<Inventory>("/api/admin/social/clients")
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const current = list.data?.automations.find((item) => item.id === selected) ?? null
  // Activar y pausar termina en Zernio: se consulta seguido hasta 45 s.
  const changing = list.data?.automations.filter((item) => ["pending_activation", "pending_pause"].includes(item.status)).map((item) => `${item.id}:${item.status}`).join(",") ?? ""
  const [slowFor, setSlowFor] = useState("")
  useEffect(() => {
    if (!changing) return
    const timer = setTimeout(() => setSlowFor(changing), 45_000)
    return () => clearTimeout(timer)
  }, [changing])
  const slow = Boolean(changing) && slowFor === changing
  useVisiblePolling(list.reload, slow ? 30_000 : 2_500, Boolean(changing) && !list.loading)

  return (
    <div>
      {slow && <Notice tone="warn" className="mb-4">Zernio está tardando en confirmar el cambio. Sigue en cola y se reintenta solo.</Notice>}
      {creating && <AutomationEditor first scopes={scopes} admins={inventory.data?.admins ?? []} onDone={(id) => { setCreating(false); list.reload(); if (id) setSelected(id) }} />}
      <Panel first={!creating} title="Reglas" count={list.data?.automations.length}
        description="Guardar no activa nada: activar crea la regla en Zernio con la configuración exacta que revisaste. Zernio responde por mensaje; Quepia hace las asignaciones y los avisos internos. No hay respuestas autónomas con IA."
        actions={!creating && <Button variant={current ? "secondary" : "primary"} onClick={() => { setCreating(true); setSelected(null) }}><Plus className="h-4 w-4" aria-hidden /> Nueva regla</Button>}>
        {list.loading && !list.data ? <Loading /> : <ErrorState error={list.error} onRetry={list.reload} />}
        {list.data && list.data.automations.length === 0 && <Empty hint="Creá una para responder comentarios por mensaje, asignar conversaciones o avisar demoras.">No hay reglas con estos filtros.</Empty>}
        {Boolean(list.data?.automations.length) && <ul className={cn(SURFACE, "divide-y divide-sys-line overflow-hidden")}>
          {list.data?.automations.map((item) => (
            <li key={item.id}>
              <button type="button" aria-pressed={selected === item.id} onClick={() => { setSelected(item.id); setCreating(false) }} className={cn(ROW, "w-full text-left focus-visible:!outline-offset-[-2px]", selected === item.id && "bg-sys-line/60")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-sys-strong">{item.name}</span>
                  <span className="block text-[12px] text-sys-dim">{ENGINE_LABEL[item.engine]} · @{item.account_username} ({PLATFORM_LABEL[item.platform] ?? item.platform}){item.platform_post_id ? " · una publicación" : item.engine === "zernio_comment_to_dm" ? " · toda la cuenta" : ""}</span>
                </span>
                <span className="flex shrink-0 flex-col items-end">
                  <Status tone={STATUS_TONE[item.status] ?? "dim"}>{STATUS_LABEL[item.status] ?? item.status}</Status>
                  {item.conflicts.some((conflict) => conflict.severity === "blocking") && <Status tone="danger">Conflicto</Status>}
                </span>
              </button>
            </li>
          ))}
        </ul>}
      </Panel>
      {current && <AutomationDetail key={current.id + current.version + current.status} automation={current} scopes={scopes} admins={inventory.data?.admins ?? []} onChanged={list.reload} />}
    </div>
  )
}

function configFromForm(form: Record<string, string | boolean>) {
  const list = (value: unknown) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean)
  if (form.engine === "quepia_assignment") return { assignee_id: form.assignee_id, ...(form.kind ? { kind: form.kind } : {}) }
  if (form.engine === "quepia_sla_reminder") return { after_minutes: Number(form.after_minutes || 120), ...(form.fallback_admin_id ? { fallback_admin_id: form.fallback_admin_id } : {}) }
  return {
    trigger: form.trigger || "comment",
    keywords: list(form.keywords),
    exclude_keywords: list(form.exclude_keywords),
    match_mode: form.match_mode || "word",
    typo_tolerance: form.match_mode === "word" && form.typo_tolerance === true,
    dm_message: form.dm_message,
    ...(form.comment_reply && form.trigger !== "story_reply" ? { comment_reply: form.comment_reply } : {}),
    ...(form.platform_post_id ? { platform_post_id: form.platform_post_id } : {}),
    ...(form.also_match_in_dms === true ? { also_match_in_dms: true } : {}),
  }
}

function formFromAutomation(item?: Automation): Record<string, string | boolean> {
  const config = item?.config ?? {}
  const join = (value: unknown) => (Array.isArray(value) ? value.join(", ") : "")
  return {
    engine: item?.engine ?? "zernio_comment_to_dm", name: item?.name ?? "", account_id: item?.account_id ?? "", client_id: item?.client_id ?? "",
    trigger: String(config.trigger ?? "comment"), keywords: join(config.keywords), exclude_keywords: join(config.exclude_keywords),
    match_mode: String(config.match_mode ?? "word"), typo_tolerance: config.typo_tolerance === true, dm_message: String(config.dm_message ?? ""),
    comment_reply: String(config.comment_reply ?? ""), platform_post_id: String(config.platform_post_id ?? ""), also_match_in_dms: config.also_match_in_dms === true,
    assignee_id: String(config.assignee_id ?? ""), kind: String(config.kind ?? ""), after_minutes: String(config.after_minutes ?? "120"),
    fallback_admin_id: String(config.fallback_admin_id ?? ""), daily_cap: item?.daily_cap ? String(item.daily_cap) : "",
  }
}

function AutomationEditor({ first, scopes, admins, automation, onDone }: { first?: boolean; scopes: TabProps["scopes"]; admins: Inventory["admins"]; automation?: Automation; onDone: (id?: string) => void }) {
  const [form, setForm] = useState(() => formFromAutomation(automation))
  const [error, setError] = useState<SocialApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (key: string, value: string | boolean) => setForm((previous) => ({ ...previous, [key]: value }))
  const account = scopes.accounts.find((item) => item.id === form.account_id)
  const isZernio = form.engine === "zernio_comment_to_dm"

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const payload = { engine: form.engine, name: form.name, client_id: account?.client_id, account_id: form.account_id, daily_cap: form.daily_cap || null, config: configFromForm(form) }
      const result = automation
        ? await socialFetch<{ id: string }>(`/api/admin/social/automations/${automation.id}`, { method: "PATCH", json: payload })
        : await socialFetch<{ id: string }>("/api/admin/social/automations", { method: "POST", json: payload })
      onDone(result.id)
    } catch (failure) {
      setError(failure as SocialApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel first={first} title={automation ? `Editar «${automation.name}» (nueva versión)` : "Nueva regla"}>
      <div className="grid max-w-3xl gap-4 md:grid-cols-2">
        {!automation && <Select label="Qué hace" value={String(form.engine)} onChange={(value) => set("engine", value)} options={Object.entries(ENGINE_LABEL).map(([value, label]) => ({ value, label }))} />}
        <Field label="Nombre"><input className={INPUT} value={String(form.name)} onChange={(event) => set("name", event.target.value)} maxLength={120} /></Field>
        {!automation && <Select label="Cuenta" value={String(form.account_id)} onChange={(value) => set("account_id", value)}
          options={[{ value: "", label: "Elegir cuenta" }, ...scopes.accounts
            .filter((item) => !isZernio || ["instagram", "facebook"].includes(item.platform))
            .map((item) => ({ value: item.id, label: `@${item.username} · ${scopes.clients.find((client) => client.id === item.client_id)?.name ?? ""}` }))]} />}
        <Field label="Tope diario (opcional)"><input className={INPUT} type="number" min={1} max={5000} value={String(form.daily_cap)} onChange={(event) => set("daily_cap", event.target.value)} /></Field>
        {isZernio ? (
          <>
            <Select label="Se dispara con" value={String(form.trigger)} onChange={(value) => set("trigger", value)} options={[
              { value: "comment", label: TRIGGER_LABEL.comment }, ...(account?.platform === "facebook" ? [] : [{ value: "story_reply", label: `${TRIGGER_LABEL.story_reply} (Instagram)` }]),
            ]} />
            <Field label="Publicación (ID de la plataforma)" hint="Vacío: toda la cuenta."><input className={INPUT} value={String(form.platform_post_id)} onChange={(event) => set("platform_post_id", event.target.value)} /></Field>
            <Field label="Palabras clave" hint="Separadas por coma. Vacío: cualquier comentario."><input className={INPUT} value={String(form.keywords)} onChange={(event) => set("keywords", event.target.value)} /></Field>
            <Field label="Excluir si contiene"><input className={INPUT} value={String(form.exclude_keywords)} onChange={(event) => set("exclude_keywords", event.target.value)} /></Field>
            <Select label="Coincidencia" value={String(form.match_mode)} onChange={(value) => set("match_mode", value)} options={Object.entries(MATCH_LABEL).map(([value, label]) => ({ value, label }))} />
            <div className="flex flex-col justify-end">
              <Checkbox disabled={form.match_mode !== "word"} checked={form.typo_tolerance === true} onChange={(event) => set("typo_tolerance", event.target.checked)}>Tolerar errores de tipeo</Checkbox>
              <Checkbox checked={form.also_match_in_dms === true} onChange={(event) => set("also_match_in_dms", event.target.checked)}>También si escriben la palabra por mensaje</Checkbox>
            </div>
            <Field className="md:col-span-2" label="Mensaje directo" hint="Obligatorio, hasta 1000 caracteres.">
              <textarea className={INPUT} rows={3} maxLength={1000} value={String(form.dm_message)} onChange={(event) => set("dm_message", event.target.value)} /></Field>
            {form.trigger !== "story_reply" && <Field className="md:col-span-2" label="Respuesta pública (opcional)" hint="Zernio la publica solo si el mensaje directo se envía.">
              <input className={INPUT} value={String(form.comment_reply)} onChange={(event) => set("comment_reply", event.target.value)} /></Field>}
          </>
        ) : form.engine === "quepia_assignment" ? (
          <>
            <Select label="Asignar a" value={String(form.assignee_id)} onChange={(value) => set("assignee_id", value)} options={[{ value: "", label: "Elegir admin" }, ...admins.map((admin) => ({ value: admin.id, label: admin.name }))]} />
            <Select label="Tipo de conversación" value={String(form.kind)} onChange={(value) => set("kind", value)} options={[{ value: "", label: "Mensajes y comentarios" }, { value: "dm", label: "Solo mensajes" }, { value: "comment", label: "Solo comentarios" }]} />
          </>
        ) : (
          <>
            <Field label="Avisar después de (minutos sin respuesta)"><input className={INPUT} type="number" min={5} max={10080} value={String(form.after_minutes)} onChange={(event) => set("after_minutes", event.target.value)} /></Field>
            <Select label="Si no hay responsable, avisar a" value={String(form.fallback_admin_id)} onChange={(value) => set("fallback_admin_id", value)} options={[{ value: "", label: "Nadie" }, ...admins.map((admin) => ({ value: admin.id, label: admin.name }))]} />
          </>
        )}
      </div>
      <ErrorState error={error} className="mt-4 max-w-3xl" />
      <div className="mt-4 flex gap-2">
        <Button variant="primary" disabled={busy || !form.name || (!automation && !form.account_id)} onClick={save}>Guardar borrador</Button>
        <Button variant="ghost" onClick={() => onDone()}>Cancelar</Button>
      </div>
    </Panel>
  )
}

function AutomationDetail({ automation, scopes, admins, onChanged }: { automation: Automation; scopes: TabProps["scopes"]; admins: Inventory["admins"]; onChanged: () => void }) {
  const [editing, setEditing] = useState(false)
  const [samples, setSamples] = useState("")
  const [simulation, setSimulation] = useState<Simulation | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<SocialApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const managed = automation.status !== "external_unmanaged"
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try { await fn() } catch (failure) { setError(failure as SocialApiError) } finally { setBusy(false) }
  }
  const simulate = () => run(async () => {
    setSimulation(await socialFetch<Simulation>(`/api/admin/social/automations/${automation.id}/simulate`, { method: "POST", json: { sample_comments: samples.split("\n").map((line) => line.trim()).filter(Boolean) } }))
  })
  const changeState = (target: "active" | "paused") => run(async () => {
    await socialFetch(`/api/admin/social/automations/${automation.id}/state`, { method: "POST", json: { target, confirm_hash: target === "active" ? simulation?.config_hash ?? automation.config_hash : null } })
    setConfirming(false)
    onChanged()
  })

  if (editing) return <AutomationEditor scopes={scopes} admins={admins} automation={automation} onDone={() => { setEditing(false); onChanged() }} />
  const code = "max-h-64 overflow-auto rounded-md bg-sys-column p-3 text-[11px] text-sys-soft"
  return (
    <Panel title={automation.name} description={`${ENGINE_LABEL[automation.engine]} · @${automation.account_username} · versión ${automation.version}`} actions={
      <>
        <Status tone={STATUS_TONE[automation.status] ?? "dim"} className="mr-1">{STATUS_LABEL[automation.status] ?? automation.status}</Status>
        {managed && !["pending_activation", "pending_pause"].includes(automation.status) && <Button onClick={() => setEditing(true)}>Editar</Button>}
        {managed && (automation.status === "active"
          ? <Button variant="danger" disabled={busy} onClick={() => changeState("paused")}>Pausar</Button>
          : ["draft", "paused", "error"].includes(automation.status) && !confirming && <Button variant="primary" disabled={busy} onClick={() => { setConfirming(true); if (!simulation) simulate() }}>Activar…</Button>)}
      </>
    }>
      {confirming && (
        <div className="mb-5 rounded-lg border border-sys-line p-4 text-[13px]" role="group" aria-label="Confirmar activación">
          <p className="max-w-[75ch] text-sys-warn">Confirmá la activación sobre esta configuración exacta. {automation.engine === "zernio_comment_to_dm"
            ? `Se creará o actualizará la regla en Zernio para @${automation.account_username} y empezará a enviar mensajes reales a quienes comenten.`
            : "Solo tiene efectos internos en Quepia (asignaciones o avisos)."}</p>
          {simulation?.provider_preview && <pre className={cn(code, "mt-3 max-h-48")}>{JSON.stringify(simulation.provider_preview, null, 2)}</pre>}
          <p className="mt-2 max-w-[75ch] text-[12px] text-sys-dim">Pausar después detiene nuevas ejecuciones; los envíos demorados que Zernio ya inició pueden completarse.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => changeState("active")}>Confirmar activación</Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>Cancelar</Button>
          </div>
        </div>
      )}
      <ErrorState error={error} className="mb-4" />
      {!managed && <p className="mb-3 text-[13px] text-sys-warn">Esta regla se creó fuera de Quepia. Se muestra para detectar conflictos; se administra desde Zernio.</p>}
      {automation.last_error && <p className="mb-3 text-[13px] text-sys-danger">Último error: {friendlyZernioError(automation.last_error)}</p>}
      {automation.conflicts.length > 0 && (
        <ul className="mb-4 space-y-1 text-[13px]">
          {automation.conflicts.map((conflict) => (
            <li key={conflict.automation_id} className={conflict.severity === "blocking" ? "text-sys-danger" : "text-sys-warn"}>
              {conflict.severity === "blocking" ? "Bloquea la activación" : "Advertencia"}: «{conflict.name}», {conflict.reason}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <div className="min-w-0">
          <dl className="divide-y divide-sys-line border-y border-sys-line text-[13px]">
            {readableConfig(automation.config, admins).map(([label, value]) => (
              <div key={label} className="grid gap-x-3 py-2 sm:grid-cols-[130px_minmax(0,1fr)]"><dt className="text-sys-dim">{label}</dt><dd className="whitespace-pre-wrap break-words text-sys-strong">{value}</dd></div>
            ))}
          </dl>
          <details className="mt-2 text-[12px] text-sys-dim">
            <summary className="w-fit cursor-pointer py-1 hover:text-sys-strong">Ver configuración exacta</summary>
            <pre className={cn(code, "mt-1")}>{JSON.stringify(automation.config, null, 2)}</pre>
          </details>
          {automation.last_provider_stats && (
            <p className="mt-2 text-[12px] text-sys-dim">Zernio: {Object.entries(automation.last_provider_stats).map(([key, value]) => `${key} ${value}`).join(" · ")}. “Enviado” significa aceptado por la plataforma, no leído.</p>
          )}
          {automation.runs_24h && <p className="mt-1 text-[12px] text-sys-dim">Últimas 24 h: {Object.entries(automation.runs_24h).map(([key, value]) => `${key} ${value}`).join(" · ")}</p>}
        </div>
        {automation.engine === "zernio_comment_to_dm" && (
          <div className="min-w-0">
            <Field label="Probar sin enviar nada" hint="Usa los comentarios recientes y los que escribas, uno por línea.">
              <textarea value={samples} onChange={(event) => setSamples(event.target.value)} rows={3} className={INPUT} placeholder={"¿Precio?\nquiero info"} />
            </Field>
            <Button className="mt-2" disabled={busy} onClick={simulate}>Simular</Button>
            {simulation && (
              <div className="mt-3 text-[13px]" aria-live="polite">
                <p className="text-sys-strong">{simulation.simulation.matched} de {simulation.simulation.total} comentarios dispararían la regla. <span className="text-sys-dim">{simulation.external_effects}</span></p>
                <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto text-[12px]">{simulation.simulation.results.slice(0, 30).map((result) => (
                  <li key={result.id} className={result.matched ? "text-sys-strong" : "text-sys-dim"}>{result.matched ? "✓" : "–"} {result.id.startsWith("manual") ? "(ejemplo) " : ""}{result.reason}</li>
                ))}</ul>
                <p className="mt-2 text-[12px] text-sys-dim">{simulation.simulation.note}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  )
}
