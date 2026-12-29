"use client"

import { useEffect, useState, type ReactNode } from "react"
import { ChevronDown, ChevronRight, Loader2, Plus, Trash2, User, X } from "lucide-react"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { getProjectDecisions, type ProjectDecision } from "@/lib/sistema/actions/client-profile"
import { useClientAccess } from "@/lib/sistema/hooks/useCalendar"
import { useClientBrief } from "@/lib/sistema/hooks/useClientBrief"
import { useEscapeLayer } from "@/lib/sistema/hooks/useEscapeLayer"
import { cn } from "@/lib/sistema/utils"
import { toDateTimeInput } from "@/lib/sistema/zoned-datetime"
import { APPROVAL_STATUS_COLORS, APPROVAL_STATUS_LABELS, type ClientAccess, type ClientAccessUpdate } from "@/types/sistema"
import { ClientAccessLink } from "./client-access-link"

interface ClientProfileProps {
  projectId: string
  isOpen: boolean
  onClose: () => void
}

const INPUT = "w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-white outline-none placeholder:text-white/25 focus:border-quepia-cyan disabled:opacity-45 [color-scheme:dark]"

// El ingreso busca el correo en minúsculas: guardarlo así evita accesos que no entran.
const normalizeEmail = (value: string) => value.replace(/\u200B/g, "").trim().toLowerCase()
const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

export function ClientProfile({ projectId, isOpen, onClose }: ClientProfileProps) {
  useEscapeLayer(isOpen, onClose)

  useEffect(() => {
    if (!isOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = previousOverflow }
  }, [isOpen])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button type="button" onClick={onClose} aria-label="Cerrar perfil del cliente" className="absolute inset-0 bg-black/60" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Perfil del cliente"
        className="relative flex h-[100svh] w-full flex-col border-white/10 bg-[#0d0d0d] sm:w-[430px] sm:border-l"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-white/50" />
            <h2 className="text-sm font-medium text-white">Perfil del cliente</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 divide-y divide-white/[0.06] overflow-y-auto overscroll-contain">
          <Section title="Accesos al portal" initiallyOpen><Accesses key={projectId} projectId={projectId} /></Section>
          <Section title="Datos de la marca" initiallyOpen><BrandSummary projectId={projectId} /></Section>
          <Section title="Decisiones sobre entregas"><Decisions key={projectId} projectId={projectId} /></Section>
        </div>
      </aside>
    </div>
  )
}

/** El contenido se monta al abrir: lo que no se mira no se pide. */
function Section({ title, initiallyOpen = false, children }: { title: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen)
  const Icon = open ? ChevronDown : ChevronRight
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-white/70 hover:bg-white/[0.03]">
        {title}
        <Icon className="h-4 w-4 text-white/40" />
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  )
}

const Loading = () => <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-white/40" /></div>
const Note = ({ children }: { children: ReactNode }) => <p className="text-xs text-white/45">{children}</p>

function BrandSummary({ projectId }: { projectId: string }) {
  const { brief, loading, error } = useClientBrief(projectId)
  if (loading) return <Loading />
  if (error) return <Note>No se pudieron cargar los datos: {error}</Note>

  const rows = brief ? ([
    ["Marca", brief.brand_name],
    ["Rubro", brief.industry],
    ["Descripción", brief.brand_description],
    ["Público", brief.target_audience],
    ["Tono", brief.tone_of_voice],
    ["Tipografías", brief.typography],
    ["Logo", brief.logo_file_name],
  ] as const).filter(([, value]) => value?.trim()) : []

  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <dl className="grid grid-cols-[84px_1fr] gap-x-3 gap-y-2 text-xs">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-white/40">{label}</dt>
              <dd className="line-clamp-4 whitespace-pre-line text-white/80">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <Note>{rows.length > 0 ? "Se editan en «Brief», arriba del tablero." : "Todavía no hay datos cargados. Se completan en «Brief», arriba del tablero."}</Note>
    </div>
  )
}

function Decisions({ projectId }: { projectId: string }) {
  const [state, setState] = useState<{ data: ProjectDecision[]; error?: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    getProjectDecisions(projectId)
      .catch(() => ({ data: [], error: "No pudimos conectarnos." }))
      .then((result) => { if (!cancelled) setState(result) })
    return () => { cancelled = true }
  }, [projectId])

  if (!state) return <Loading />
  if (state.error) return <Note>No se pudo cargar el historial: {state.error}</Note>
  if (state.data.length === 0) return <Note>Todavía no hay aprobaciones ni pedidos de cambios.</Note>
  return (
    <ul className="space-y-3">
      {state.data.map((entry) => (
        <li key={entry.id} className="text-xs">
          <p className="truncate text-white/85">{entry.assetName}{entry.version ? ` · v${entry.version}` : ""}</p>
          <p className="text-[11px] text-white/45">
            <span style={{ color: APPROVAL_STATUS_COLORS[entry.status] }}>{APPROVAL_STATUS_LABELS[entry.status]}</span>
            {" · "}{entry.author}{" · "}
            {new Date(entry.createdAt).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Cordoba" })}
          </p>
          {entry.note && <p className="mt-0.5 text-[11px] text-white/60">{entry.note}</p>}
        </li>
      ))}
    </ul>
  )
}

