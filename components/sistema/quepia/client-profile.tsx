"use client"

import { useEffect, useState, type ReactNode } from "react"
import { ChevronRight, Plus, Trash2, X } from "lucide-react"
import { Button, Field, IconButton, INPUT, Loading, Status, type Tone } from "@/components/sistema/ui"
import { useConfirm } from "@/components/ui/confirm-provider"
import { useToast } from "@/components/ui/toast-provider"
import { getProjectDecisions, type ProjectDecision } from "@/lib/sistema/actions/client-profile"
import { useClientAccess } from "@/lib/sistema/hooks/useCalendar"
import { useClientBrief } from "@/lib/sistema/hooks/useClientBrief"
import { useDialog } from "@/lib/sistema/hooks/useDialog"
import { cn } from "@/lib/sistema/utils"
import { toDateTimeInput } from "@/lib/sistema/zoned-datetime"
import { APPROVAL_STATUS_LABELS, type ClientAccess, type ClientAccessUpdate } from "@/types/sistema"
import { ClientAccessLink } from "./client-access-link"

interface ClientProfileProps {
  projectId: string
  isOpen: boolean
  onClose: () => void
}

const DECISION_TONES: Record<ProjectDecision["status"], Tone> = { approved_final: "ok", changes_requested: "warn" }

// El ingreso busca el correo en minúsculas: guardarlo así evita accesos que no entran.
const normalizeEmail = (value: string) => value.replace(/\u200B/g, "").trim().toLowerCase()
const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

export function ClientProfile({ projectId, isOpen, onClose }: ClientProfileProps) {
  const dialogRef = useDialog<HTMLElement>(isOpen, onClose)

  useEffect(() => {
    if (!isOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = previousOverflow }
  }, [isOpen])

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <div aria-hidden onClick={onClose} className="absolute inset-0 bg-black/60" />
      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Ficha del cliente"
        className="relative flex h-[100svh] w-full flex-col border-sys-line bg-sys-panel sm:w-[480px] sm:border-l"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-sys-line py-3 pl-5 pr-3">
          <h2 className="text-[15px] font-semibold text-sys-strong">Cliente</h2>
          <IconButton label="Cerrar" onClick={onClose}><X className="h-4 w-4" /></IconButton>
        </div>
        <div className="min-h-0 flex-1 divide-y divide-sys-line overflow-y-auto overscroll-contain">
          <Section title="Accesos al portal" initiallyOpen><Accesses key={projectId} projectId={projectId} /></Section>
          <Section title="Marca" initiallyOpen><BrandSummary projectId={projectId} /></Section>
          <Section title="Decisiones sobre entregas"><Decisions key={projectId} projectId={projectId} /></Section>
        </div>
      </aside>
    </div>
  )
}

/** El contenido se monta al abrir: lo que no se mira no se pide. */
function Section({ title, initiallyOpen = false, children }: { title: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <section>
      <h3>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-1.5 px-5 text-left text-[13px] font-semibold text-sys-strong hover:bg-sys-line/40 focus-visible:!outline-offset-[-2px]">
          <ChevronRight className={cn("-ml-1 h-4 w-4 text-sys-dim transition-transform", open && "rotate-90")} aria-hidden />
          {title}
        </button>
      </h3>
      {open && <div className="px-5 pb-6 pt-1">{children}</div>}
    </section>
  )
}

const Note = ({ children, error }: { children: ReactNode; error?: boolean }) => (
  <p role={error ? "alert" : undefined} className={cn("text-[13px]", error ? "text-sys-danger" : "text-sys-dim")}>{children}</p>
)

/** Texto largo del brief: se ve el comienzo y se abre entero en el lugar. */
function LongText({ children }: { children: string }) {
  const [open, setOpen] = useState(false)
  const long = children.length > 260 || children.split("\n").length > 5
  return (
    <>
      <p className={cn("whitespace-pre-line text-[13px] leading-6 text-sys-soft", long && !open && "line-clamp-4")}>{children}</p>
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-0.5 text-[13px] text-sys-accent hover:underline [@media(pointer:coarse)]:min-h-10">
          {open ? "Ver menos" : "Leer todo"}
        </button>
      )}
    </>
  )
}

