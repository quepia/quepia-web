import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod/v4";
import type { AppConfig } from "./config.js";
import { HttpError, newTraceId } from "./errors.js";
import { isReadRpc, rpcFailure } from "./rpc-failure.js";
import type {
  AuthIdentity,
  DatabaseAccess,
  DatabaseAccessFactory,
  McpAccessContext,
  RpcEnvelope,
  SocialPublishingAction,
} from "./types.js";

const rpcErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  details: z.unknown().optional(),
});

const rpcEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: rpcErrorSchema.nullish(),
});

const contextDataSchema = z.object({
  user_id: z.uuid(),
  client_id: z.string().min(1),
  session_id: z.uuid(),
  capabilities: z.array(z.string().min(1)).max(100),
  read_only: z.boolean().default(false),
  grant_expires_at: z.iso.datetime().nullish(),
});

function createUserClient(
  config: AppConfig,
  accessToken: string,
): SupabaseClient {
  return createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

// Los códigos y sus mensajes de estructura (permisos, funciones, PostgREST)
// sirven para diagnosticar; el resto puede citar valores del usuario
// («Key (email)=(…) already exists»), así que sólo se registra el código.
function safeDiagnostic(code: string, text: string | null): string | null {
  return /^(PGRST|42|57|55|40)/.test(code) ? text : null;
}

async function invokeRpc(
  client: SupabaseClient,
  rpcName: string,
  request: unknown,
  timeoutMs: number,
): Promise<RpcEnvelope> {
  const signal = AbortSignal.timeout(timeoutMs);
  const startedAt = Date.now();
  const { data, error, status } = await client
    .rpc(rpcName, { p_request: request })
    .abortSignal(signal);

  if (error) {
    const code = error.code ?? "";
    const failure = rpcFailure(rpcName, request, {
      code,
      status,
      aborted: status === 0 && signal.aborted,
    });
    console.error(
      JSON.stringify({
        level: "error",
        event: "mcp.rpc_failed",
        trace_id: failure.traceId,
        rpc: rpcName,
        code: failure.code,
        db_code: code || null,
        db_status: status,
        message: safeDiagnostic(code, error.message),
        hint: safeDiagnostic(code, error.hint),
        elapsed_ms: Date.now() - startedAt,
      }),
    );
    throw failure;
  }
  const parsed = rpcEnvelopeSchema.safeParse(data);
  if (!parsed.success) {
    const invalid = new HttpError(
      502,
      "invalid_rpc_response",
      "La base de datos devolvió una respuesta que no se pudo interpretar.",
      {
        details: {
          saved: isReadRpc(rpcName) ? "not_applicable" : "unknown",
          retryable: false,
        },
      },
    );
    console.error(
      JSON.stringify({
        level: "error",
        event: "mcp.rpc_invalid_envelope",
        trace_id: invalid.traceId,
        rpc: rpcName,
      }),
    );
    throw invalid;
  }
  return traceRejection(rpcName, parsed.data);
}

// Las funciones SQL atrapan sus propias fallas y devuelven un sobre con
// ok=false; sin esto, esos rechazos no dejaban rastro en el servicio.
function traceRejection(rpcName: string, envelope: RpcEnvelope): RpcEnvelope {
  if (envelope.ok) return envelope;
  const code = envelope.error?.code ?? "unknown";
  const internal = /_failed$|^server_configuration_error$/.test(code);
  const traceId = newTraceId();
  console.warn(
    JSON.stringify({
      level: internal ? "error" : "warn",
      event: "mcp.rpc_rejected",
      trace_id: traceId,
      rpc: rpcName,
      code,
    }),
  );
  if (!internal || !envelope.error) return envelope;
  const details = envelope.error.details;
  return {
    ...envelope,
    error: {
      ...envelope.error,
      details: {
        ...(typeof details === "object" && details !== null ? details : {}),
        trace_id: traceId,
      },
    },
  };
}

interface WebErrorMessages {
  service: string;
  timeoutCode: string;
  timeout: string;
  unreachableCode: string;
  unreachable: string;
  invalidCode: string;
}

const INVOICE_ERRORS: WebErrorMessages = {
  service: "El servicio de facturación",
  timeoutCode: "invoice_timeout",
  timeout:
    "La factura se sigue procesando y puede haberse emitido. Repetí la misma llamada con el mismo payment_id: devuelve esa factura, no emite otra.",
  unreachableCode: "invoice_service_unreachable",
  unreachable:
    "Se cortó la conexión con el servicio de facturación y no se sabe si la factura se emitió. Repetí la misma llamada con el mismo payment_id: devuelve esa factura, no emite otra.",
  invalidCode: "invalid_invoice_response",
};

const CREDIT_NOTE_ERRORS: WebErrorMessages = {
  ...INVOICE_ERRORS,
  timeout:
    "La nota de crédito se sigue procesando y puede haberse emitido. Repetí la misma llamada con la misma idempotency_key para conocer su resultado. No uses una clave nueva: podría emitir otra nota.",
  unreachable:
    "Se cortó la conexión con el servicio de facturación y no se sabe si la nota de crédito se emitió. Repetí la misma llamada con la misma idempotency_key. No uses una clave nueva: podría emitir otra nota.",
};

const SOCIAL_PUBLISHING_ERRORS: WebErrorMessages = {
  service: "El servicio de publicación",
  timeoutCode: "publishing_timeout",
  timeout:
    "El pedido sigue en curso (preparar los archivos puede llevar minutos). Mirá social_list_publications o repetí social_publish_task con la misma idempotency_key: no crea otra publicación.",
  unreachableCode: "publishing_service_unreachable",
  unreachable:
    "Se cortó la comunicación con el servicio de publicación. Mirá social_list_publications antes de repetir y usá la misma idempotency_key.",
  invalidCode: "invalid_publishing_response",
};

function logWebFailure(
  path: string,
  error: HttpError,
  webStatus: number | null,
): HttpError {
  console.error(
    JSON.stringify({
      level: "error",
      event: "mcp.web_call_failed",
      trace_id: error.traceId,
      path,
      code: error.code,
      web_status: webStatus,
    }),
  );
  return error;
}

class SupabaseDatabaseAccess implements DatabaseAccess {
  private readonly client: SupabaseClient;

  constructor(
    private readonly config: AppConfig,
    private readonly identity: AuthIdentity,
  ) {
    this.client = createUserClient(config, identity.token);
  }

  async getContext(): Promise<McpAccessContext> {
    const envelope = await invokeRpc(
      this.client,
      "mcp_get_context",
      {},
      this.config.databaseTimeoutMs,
    );
    return accessContextFromEnvelope(envelope, this.identity);
  }

  call(rpcName: string, request: unknown): Promise<RpcEnvelope> {
    return invokeRpc(
      this.client,
      rpcName,
      request,
      this.config.databaseTimeoutMs,
    );
  }

  issueInvoice(request: unknown): Promise<RpcEnvelope> {
    return this.postToWeb("/api/invoicing/mcp", request, INVOICE_ERRORS);
  }

  issueCreditNote(request: unknown): Promise<RpcEnvelope> {
    return this.postToWeb(
      "/api/invoicing/mcp/credit-note",
      request,
      CREDIT_NOTE_ERRORS,
    );
  }

  socialPublishing(
    action: SocialPublishingAction,
    request: unknown,
  ): Promise<RpcEnvelope> {
    return this.postToWeb(
      `/api/social/mcp/${action}`,
      request,
      SOCIAL_PUBLISHING_ERRORS,
    );
  }

  private async postToWeb(
    path: string,
    request: unknown,
    errors: WebErrorMessages,
  ): Promise<RpcEnvelope> {
    // Deja un segundo para responder antes del límite del pedido MCP. Si se
    // corta igual, la web termina la emisión y repetir el pedido devuelve ese
    // mismo comprobante: la emisión es idempotente.
    const timeoutMs = Math.max(this.config.requestTimeoutMs - 1_000, 1_000);
    let response: Response;
    try {
      response = await fetch(new URL(path, this.config.webBaseUrl), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.identity.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut =
        error instanceof DOMException && error.name === "TimeoutError";
      throw logWebFailure(
        path,
        new HttpError(
          504,
          timedOut ? errors.timeoutCode : errors.unreachableCode,
          timedOut ? errors.timeout : errors.unreachable,
        ),
        null,
      );
    }

    const parsed = rpcEnvelopeSchema.safeParse(
      await response.json().catch(() => null),
    );
    if (!parsed.success) {
      throw logWebFailure(
        path,
        new HttpError(
          502,
          errors.invalidCode,
          `${errors.service} respondió ${response.status} sin un resultado válido. Comprobá si la acción se completó antes de repetirla.`,
        ),
        response.status,
      );
    }
    return parsed.data;
  }
}

// 401 hace que el cliente renueve el token; 403 lo manda a pedir más permisos y
// 503 a reintentar. Confundirlos es lo que hacía desaparecer las herramientas.
const CONTEXT_ERROR_STATUS: Readonly<Record<string, number>> = {
  invalid_session: 401,
  unauthenticated: 401,
  authorization_failed: 503,
  server_configuration_error: 503,
  mcp_disabled: 503,
};

export function accessContextFromEnvelope(
  envelope: RpcEnvelope,
  identity: AuthIdentity,
): McpAccessContext {
  if (!envelope.ok) {
    const code = envelope.error?.code ?? "access_denied";
    const status = CONTEXT_ERROR_STATUS[code] ?? 403;
    throw new HttpError(
      status,
      code,
      envelope.error?.message ?? "MCP access denied",
      status === 503 ? { retryAfterSeconds: 5 } : {},
    );
  }

  const parsed = contextDataSchema.safeParse(envelope.data);
  if (!parsed.success) {
    throw new HttpError(
      502,
      "invalid_context",
      "mcp_get_context returned invalid data",
    );
  }
  if (
    parsed.data.user_id !== identity.subject ||
    parsed.data.client_id !== identity.clientId ||
    parsed.data.session_id !== identity.sessionId
  ) {
    throw new HttpError(
      403,
      "context_mismatch",
      "MCP access context does not match the authenticated token",
    );
  }
  if (
    parsed.data.grant_expires_at &&
    Date.parse(parsed.data.grant_expires_at) <= Date.now()
  ) {
    throw new HttpError(403, "grant_expired", "MCP access grant expired");
  }

  const context: McpAccessContext = {
    userId: parsed.data.user_id,
    clientId: parsed.data.client_id,
    sessionId: parsed.data.session_id,
    capabilities: new Set(parsed.data.capabilities),
    readOnly: parsed.data.read_only,
  };
  if (parsed.data.grant_expires_at) {
    context.grantExpiresAt = parsed.data.grant_expires_at;
  }
  return context;
}

export function createDatabaseAccessFactory(
  config: AppConfig,
): DatabaseAccessFactory {
  return (identity) => new SupabaseDatabaseAccess(config, identity);
}