function Accesses({ projectId }: { projectId: string }) {
  const access = useClientAccess(projectId)
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [adding, setAdding] = useState(false)

  const save = async (client: ClientAccess, updates: ClientAccessUpdate) => {
    const result = await access.updateClientAccess(client.id, updates)
    if (!result.success) toast({ title: "No se guardó el cambio", description: result.error, variant: "error" })
    return result.success
  }

  const remove = async (client: ClientAccess) => {
    const accepted = await confirm({
      title: `¿Eliminar el acceso de ${client.nombre}?`,
      description: "Sus enlaces dejan de funcionar en el momento.",
      confirmText: "Eliminar",
      tone: "danger",
    })
    if (!accepted) return
    const result = await access.deleteClientAccess(client.id)
    if (!result.success) toast({ title: "No se pudo eliminar", description: result.error, variant: "error" })
  }

  if (access.loading) return <Loading />
  if (access.error) return <Note>No se pudieron cargar los accesos: {access.error}</Note>

  return (
    <div className="space-y-4">
      {access.clients.length === 0 && !adding && <Note>Todavía no hay accesos, o solo los ve quien administra el proyecto.</Note>}
      {access.clients.map((client) => (
        <AccessItem key={client.id} client={client} permanentLink={access.getShareableLink(client.access_token)} onSave={(updates) => save(client, updates)} onRemove={() => void remove(client)} />
      ))}
      {adding ? (
        <NewAccess
          onCancel={() => setAdding(false)}
          onCreate={async (values) => {
            const result = await access.createClientAccess({ project_id: projectId, can_view_calendar: true, can_view_tasks: true, can_comment: true, ...values })
            if (result.success) setAdding(false)
            else toast({ title: "No se pudo crear el acceso", description: result.error, variant: "error" })
          }}
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1.5 text-xs text-quepia-cyan hover:underline">
          <Plus className="h-3.5 w-3.5" /> Nuevo acceso
        </button>
      )}
    </div>
  )
}