function BrandSummary({ projectId }: { projectId: string }) {
  const { brief, loading, error } = useClientBrief(projectId)
  if (loading) return <Loading className="py-4" />
  if (error) return <Note error>No se pudieron cargar los datos: {error}</Note>

  const rows = brief ? ([
    ["Público", brief.target_audience],
    ["Tono", brief.tone_of_voice],
    ["Descripción", brief.brand_description],
    ["Tipografías", brief.typography],
    ["Logo", brief.logo_file_name],
  ] as const).filter(([, value]) => value?.trim()) : []
  const name = brief?.brand_name?.trim()
  const industry = brief?.industry?.trim()

  if (!name && !industry && rows.length === 0) return <Note>Todavía no hay datos cargados. Se completan en «Brief», arriba del tablero.</Note>
  return (
    <div className="space-y-4">
      {(name || industry) && (
        <div>
          {name && <p className="text-[15px] font-semibold text-sys-strong">{name}</p>}
          {industry && <p className="text-[13px] text-sys-dim">{industry}</p>}
        </div>
      )}
      <dl className="space-y-4">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="mb-0.5 text-[12px] text-sys-dim">{label}</dt>
            <dd><LongText>{value!.trim()}</LongText></dd>
          </div>
        ))}
      </dl>
      <p className="text-[12px] text-sys-dim">Se editan en «Brief», arriba del tablero.</p>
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

  if (!state) return <Loading className="py-4" />
  if (state.error) return <Note error>No se pudo cargar el historial: {state.error}</Note>
  if (state.data.length === 0) return <Note>Todavía no hay aprobaciones ni pedidos de cambios.</Note>
  return (
    <ul className="divide-y divide-sys-line/60">
      {state.data.map((entry) => (
        <li key={entry.id} className="py-2.5 first:pt-0">
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-[13px] text-sys-strong" title={entry.assetName}>{entry.assetName}{entry.version ? ` · v${entry.version}` : ""}</p>
            <Status tone={DECISION_TONES[entry.status]}>{APPROVAL_STATUS_LABELS[entry.status]}</Status>
          </div>
          <p className="text-[12px] text-sys-dim">
            {entry.author}{" · "}
            {new Date(entry.createdAt).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Cordoba" })}
          </p>
          {entry.note && <p className="mt-1 whitespace-pre-line text-[13px] leading-5 text-sys-soft">{entry.note}</p>}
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

  if (access.loading) return <Loading className="py-4" />
  if (access.error) return <Note error>No se pudieron cargar los accesos: {access.error}</Note>

  return (
    <div>
      {access.clients.length === 0 && !adding && <Note>Todavía no hay accesos, o solo los ve quien administra el proyecto.</Note>}
      {access.clients.length > 0 && <div className="-mt-1 divide-y divide-sys-line/60">{access.clients.map((client) => (
        <AccessItem key={client.id} client={client} permanentLink={access.getShareableLink(client.access_token)} onSave={(updates) => save(client, updates)} onRemove={() => void remove(client)} />
      ))}</div>}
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
        <Button variant="ghost" onClick={() => setAdding(true)} className="-ml-2 mt-2 px-2">
          <Plus className="h-3.5 w-3.5" aria-hidden /> Nuevo acceso
        </Button>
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
      className="mt-3 space-y-3 border-t border-sys-line pt-4"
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
      <p className="text-[12px] text-sys-dim">{problem || (notify ? `Los avisos van a ${recipient}.` : "No va a recibir avisos por correo.")}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" variant="primary" disabled={Boolean(problem)} loading={saving}>{saving ? "Creando" : "Crear acceso"}</Button>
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
  const [editing, setEditing] = useState(false)
  const expired = Boolean(client.expires_at && new Date(client.expires_at) <= new Date())
  const recipient = client.delivery_email || client.email || ""

  return (
    <div className="space-y-3 py-4 first:pt-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-sys-strong">{client.nombre}</p>
          <p className="truncate text-[12px] text-sys-dim" title={recipient || undefined}>{recipient || "Sin correo cargado"}</p>
          <p className="text-[12px] text-sys-dim">
            {expired ? <span className="text-sys-danger">Vencido. Cambiá la fecha en «Ajustes».</span> : client.last_accessed
              ? `Último ingreso: ${new Date(client.last_accessed).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Cordoba" })}`
              : "Todavía no ingresó"}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <Button variant="ghost" aria-expanded={editing} aria-label={`Ajustes del acceso de ${client.nombre}`} onClick={() => setEditing(!editing)} className={cn("px-2", editing && "bg-sys-line/60 text-sys-strong")}>Ajustes</Button>
          <IconButton label={`Eliminar el acceso de ${client.nombre}`} onClick={onRemove} className="hover:text-sys-danger"><Trash2 className="h-4 w-4" /></IconButton>
        </div>
      </div>

      <ClientAccessLink client={client} disabled={expired} />
      {!client.email && !expired && (
        <Button
          variant="ghost"
          className="w-full"
          onClick={() => navigator.clipboard.writeText(permanentLink).then(
            () => toast({ title: "Enlace permanente copiado", description: "Funciona hasta que elimines el acceso o venza.", variant: "success" }),
            () => toast({ title: "No se pudo copiar", variant: "error" })
          )}
        >
          Copiar enlace permanente
        </Button>
      )}

      {/* Se oculta sin desmontar: un correo a medio escribir no se pierde. */}
      <div hidden={!editing} className="space-y-3 pt-1">
        <EmailField
          label="Correo de ingreso"
          value={client.email || ""}
          onSave={(email) => onSave({ email, ...(!client.delivery_email || client.delivery_email === client.email ? { delivery_email: email || null } : {}) })}
        />
        <EmailField label="Correo para los avisos de entrega" value={client.delivery_email || ""} placeholder={client.email || ""} onSave={(email) => onSave({ delivery_email: email || null })} />

        <div className="grid gap-2">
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
      </div>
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
    <Field label={label} error={invalid && "Ese correo no es válido: no se guardó."}>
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
        className={cn(INPUT, invalid && "border-sys-danger/60")}
      />
    </Field>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[13px] text-sys-soft [@media(pointer:coarse)]:min-h-10">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-sys-accent" />
      {label}
    </label>
  )
}
