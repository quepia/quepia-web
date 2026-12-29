import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import type { AppConfig } from "./config.js";
import { HttpError, errorMessage } from "./errors.js";
import { readBearerToken, type TokenVerifier } from "./auth.js";
import { createMcpServer } from "./tools.js";
import type {
  AuthIdentity,
  DatabaseAccess,
  DatabaseAccessFactory,
  McpAccessContext,
} from "./types.js";

interface RequestSecurityContext {
  identity: AuthIdentity;
  database: DatabaseAccess;
  access: McpAccessContext;
}

declare global {
  namespace Express {
    interface Request {
      securityContext?: RequestSecurityContext;
      requestId?: string;
      allowedOrigin?: string;
    }
  }
}

const CORS_ALLOWED_METHODS = "GET, POST, DELETE, OPTIONS";

const CORS_ALLOWED_HEADERS = [
  "Authorization",
  "Content-Type",
  "Accept",
  "MCP-Protocol-Version",
  "Mcp-Session-Id",
  "Last-Event-ID",
].join(", ");

const CORS_EXPOSED_HEADERS = [
  "WWW-Authenticate",
  "MCP-Protocol-Version",
  "Mcp-Session-Id",
].join(", ");

function jsonRpcError(
  message: string,
  code = -32_000,
  data?: Record<string, unknown>,
): object {
  return {
    jsonrpc: "2.0",
    error: { code, message, ...(data ? { data } : {}) },
    id: null,
  };
}

function metadata(config: AppConfig): object {
  return {
    resource: config.resourceUri,
    authorization_servers: [`${config.supabaseUrl}/auth/v1`],
    bearer_methods_supported: ["header"],
    scopes_supported: config.oauthScopes,
    resource_name: "Quepia Business Control MCP",
  };
}

function bearerChallenge(
  config: AppConfig,
  status?: number,
  internalCode?: string,
): string {
  const parameters = [
    `resource_metadata="${config.resourceMetadataUri}"`,
  ];
  if (config.oauthScopes.length > 0) {
    parameters.push(`scope="${config.oauthScopes.join(" ")}"`);
  }
  if (status === 401 && internalCode !== "missing_token") {
    parameters.push('error="invalid_token"');
  } else if (status === 403) {
    parameters.push('error="insufficient_scope"');
  }
  return `Bearer ${parameters.join(", ")}`;
}

function validateHost(config: AppConfig, request: Request): void {
  const host = request.headers.host?.toLowerCase();
  let hostname: string | undefined;
  try {
    const parsed = host ? new URL(`http://${host}`) : undefined;
    if (
      !parsed ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error("Malformed Host");
    }
    hostname = parsed.hostname.toLowerCase();
  } catch {
    hostname = undefined;
  }
  if (
    !host ||
    !hostname ||
    (!config.allowedHosts.has(host) && !config.allowedHosts.has(hostname))
  ) {
    throw new HttpError(400, "invalid_host", "Invalid Host header");
  }
}

function validateOrigin(
  config: AppConfig,
  request: Request,
): string | undefined {
  const origin = request.headers.origin;
  if (origin === undefined) {
    return undefined;
  }
  let normalized: string;
  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password) {
      throw new Error("Origin contains credentials");
    }
    normalized = parsed.origin;
  } catch {
    throw new HttpError(403, "invalid_origin", "Origin is not allowed");
  }
  if (!config.allowedOrigins.has(normalized)) {
    throw new HttpError(403, "invalid_origin", "Origin is not allowed");
  }
  return normalized;
}

// Los valores vienen de afuera: se registran sólo si tienen forma de versión o
// de nombre de producto, y recortados.
function safeToken(value: unknown, pattern: RegExp): string | null {
  if (typeof value !== "string") return null;
  return pattern.test(value) ? value : "malformed";
}