function NewAccess({ onCreate, onCancel }: {
  onCreate: (values: { nombre: string; email: string; notify_asset_delivery: boolean; delivery_email: string | null }) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [deliveryEmail, setDeliveryEmail] = useState("")
  const [notify, setNotify] = useState(true)
  const [saving, setSaving] = useState(false)

  const loginEmail = normalizeEmail(email)
  const recipient = normalizeEmail(deliveryEmail) || loginEmail
  const problem = !name.trim() ? "Poné el nombre del contacto."
    : loginEmail && !isValidEmail(loginEmail) ? "El correo de ingreso no es válido."
    : notify && !isValidEmail(recipient) ? "Para avisarle de las entregas hace falta un correo válido."
    : null

  return (
    <form
      className="space-y-2.5 rounded-lg border border-white/10 p-3"
      onSubmit={async (event) => {
        event.preventDefault()
        if (problem || saving) return
        setSaving(true)
        await onCreate({ nombre: name.trim(), email: loginEmail, notify_asset_delivery: notify, delivery_email: notify ? recipient : null })
        setSaving(false)
      }}
    >
      <Field label="Nombre"><input autoFocus value={name} onChange={(event) => setName(event.target.value)} className={INPUT} /></Field>
      <Field label="Correo de ingreso"><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className={INPUT} /></Field>
      <Check label="Avisarle por correo cuando se notifican entregas" checked={notify} onChange={setNotify} />
      {notify && (
        <Field label="Correo para los avisos (si es otro)">
          <input type="email" value={deliveryEmail} onChange={(event) => setDeliveryEmail(event.target.value)} className={INPUT} />
        </Field>
      )}
      <p className="text-[11px] text-white/45">{problem || (notify ? `Los avisos van a ${recipient}.` : "No va a recibir avisos por correo.")}</p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-2 py-1.5 text-xs text-white/50 hover:text-white">Cancelar</button>
        <button type="submit" disabled={Boolean(problem) || saving} className="rounded-md bg-quepia-cyan px-3 py-1.5 text-xs font-medium text-black disabled:opacity-40">
          {saving ? "Creando…" : "Crear acceso"}
        </button>
      </div>
    </form>
  )
}

function AccessItem({ client, permanentLink, onSave, onRemove }: {
  client: ClientAccess
  permanentLink: string
  onSave: (updates: ClientAccessUpdate) => Promise<boolean>
  onRemove: () => void
}) {
  const { toast } = useToast()
  const expired = Boolean(client.expires_at && new Date(client.expires_at) <= new Date())
  const recipient = client.delivery_email || client.email || ""

  return (
    <div className="space-y-2.5 rounded-lg border border-white/10 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-white/90">{client.nombre}</p>
          <p className="text-[11px] text-white/40">
            {expired ? <span className="text-red-400">Vencido</span> : client.last_accessed
              ? `Último ingreso: ${new Date(client.last_accessed).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Cordoba" })}`
              : "Todavía no ingresó"}
          </p>
        </div>
        <button type="button" onClick={onRemove} aria-label={`Eliminar el acceso de ${client.nombre}`} className="p-1 text-white/30 hover:text-red-400">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <EmailField
        label="Correo de ingreso"
        value={client.email || ""}
        onSave={(email) => onSave({ email, ...(!client.delivery_email || client.delivery_email === client.email ? { delivery_email: email || null } : {}) })}
      />
      <EmailField label="Correo para los avisos de entrega" value={client.delivery_email || ""} placeholder={client.email || ""} onSave={(email) => onSave({ delivery_email: email || null })} />

      <div className="grid gap-1.5">
        <Check
          label="Avisarle por correo cuando se notifican entregas"
          checked={client.notify_asset_delivery}
          onChange={(value) => {
            if (value && !isValidEmail(recipient)) {
              toast({ title: "Falta un correo válido", description: "Cargá el correo para los avisos y volvé a activarlo.", variant: "warning" })
              return
            }
            void onSave({ notify_asset_delivery: value })
          }}
        />
        <Check label="Puede ver tareas y entregas" checked={client.can_view_tasks} onChange={(value) => void onSave({ can_view_tasks: value })} />
        <Check label="Puede ver el calendario" checked={client.can_view_calendar} onChange={(value) => void onSave({ can_view_calendar: value })} />
        <Check label="Puede comentar" checked={client.can_comment} onChange={(value) => void onSave({ can_comment: value })} />
      </div>

      <Field label="Vence (vacío: sin vencimiento)">
        <input
          key={client.expires_at || "never"}
          type="date"
          defaultValue={toDateTimeInput(client.expires_at).slice(0, 10)}
          onBlur={async (event) => {
            const input = event.currentTarget
            const before = toDateTimeInput(client.expires_at).slice(0, 10)
            if (input.value === before) return
            // Vale todo el día elegido, en hora de Córdoba.
            const saved = await onSave({ expires_at: input.value ? new Date(`${input.value}T23:59:59-03:00`).toISOString() : null })
            if (!saved) input.value = before
          }}
          className={INPUT}
        />
      </Field>

      <ClientAccessLink client={client} disabled={expired} />
      {!client.email && !expired && (
        <button
          type="button"
          className="text-[11px] text-white/45 hover:text-white"
          onClick={() => navigator.clipboard.writeText(permanentLink).then(
            () => toast({ title: "Enlace permanente copiado", description: "Funciona hasta que elimines el acceso o venza.", variant: "success" }),
            () => toast({ title: "No se pudo copiar", variant: "error" })
          )}
        >
          Copiar enlace permanente
        </button>
      )}
    </div>
  )
}

function EmailField({ label, value, placeholder, onSave }: { label: string; value: string; placeholder?: string; onSave: (email: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const commit = async () => {
    if (draft === null) return
    const email = normalizeEmail(draft)
    if (email === value) return setDraft(null)
    if (email && !isValidEmail(email)) return setInvalid(true)
    if (await onSave(email)) setDraft(null)
  }
  return (
    <Field label={label}>
      <input
        type="email"
        value={draft ?? value}
        placeholder={placeholder}
        aria-invalid={invalid}
        onChange={(event) => { setDraft(event.target.value); setInvalid(false) }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur()
          if (event.key === "Escape" && draft !== null) {
            event.preventDefault()
            setDraft(null)
            setInvalid(false)
          }
        }}
        className={cn(INPUT, invalid && "border-red-400/60")}
      />
      {invalid && <span className="mt-1 block text-[11px] text-red-300">Ese correo no es válido: no se guardó.</span>}
    </Field>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1 block text-[11px] text-white/40">{label}</span>{children}</label>
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-white/65">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="accent-quepia-cyan" />
      {label}
    </label>
  )
}
