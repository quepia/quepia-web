import { HttpError } from "./errors.js";

export interface RpcTransportFailure {
  // SQLSTATE de Postgres o código PGRST de PostgREST.
  code: string;
  // 0 si no hubo respuesta HTTP.
  status: number;
  // El servicio cortó la espera antes de recibir una respuesta.
  aborted: boolean;
}

type Kind = "timeout" | "busy" | "invalid" | "unavailable" | "internal";
// "no": Postgres deshizo la transacción. "unknown": la respuesta se perdió y
// el servidor pudo haber terminado igual.
type Saved = "no" | "unknown";

const READ_RPC =
  /^mcp_(get_context$|(accounting|tasks|editorial|intelligence|social)_(get|list|search|preview|compare|rank)_)/;

// Ante la duda se trata como escritura: es el error que no hace perder datos.
export function isReadRpc(rpcName: string): boolean {
  return READ_RPC.test(rpcName);
}

const CAUSES: Record<Kind, { code: string; status: number; cause: string }> = {
  timeout: {
    code: "database_timeout",
    status: 504,
    cause: "La base de datos tardó demasiado y se cortó la espera.",
  },
  busy: {
    code: "database_busy",
    status: 503,
    cause: "Otra operación estaba usando los mismos datos.",
  },
  invalid: {
    code: "invalid_data",
    status: 422,
    cause: "La base de datos rechazó un dato del pedido.",
  },
  unavailable: {
    code: "database_unavailable",
    status: 503,
    cause: "No se pudo contactar a la base de datos.",
  },
  internal: {
    code: "database_internal_error",
    status: 502,
    cause: "Hubo una falla interna; no es un problema de los datos enviados.",
  },
};

function classify(failure: RpcTransportFailure): { kind: Kind; saved: Saved } {
  const { code, status, aborted } = failure;
  if (aborted) return { kind: "timeout", saved: "unknown" };
  // Sin respuesta HTTP, `code` es del sistema (EPIPE, ECONNRESET), no SQLSTATE.
  if (status === 0) return { kind: "unavailable", saved: "unknown" };
  if (code === "57014") return { kind: "timeout", saved: "no" };
  if (code === "55P03" || code === "40P01" || code === "40001") {
    return { kind: "busy", saved: "no" };
  }
  if (/^2[23][0-9A-Z]{3}$/.test(code)) return { kind: "invalid", saved: "no" };
  // PGRST000-003: PostgREST no obtuvo conexión, así que no ejecutó nada.
  if (/^PGRST00[0-3]$/.test(code)) return { kind: "unavailable", saved: "no" };
  // 08: conexión caída a mitad de camino. 57P0x: el servidor se reinició.
  if (/^(08|57P)/.test(code)) return { kind: "unavailable", saved: "unknown" };
  if (/^(PGRST|[0-9A-Z]{5}$)/.test(code)) {
    return { kind: "internal", saved: "no" };
  }
  if (status === 504) return { kind: "timeout", saved: "unknown" };
  return { kind: "unavailable", saved: "unknown" };
}

function nextStep(
  rpcName: string,
  request: unknown,
  kind: Kind,
  saved: Saved,
): string {
  if (kind === "invalid") return "Corregí el dato y volvé a intentar.";
  if (isReadRpc(rpcName)) {
    if (kind === "internal") {
      return "Si se repite, pasá el código de seguimiento a soporte.";
    }
    return kind === "timeout"
      ? "Repetí la consulta en unos segundos o acotala (menos días o un solo proyecto)."
      : "Repetí la consulta en unos segundos.";
  }

  const hasKey =
    typeof request === "object" &&
    request !== null &&
    "idempotency_key" in request;
  if (saved === "no") {
    if (kind === "internal") {
      return "No insistas; pasá el código de seguimiento a soporte.";
    }
    return hasKey
      ? "Repetí el mismo pedido con la misma idempotency_key."
      : "Podés repetir el mismo pedido.";
  }

  const recent = rpcName.startsWith("mcp_accounting_")
    ? "accounting_list_recent_operations"
    : rpcName.startsWith("mcp_tasks_")
      ? "tasks_list_recent_operations"
      : undefined;
  const check = recent
    ? `mirá ${recent}`
    : "consultá el estado actual antes de repetir";
  return hasKey
    ? `Repetí el mismo pedido con la misma idempotency_key (nunca con una nueva) o ${check}.`
    : `Antes de repetir, ${check}.`;
}

export function rpcFailure(
  rpcName: string,
  request: unknown,
  failure: RpcTransportFailure,
): HttpError {
  // El token venció entre la verificación y la consulta: hay que renovarlo.
  if (/^PGRST30[1-3]$/.test(failure.code)) {
    return new HttpError(401, "invalid_token", "La sesión venció. Reconectate.");
  }

  const { kind, saved } = classify(failure);
  const { code, status, cause } = CAUSES[kind];
  const read = isReadRpc(rpcName);
  const next = nextStep(rpcName, request, kind, saved);
  const retryable = kind !== "invalid" && kind !== "internal";
  const outcome = read
    ? ""
    : saved === "no"
      ? " No se guardó ningún cambio."
      : " No sabemos si el cambio llegó a guardarse.";
  return new HttpError(status, code, `${cause}${outcome} ${next}`, {
    details: {
      saved: read ? "not_applicable" : saved,
      retryable,
      next_step: next,
    },
    ...(retryable ? { retryAfterSeconds: 3 } : {}),
  });
}