function logProtocolVersion(
  source: "header" | "initialize",
  requested: unknown,
  request: Request,
  supported: boolean,
  traceId?: string,
  clientName?: unknown,
): void {
  const product = request.header("User-Agent")?.split(/[\s(]/, 1)[0];
  console.warn(
    JSON.stringify({
      level: supported ? "info" : "warn",
      event: "mcp.protocol_version",
      source,
      requested: safeToken(requested, /^[0-9A-Za-z.-]{1,32}$/),
      supported,
      http_method: request.method,
      client: safeToken(clientName, /^[\w .:/@-]{1,64}$/),
      user_agent: safeToken(product, /^[\w.:/@-]{1,64}$/),
      ...(traceId ? { trace_id: traceId } : {}),
    }),
  );
}

function logInitialize(config: AppConfig, request: Request): void {
  const messages: unknown[] = Array.isArray(request.body)
    ? request.body
    : [request.body];
  for (const message of messages.slice(0, 5)) {
    if (typeof message !== "object" || message === null) continue;
    const { method, params } = message as {
      method?: unknown;
      params?: { protocolVersion?: unknown; clientInfo?: { name?: unknown } };
    };
    if (method !== "initialize") continue;
    const requested = params?.protocolVersion;
    logProtocolVersion(
      "initialize",
      requested,
      request,
      typeof requested === "string" && config.protocolVersions.has(requested),
      undefined,
      params?.clientInfo?.name,
    );
  }
}

function validateProtocolVersion(config: AppConfig, request: Request): void {
  const version = request.header("MCP-Protocol-Version");
  if (version && !config.protocolVersions.has(version)) {
    const failure = new HttpError(
      400,
      "unsupported_protocol_version",
      `Unsupported MCP protocol version. Supported versions: ${[
        ...config.protocolVersions,
      ].join(", ")}`,
      { details: { supported: [...config.protocolVersions] } },
    );
    logProtocolVersion("header", version, request, false, failure.traceId);
    throw failure;
  }
}

function validateContentLength(config: AppConfig, request: Request): void {
  const contentLength = request.headers["content-length"];
  if (contentLength === undefined) {
    return;
  }
  if (!/^\d+$/.test(contentLength)) {
    throw new HttpError(
      400,
      "invalid_content_length",
      "Invalid Content-Length header",
    );
  }
  if (Number(contentLength) > config.requestBodyLimitBytes) {
    throw new HttpError(413, "request_too_large", "Request body too large");
  }
}

function securityMiddleware(config: AppConfig) {
  return (request: Request, response: Response, next: NextFunction): void => {
    try {
      request.requestId = randomUUID();
      validateHost(config, request);
      response.vary("Origin");
      const allowedOrigin = validateOrigin(config, request);
      if (allowedOrigin) {
        request.allowedOrigin = allowedOrigin;
        response.setHeader("Access-Control-Allow-Origin", allowedOrigin);
        response.setHeader(
          "Access-Control-Expose-Headers",
          CORS_EXPOSED_HEADERS,
        );
      }
      validateProtocolVersion(config, request);
      validateContentLength(config, request);
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("MCP-Protocol-Version", "2025-11-25");
      request.setTimeout(config.requestTimeoutMs);
      response.setTimeout(config.requestTimeoutMs, () => {
        if (!response.headersSent) {
          const failure = new HttpError(
            504,
            "request_timeout",
            "Se agotó la espera y no sabemos si la acción llegó a completarse. Si era una escritura, repetila con la misma idempotency_key o mirá las operaciones recientes.",
          );
          console.error(
            JSON.stringify({
              level: "error",
              event: "mcp.request_timeout",
              trace_id: failure.traceId,
              request_id: request.requestId,
            }),
          );
          response.status(504).json(
            jsonRpcError(failure.message, -32_001, {
              code: failure.code,
              trace_id: failure.traceId,
            }),
          );
        } else {
          response.end();
        }
      });
      next();
    } catch (error) {
      next(error);
    }
  };
}

function preflightMiddleware() {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (request.method !== "OPTIONS") {
      next();
      return;
    }
    response.setHeader("Allow", CORS_ALLOWED_METHODS);
    if (request.allowedOrigin) {
      response.setHeader("Access-Control-Allow-Methods", CORS_ALLOWED_METHODS);
      response.setHeader("Access-Control-Allow-Headers", CORS_ALLOWED_HEADERS);
      response.setHeader("Access-Control-Max-Age", "600");
    }
    response.status(204).end();
  };
}

function authenticateMcpRequest(
  tokenVerifier: TokenVerifier,
  databaseFactory: DatabaseAccessFactory,
) {
  return async (
    request: Request,
    _response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const token = readBearerToken(request);
      const identity = await tokenVerifier(token);
      const database = databaseFactory(identity);
      const access = await database.getContext();
      request.securityContext = { identity, database, access };
      next();
    } catch (error) {
      next(error);
    }
  };
}

