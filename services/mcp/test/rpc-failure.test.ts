import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDatabaseAccessFactory } from "../src/database.js";
import { HttpError } from "../src/errors.js";
import { isReadRpc } from "../src/rpc-failure.js";
import { TOOL_DEFINITIONS } from "../src/tools.js";
import { testConfig, withHttpServer } from "./helpers.js";

const TOKEN = "header.payload.signature-secret";
const WRITE = "mcp_tasks_create_task";
const READ = "mcp_editorial_get_calendar";

// Supabase simulado: responde con el estado y cuerpo que daría PostgREST.
async function callAgainst(
  reply: (response: express.Response) => void,
  rpcName: string,
  request: unknown = {},
  databaseTimeoutMs = 10_000,
) {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = express();
  app.use((_request, response) => reply(response));
  return withHttpServer(app, async (supabaseUrl) => {
    const database = createDatabaseAccessFactory(
      testConfig({ supabaseUrl, databaseTimeoutMs }),
    )({
      subject: "11111111-1111-4111-8111-111111111111",
      clientId: "test-client",
      sessionId: "22222222-2222-4222-8222-222222222222",
      aal: "aal1",
      token: TOKEN,
    });
    const result = await database.call(rpcName, request).then(
      (envelope) => ({ envelope, error: undefined }),
      (error: unknown) => ({ envelope: undefined, error: error as HttpError }),
    );
    const logs = [...log.mock.calls, ...warn.mock.calls]
      .map(([line]) => String(line))
      .join("\n");
    return { ...result, logs };
  });
}

const postgresError = (status: number, code: string, message = "x") =>
  (response: express.Response) => {
    response.status(status).json({ code, message, details: message, hint: null });
  };

afterEach(() => vi.restoreAllMocks());

describe("actionable database failures", () => {
  it("knows nothing was saved when Postgres cancels the statement", async () => {
    const { error } = await callAgainst(postgresError(500, "57014"), WRITE, {
      idempotency_key: "k",
    });
    expect(error).toMatchObject({
      code: "database_timeout",
      status: 504,
      details: { saved: "no", retryable: true },
    });
    expect(error?.message).toContain("No se guardó ningún cambio");
    expect(error?.message).toContain("misma idempotency_key");
  });

  it("admits the doubt when the answer never arrives", async () => {
    const { error } = await callAgainst(
      () => {},
      WRITE,
      { idempotency_key: "k" },
      150,
    );
    expect(error).toMatchObject({
      code: "database_timeout",
      details: { saved: "unknown" },
    });
    expect(error?.message).toContain("tasks_list_recent_operations");
    expect(error?.message).toContain("nunca con una nueva");
  });

  it("treats a dropped connection as unavailable with an unknown outcome", async () => {
    const { error } = await callAgainst(
      (response) => response.destroy(),
      "mcp_accounting_void_operation",
      { operation_id: "x" },
    );
    expect(error).toMatchObject({
      code: "database_unavailable",
      details: { saved: "unknown" },
    });
    expect(error?.message).toContain("accounting_list_recent_operations");
    expect(error?.message).not.toContain("idempotency_key");
  });

  it("does not talk about saving when the call only reads", async () => {
    const { error } = await callAgainst(postgresError(500, "57014"), READ);
    expect(error?.message).not.toMatch(/guard/);
    expect(error?.details).toMatchObject({ saved: "not_applicable" });
  });

  it.each([
    [400, "22P02", "invalid_data", false],
    [409, "23505", "invalid_data", false],
    [500, "55P03", "database_busy", true],
    [500, "40P01", "database_busy", true],
    [503, "PGRST003", "database_unavailable", true],
    [404, "PGRST202", "database_internal_error", false],
    [403, "42501", "database_internal_error", false],
    [401, "PGRST303", "invalid_token", undefined],
  ])("classifies HTTP %i / %s as %s", async (status, dbCode, code, retryable) => {
    const { error } = await callAgainst(postgresError(status, dbCode), WRITE);
    expect(error?.code).toBe(code);
    expect(error?.details?.retryable).toBe(retryable);
  });

  it("logs a traceable code without user data or tokens", async () => {
    const { error, logs } = await callAgainst(
      postgresError(409, "23505", "Key (email)=(ana@quepia.test) already exists"),
      WRITE,
      { description: "texto privado" },
    );
    expect(logs).toContain(error?.traceId);
    expect(logs).toContain("23505");
    for (const secret of ["ana@quepia.test", "texto privado", TOKEN]) {
      expect(logs).not.toContain(secret);
    }
  });

  it("traces failures that the SQL function caught by itself", async () => {
    const { envelope, logs } = await callAgainst(
      (response) => {
        response.json({
          ok: false,
          data: null,
          error: { code: "tasks_read_failed", message: "x" },
        });
      },
      "mcp_tasks_search_tasks",
    );
    const { trace_id } = envelope?.error?.details as { trace_id: string };
    expect(trace_id).toMatch(/^[0-9a-f]{8}$/);
    expect(logs).toContain(trace_id);
  });

  it("agrees with the tool catalog about which RPCs only read", () => {
    for (const tool of TOOL_DEFINITIONS) {
      // Las de publicación y facturación no son RPC de Postgres.
      if (/^social_|_issue_/.test(tool.name)) continue;
      expect([tool.name, isReadRpc(`mcp_${tool.name}`)]).toEqual([
        tool.name,
        !tool.writes,
      ]);
    }
  });
});
