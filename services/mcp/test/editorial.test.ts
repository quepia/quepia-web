import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/http-app.js";
import type { TokenVerifier } from "../src/auth.js";
import {
  editorialGetCalendarInputSchema,
  editorialGetTaskPublicationsInputSchema,
  editorialLinkPublicationInputSchema,
  editorialListEventsInputSchema,
  editorialListUndatedInputSchema,
  tasksApplyBatchUpdateInputSchema,
  tasksPreviewBatchUpdateInputSchema,
} from "../src/schemas.js";
import {
  accessContext,
  databaseFactory,
  databaseMock,
  type McpResponse,
  postMcp,
  testConfig,
  withHttpServer,
} from "./helpers.js";

const tokenVerifier: TokenVerifier = vi.fn(async (token) => ({
  subject: "11111111-1111-4111-8111-111111111111",
  clientId: "test-client",
  sessionId: "22222222-2222-4222-8222-222222222222",
  aal: "aal1" as const,
  token,
}));

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const COLUMN_ID = "77777777-7777-4777-8777-777777777777";
const TASK_ID = "99999999-9999-4999-8999-999999999999";
const TASK_ID_2 = "99999999-9999-4999-8999-999999999998";
const PUB_ID = "88888888-8888-4888-8888-888888888888";
const ACCOUNT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OPERATION_ID = "66666666-6666-4666-8666-666666666666";
const IDEMPOTENCY_KEY = "44444444-4444-4444-8444-444444444444";

async function mcpResult(
  response: Response,
): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200);
  const payload = (await response.json()) as McpResponse;
  expect(payload.error).toBeUndefined();
  return payload.result ?? {};
}

describe("editorial schemas", () => {
  it("validates calendar filters and rejects inverted date ranges", () => {
    const ok = editorialGetCalendarInputSchema.parse({
      date_from: "2026-12-10",
      date_to: "2026-12-12",
      project_query: "Camping",
      platform: "instagram",
      status: "needs_intervention",
    });
    expect(ok.date_scope).toBe("publication");
    expect(ok.include_completed).toBe(true);

    expect(
      editorialGetCalendarInputSchema.safeParse({
        date_from: "2026-12-15",
        date_to: "2026-12-10",
      }).success,
    ).toBe(false);

    expect(
      editorialGetCalendarInputSchema.safeParse({
        project_id: PROJECT_ID,
        project_query: "Camping",
      }).success,
    ).toBe(false);
  });

  it("validates undated, events and task publication queries", () => {
    expect(
      editorialListUndatedInputSchema.parse({ project_id: PROJECT_ID })
        .include_with_internal_deadline,
    ).toBe(true);

    expect(
      editorialGetTaskPublicationsInputSchema.safeParse({}).success,
    ).toBe(false);
    expect(
      editorialGetTaskPublicationsInputSchema.parse({ task_id: TASK_ID })
        .include_suggestions,
    ).toBe(true);

    expect(
      editorialListEventsInputSchema.parse({
        event_types: ["publication_failed", "upcoming_missing_requirements"],
      }).lookahead_hours,
    ).toBe(24);
  });

  it("pages undated pieces and events, and computes suggestions only on request", () => {
    expect(editorialGetCalendarInputSchema.parse({}).include_suggestions).toBe(false);
    const undated = editorialListUndatedInputSchema.parse({ cursor: "abc_-1" });
    expect(undated.cursor).toBe("abc_-1");
    expect(undated.include_excluded).toBe(false);
    expect(editorialListEventsInputSchema.parse({ cursor: "abc" }).cursor).toBe("abc");
    expect(editorialListEventsInputSchema.safeParse({ cursor: "no válido" }).success).toBe(false);
  });

  it("rejects arbitrary status/url injection and enforces link modes", () => {
    const validRecordLink = editorialLinkPublicationInputSchema.safeParse({
      idempotency_key: IDEMPOTENCY_KEY,
      task_id: TASK_ID,
      publication_id: PUB_ID,
    });
    expect(validRecordLink.success).toBe(true);

    const validSlot = editorialLinkPublicationInputSchema.safeParse({
      idempotency_key: IDEMPOTENCY_KEY,
      task_id: TASK_ID,
      account_id: ACCOUNT_ID,
      replication_mode: "meta_native_crosspost",
    });
    expect(validSlot.success).toBe(true);

    // .strict() rejects spoofed status/url/provider ids
    expect(
      editorialLinkPublicationInputSchema.safeParse({
        idempotency_key: IDEMPOTENCY_KEY,
        task_id: TASK_ID,
        publication_id: PUB_ID,
        status: "published",
      }).success,
    ).toBe(false);

    expect(
      editorialLinkPublicationInputSchema.safeParse({
        idempotency_key: IDEMPOTENCY_KEY,
        task_id: TASK_ID,
      }).success,
    ).toBe(false);
  });

  it("prevents duplicate task IDs and empty change objects in batch preview/apply", () => {
    expect(
      tasksPreviewBatchUpdateInputSchema.safeParse({
        operations: [
          { task_id: TASK_ID, changes: { column_id: COLUMN_ID } },
          { task_id: TASK_ID, changes: { priority: "P1" } },
        ],
      }).success,
    ).toBe(false);

    expect(
      tasksPreviewBatchUpdateInputSchema.safeParse({
        operations: [{ task_id: TASK_ID, changes: {} }],
      }).success,
    ).toBe(false);

    expect(
      tasksApplyBatchUpdateInputSchema.safeParse({
        idempotency_key: IDEMPOTENCY_KEY,
        preview_token: "v1.validpayloadbase64url." + "a".repeat(64),
        operations: [
          {
            task_id: TASK_ID,
            changes: { planned_publish_at: "2026-12-15T14:00:00-03:00" },
          },
          {
            task_id: TASK_ID_2,
            changes: { deadline: null, completed: false },
          },
        ],
        reason: "Reorganizar grilla",
      }).success,
    ).toBe(true);
  });
});

