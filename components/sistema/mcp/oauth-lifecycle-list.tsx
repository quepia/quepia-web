import {
  mcpOAuthClientState,
  type McpOAuthClientLifecycle,
  type McpOAuthClientState,
  type McpOAuthLifecycleSnapshot,
} from "@/lib/mcp/oauth"

const DATE_FORMATTER = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Argentina/Cordoba",
})

const STATE_LABELS: Record<McpOAuthClientState, string> = {
  active: "Con acceso",
  incomplete: "Sin terminar",
  revocation_incomplete: "Falta completar la revocación",
  no_access: "Sin acceso",
}

// Primero lo que pide una acción; después, lo usado más recientemente.
const STATE_ORDER: McpOAuthClientState[] = [
  "incomplete",
  "revocation_incomplete",
  "active",
  "no_access",
]

export function OAuthLifecycleList({
  lifecycle,
}: {
  lifecycle: McpOAuthLifecycleSnapshot
}) {
  const rows = lifecycle.clients
    .map((client) => ({
      client,
      state: mcpOAuthClientState(client, lifecycle.oauthGrantStateAvailable),
    }))
    // Las conexiones de otras personas no se pueden cortar desde esta cuenta.
    .filter(({ state }) => state !== "no_access")
    .sort(
      (a, b) =>
        STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
        time(b.client.lastUsedAt) - time(a.client.lastUsedAt) ||
        time(b.client.registeredAt) - time(a.client.registeredAt),
    )

  return (
    <section className="mt-6">
      <h2 className="text-[13px] font-semibold text-sys-strong">
        Tus conexiones{" "}
        <span className="font-normal text-sys-dim">{rows.length}</span>
      </h2>
      <p className="mt-1 max-w-[75ch] text-[12px] leading-5 text-sys-dim">
        Cada aplicación se registra de nuevo al conectarla, por eso un mismo
        nombre puede repetirse. Las que dicen «Sin uso registrado» suelen ser
        intentos viejos.
      </p>

      {!lifecycle.oauthGrantStateAvailable ? (
        <p className="mt-3 rounded-lg border border-sys-line px-3 py-2 text-[13px] text-sys-warn">
          Supabase no respondió el estado de sus aprobaciones. La lista sale de
          la base de Quepia y podés revocar igual.
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p className="mt-3 rounded-lg bg-sys-column px-3 py-10 text-center text-[13px] text-sys-dim">
          No tenés aplicaciones conectadas.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-sys-line rounded-lg bg-sys-column">
          {rows.map(({ client, state }) => (
            <OAuthClientRow key={client.id} client={client} state={state} />
          ))}
        </ul>
      )}
    </section>
  )
}

function OAuthClientRow({
  client,
  state,
}: {
  client: McpOAuthClientLifecycle
  state: McpOAuthClientState
}) {
  const needsAction = state !== "active"

  return (
    <li className="flex flex-col gap-3 px-3 py-3 sm:px-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
          <span className="break-words font-medium text-sys-strong">
            {client.name ?? "Aplicación sin nombre"}
          </span>
          <span
            className={`text-[12px] ${needsAction ? "font-medium text-sys-warn" : "text-sys-dim"}`}
          >
            {STATE_LABELS[state]}
          </span>
        </p>
        <p className="mt-0.5 text-[12px] text-sys-dim">
          {client.lastUsedAt
            ? `Último uso: ${formatDate(client.lastUsedAt)}`
            : "Sin uso registrado"}
          {client.registeredAt
            ? ` · Creada: ${formatDate(client.registeredAt)}`
            : ""}
          {client.grant?.expiresAt
            ? ` · Vence: ${formatDate(client.grant.expiresAt)}`
            : ""}
        </p>
        <p className="mt-0.5 break-all font-mono text-[11px] text-sys-dim">
          {client.id}
        </p>
        {state === "incomplete" ? (
          <p className="mt-1 text-[12px] leading-5 text-sys-warn">
            Quedó aprobada, pero sin acceso. Descartala y conectala de nuevo
            desde la aplicación.
          </p>
        ) : null}
      </div>

      <form
        action="/api/mcp/oauth/revoke"
        method="post"
        className="shrink-0"
      >
        <input type="hidden" name="client_id" value={client.id} />
        <button
          type="submit"
          aria-label={`${state === "incomplete" ? "Descartar" : "Revocar"} ${client.name ?? "aplicación"} ${client.id}`}
          className="inline-flex h-8 items-center rounded-md border border-sys-line px-3 text-[13px] text-sys-danger transition-colors hover:bg-sys-danger/10 [@media(pointer:coarse)]:h-10"
        >
          {state === "incomplete" ? "Descartar" : "Revocar"}
        </button>
      </form>
    </li>
  )
}

function time(value: string | null): number {
  return value ? Date.parse(value) : 0
}

function formatDate(value: string): string {
  return DATE_FORMATTER.format(new Date(value))
}