function requireSecurityContext(request: Request): RequestSecurityContext {
  if (!request.securityContext) {
    throw new HttpError(
      500,
      "security_context_missing",
      "Security context is unavailable",
    );
  }
  return request.securityContext;
}

export interface AppDependencies {
  config: AppConfig;
  tokenVerifier: TokenVerifier;
  databaseFactory: DatabaseAccessFactory;
}

export function createApp(dependencies: AppDependencies): express.Express {
  const { config, tokenVerifier, databaseFactory } = dependencies;
  const app = express();
  app.disable("x-powered-by");

  app.use(securityMiddleware(config));
  app.use(preflightMiddleware());

  app.get("/health", (_request, response) => {
    response.json({
      ok: true,
      service: "quepia-business-control-mcp",
      version: "0.3.0",
    });
  });

  app.get(
    [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ],
    (_request, response) => {
      response.json(metadata(config));
    },
  );

  const authentication = authenticateMcpRequest(
    tokenVerifier,
    databaseFactory,
  );
  app.use("/mcp", authentication);
  app.use(
    "/mcp",
    express.json({
      limit: config.requestBodyLimitBytes,
      type: ["application/json", "application/*+json"],
    }),
  );

  app.post("/mcp", async (request, response, next) => {
    const security = requireSecurityContext(request);
    logInitialize(config, request);
    const server = createMcpServer(
      security.access,
      security.database,
      config.webBaseUrl,
    );
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });

    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      void transport.close();
      void server.close();
    };
    response.once("close", close);

    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      close();
      next(error);
    }
  });

  app.get("/mcp", (_request, response) => {
    response
      .status(405)
      .set("Allow", "POST")
      .json(jsonRpcError("Standalone SSE is not supported"));
  });

  app.delete("/mcp", (_request, response) => {
    response
      .status(405)
      .set("Allow", "POST")
      .json(jsonRpcError("Stateless transport has no session to delete"));
  });

  app.use((_request, response) => {
    response.status(404).json({ ok: false, error: "Not found" });
  });

  const errorHandler: ErrorRequestHandler = (
    error,
    request,
    response,
    _next,
  ) => {
    if (response.headersSent) {
      response.end();
      return;
    }

    if (
      error instanceof SyntaxError &&
      "status" in error &&
      error.status === 400
    ) {
      response.status(400).json(jsonRpcError("Invalid JSON", -32_700));
      return;
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.too.large"
    ) {
      response.status(413).json(jsonRpcError("Request body too large"));
      return;
    }

    const httpError =
      error instanceof HttpError
        ? error
        : new HttpError(500, "internal_error", "Internal server error");
    const isBearerAuthFailure =
      httpError.status === 401 ||
      (httpError.status === 403 && httpError.code !== "invalid_origin");
    if (isBearerAuthFailure) {
      response.setHeader(
        "WWW-Authenticate",
        bearerChallenge(config, httpError.status, httpError.code),
      );
    }
    if (httpError.status >= 500) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "mcp.request_failed",
          trace_id: httpError.traceId,
          request_id: request.requestId,
          status: httpError.status,
          code: httpError.code,
          message: errorMessage(httpError),
          // Un error inesperado se reemplaza por uno genérico; su clase es la
          // única pista que se puede registrar sin arriesgar datos.
          ...(error instanceof HttpError
            ? {}
            : { cause: error instanceof Error ? error.name : typeof error }),
        }),
      );
    } else if (httpError.status === 401 || httpError.status === 403) {
      // Los rechazos de autorización son el modo de falla habitual de este
      // servicio y el único síntoma que ve el cliente es un "no se pudo
      // conectar". Registrar el código concreto —invalid_host, invalid_origin,
      // missing_token, access_denied, context_mismatch, grant_expired— es lo
      // que distingue un diagnóstico de una conjetura.
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "mcp.request_rejected",
          trace_id: httpError.traceId,
          request_id: request.requestId,
          status: httpError.status,
          code: httpError.code,
        }),
      );
    }
    if (httpError.retryAfterSeconds !== undefined) {
      response.setHeader("Retry-After", String(httpError.retryAfterSeconds));
    }
    response.status(httpError.status).json(
      jsonRpcError(httpError.message, -32_000, {
        ...httpError.details,
        code: httpError.code,
        trace_id: httpError.traceId,
        ...(httpError.retryAfterSeconds !== undefined
          ? { retry_after_seconds: httpError.retryAfterSeconds }
          : {}),
      }),
    );
  };
  app.use(errorHandler);

  return app;
}