describe("editorial MCP routing and trusted URL expansion", () => {
  it("expands task_path into trusted task_url without calling write RPCs on preview/reads", async () => {
    const database = databaseMock(
      accessContext({ capabilities: new Set(["tasks.read"]), readOnly: true }),
      {
        ok: true,
        data: {
          write_applied: false,
          preview_token: "v1.abc." + "0".repeat(64),
          items: [
            {
              task_id: TASK_ID,
              task_path: `/sistema?taskId=${TASK_ID}`,
              title: "Pieza IG",
            },
          ],
        },
      },
    );
    const app = createApp({
      config: testConfig({ webBaseUrl: "https://quepia.test" }),
      tokenVerifier,
      databaseFactory: databaseFactory(database),
    });

    await withHttpServer(app, async (baseUrl) => {
      const response = await postMcp(baseUrl, {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "tasks_preview_batch_update",
          arguments: {
            operations: [
              { task_id: TASK_ID, changes: { column_id: COLUMN_ID } },
            ],
          },
        },
      });
      const result = await mcpResult(response);
      expect(database.calls).toEqual([
        {
          rpcName: "mcp_tasks_preview_batch_update",
          request: {
            operations: [
              { task_id: TASK_ID, changes: { column_id: COLUMN_ID } },
            ],
          },
        },
      ]);
      expect(result.structuredContent).toEqual({
        ok: true,
        data: {
          write_applied: false,
          preview_token: "v1.abc." + "0".repeat(64),
          items: [
            {
              task_id: TASK_ID,
              task_path: `/sistema?taskId=${TASK_ID}`,
              task_url: `https://quepia.test/sistema?taskId=${TASK_ID}`,
              title: "Pieza IG",
            },
          ],
        },
      });
    });
  });

  it("attaches both review_url and task_url when applying batch updates or linking publications", async () => {
    const database = databaseMock(
      accessContext({
        capabilities: new Set(["tasks.read", "tasks.write"]),
      }),
      {
        ok: true,
        data: {
          operation_id: OPERATION_ID,
          status: "committed",
          task_publications: {
            task_id: TASK_ID,
            task_path: `/sistema?taskId=${TASK_ID}`,
            overall_publication_status: "partial",
          },
        },
      },
    );
    const app = createApp({
      config: testConfig({ webBaseUrl: "https://quepia.test" }),
      tokenVerifier,
      databaseFactory: databaseFactory(database),
    });

    await withHttpServer(app, async (baseUrl) => {
      const response = await postMcp(baseUrl, {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "editorial_link_publication",
          arguments: {
            idempotency_key: IDEMPOTENCY_KEY,
            task_id: TASK_ID,
            publication_id: PUB_ID,
          },
        },
      });
      const result = await mcpResult(response);
      expect(database.calls[0].rpcName).toBe("mcp_editorial_link_publication");
      expect(result.structuredContent).toMatchObject({
        ok: true,
        data: {
          operation_id: OPERATION_ID,
          review_url: "https://quepia.test/sistema/mcp/actividad",
          task_publications: {
            task_id: TASK_ID,
            task_url: `https://quepia.test/sistema?taskId=${TASK_ID}`,
          },
        },
      });
    });
  });
});
