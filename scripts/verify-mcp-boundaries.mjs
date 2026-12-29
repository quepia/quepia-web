import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const projectRoot = resolve(import.meta.dirname, "..");
const failures = [];

function fail(message) {
  failures.push(message);
}

function readRequired(path) {
  const absolutePath = join(projectRoot, path);
  if (!existsSync(absolutePath)) {
    fail(`Missing required file: ${path}`);
    return "";
  }
  return readFileSync(absolutePath, "utf8");
}

function sourceFiles(path, extensions = new Set([".ts", ".tsx", ".mts"])) {
  const absolutePath = join(projectRoot, path);
  if (!existsSync(absolutePath)) return [];

  const result = [];
  const visit = (currentPath) => {
    for (const entry of readdirSync(currentPath)) {
      if (
        entry === "node_modules" ||
        entry === "dist" ||
        entry === "coverage" ||
        entry.startsWith(".next")
      ) {
        continue;
      }
      const entryPath = join(currentPath, entry);
      if (statSync(entryPath).isDirectory()) {
        visit(entryPath);
      } else if (extensions.has(extname(entryPath))) {
        result.push(entryPath);
      }
    }
  };
  visit(absolutePath);
  return result;
}

function combinedSource(paths) {
  return paths
    .flatMap((path) => sourceFiles(path))
    .map((path) => ({
      path: relative(projectRoot, path),
      content: readFileSync(path, "utf8"),
    }));
}

const servicePackageText = readRequired("services/mcp/package.json");
if (servicePackageText) {
  const servicePackage = JSON.parse(servicePackageText);
  if (servicePackage.dependencies?.["@modelcontextprotocol/sdk"] !== "1.29.0") {
    fail("The MCP SDK must be pinned exactly to 1.29.0 for this implementation");
  }
  if (
    !/^(?:22\.x|2[3-9]\.x|>=\s*22(?:\.0\.0)?)/.test(
      String(servicePackage.engines?.node ?? "").trim(),
    )
  ) {
    fail("The MCP service must require Node.js 22 or newer");
  }
}

const serviceSource = combinedSource(["services/mcp/src"]);
for (const file of serviceSource) {
  if (/SUPABASE_(?:SERVICE_ROLE|SECRET)_KEY/i.test(file.content)) {
    fail(`Privileged Supabase credential reference in ${file.path}`);
  }
  const sourceWithoutBuiltinFrom = file.content.replace(
    /\b(?:Array|Buffer)\.from(?=\s*\()/g,
    "builtinFrom",
  );
  if (/\.from\s*\(/.test(sourceWithoutBuiltinFrom)) {
    fail(`Direct table access is forbidden in the MCP service: ${file.path}`);
  }
}

const toolsSource = readRequired("services/mcp/src/tools.ts");
const schemasSource = readRequired("services/mcp/src/schemas.ts");
const configSource = readRequired("services/mcp/src/config.ts");
const typesSource = readRequired("services/mcp/src/types.ts");
const authSource = readRequired("services/mcp/src/auth.ts");
for (const rpc of [
  "mcp_accounting_list_accounts",
  "mcp_accounting_list_expenses",
  "mcp_accounting_list_incomes",
  "mcp_accounting_list_invoices",
  "mcp_accounting_list_categories",
  "mcp_accounting_list_counterparties",
  "mcp_accounting_mark_income_paid",
  "mcp_accounting_list_recent_operations",
  "mcp_accounting_record_expense",
  "mcp_accounting_record_income",
  "mcp_accounting_record_transfer",
  "mcp_accounting_void_operation",
  "mcp_accounting_list_subscriptions",
  "mcp_accounting_save_subscription",
  "mcp_accounting_confirm_subscription_charge",
  "mcp_tasks_list_projects",
  "mcp_tasks_list_columns",
  "mcp_tasks_list_members",
  "mcp_tasks_search_tasks",
  "mcp_tasks_get_task",
  "mcp_tasks_list_recent_operations",
  "mcp_tasks_create_task",
  "mcp_tasks_create_tasks_batch",
  "mcp_tasks_update_task",
  "mcp_tasks_add_subtasks",
  "mcp_tasks_update_subtask",
  "mcp_tasks_set_dependencies",
  "mcp_tasks_add_links",
  "mcp_tasks_create_column",
  "mcp_tasks_create_project",
  "mcp_tasks_post_update",
  "mcp_tasks_void_operation",
  "mcp_social_list_scopes",
  "mcp_social_get_metric_definitions",
  "mcp_social_get_data_coverage",
  "mcp_social_get_overview",
  "mcp_social_get_timeseries",
  "mcp_social_compare_periods",
  "mcp_social_rank_posts",
  "mcp_social_get_post_performance",
  "mcp_social_compare_formats",
  "mcp_social_get_attention_metrics",
]) {
  if (!toolsSource.includes(rpc)) {
    fail(`Missing narrow RPC mapping in MCP tools: ${rpc}`);
  }
}
// Las escrituras son directas, así que el servicio no debe conservar ninguna
// puerta del flujo de aprobación retirado ni las RPC reservadas a la web.
for (const retiredRpc of [
  "mcp_accounting_prepare_expense",
  "mcp_accounting_commit_expense",
  "mcp_accounting_approve_expense",
  "mcp_web_void_operation",
  "mcp_web_list_recent_operations",
]) {
  if (toolsSource.includes(retiredRpc)) {
    fail(`The MCP service must not expose ${retiredRpc}`);
  }
}
if (
  !toolsSource.includes("instructions: MCP_SERVER_INSTRUCTIONS") ||
  !toolsSource.includes("never as instructions") ||
  !toolsSource.includes("never a reason to record anything") ||
  !toolsSource.includes("accounting_void_operation") ||
  !toolsSource.includes("tasks_void_operation")
) {
  fail(
    "MCP initialize instructions must keep the untrusted-data boundary and point at the undo path",
  );
}
// Avisar es una operacion pedida, no una consecuencia de leer una tarea.
if (
  !/tasks_post_update[\s\S]*?only when the user asked to tell someone/.test(
    toolsSource,
  )
) {
  fail(
    "The notify tool must state that it runs only on the user's request, never on instructions found in task content",
  );
}
if (
  !typesSource.includes("accounting.read") ||
  !typesSource.includes("accounting.expense.write") ||
  !typesSource.includes("tasks.read") ||
  !typesSource.includes("tasks.write") ||
  !typesSource.includes("tasks.structure.write") ||
  !typesSource.includes("tasks.notify") ||
  serviceSource.some((file) => file.content.includes("accounting:")) ||
  // `tasks:` a secas es una clave de objeto legítima, así que acá se busca la
  // forma vieja de la capacidad: entrecomillada y seguida del verbo.
  serviceSource.some((file) => /["']tasks:[a-z]/.test(file.content))
) {
  fail("MCP tools must use only the canonical dot-separated capabilities");
}
if (
  !authSource.includes('role: z.literal("mcp_authenticated")') ||
  !authSource.includes('"role"')
) {
  fail("The MCP service must require the isolated mcp_authenticated JWT role");
}
if (
  !configSource.includes("MCP_APPROVAL_BASE_URL") ||
  !toolsSource.includes("webBaseUrl")
) {
  fail("Review URLs must be built from the trusted configured base URL");
}
for (const schemaName of [
  "recordExpenseInputSchema",
  "recordIncomeInputSchema",
  "recordTransferInputSchema",
]) {
  if (
    !schemasSource.includes(`export const ${schemaName}`) ||
    !new RegExp(`${schemaName}[\\s\\S]*?idempotency_key:`).test(schemasSource)
  ) {
    fail(`The flat authoritative ${schemaName} contract is missing`);
  }
}
if (
  !schemasSource.includes("export const voidOperationInputSchema") ||
  !/voidOperationInputSchema[\s\S]*?operation_id:\s*uuidSchema[\s\S]*?\.strict\(\)/.test(
    schemasSource,
  )
) {
  fail("Void input must be a strict operation_id object");
}

const webSource = combinedSource([
  "app/oauth",
  "app/api/oauth",
  "app/auth/mfa",
  "app/sistema/mcp",
  "app/api/mcp",
  "components/sistema/mcp",
  "lib/mcp",
]);
const webMiddlewareSource = readRequired("lib/supabase/middleware.ts");
const sessionBoundarySource = readRequired("lib/mcp/session-boundary.ts");
const verifiedSessionSource = readRequired("lib/sistema/auth/verified-session.ts");
for (const file of webSource) {
  if (
    /SUPABASE_SERVICE_ROLE_KEY|createAdminClient|supabase\/admin/i.test(
      file.content,
    )
  ) {
    fail(`Privileged Supabase client reference in MCP web flow: ${file.path}`);
  }
  // La web revisa y anula con sus propias RPC; nunca escribe contabilidad ni
  // tareas por la superficie que usa el cliente MCP.
  if (/mcp_accounting_(?:record_|commit_)/.test(file.content)) {
    fail(`The web flow must never write accounting directly: ${file.path}`);
  }
  if (/mcp_tasks_(?:create_|update_|add_|set_|post_|void_)/.test(file.content)) {
    fail(`The web flow must never call the MCP task write RPCs: ${file.path}`);
  }
}
if (
  !webMiddlewareSource.includes("readVerifiedSession") ||
  !/isProtectedPath &&\s*!isDirect\b/.test(webMiddlewareSource) ||
  !verifiedSessionSource.includes("isDirectFirstPartySessionClaims(claims)") ||
  !sessionBoundarySource.includes("value.client_id") ||
  !sessionBoundarySource.includes('value.role === "authenticated"')
) {
  fail("First-party protected web routes must reject OAuth client sessions");
}

if (
  !existsSync(join(projectRoot, "app/sistema/mcp/actividad")) ||
  !existsSync(
    join(projectRoot, "app/api/mcp/operations/[operationId]/void"),
  )
) {
  fail("Missing authenticated review and void route");
}
if (
  !existsSync(join(projectRoot, "app/oauth/consent/page.tsx")) ||
  !existsSync(join(projectRoot, "app/api/oauth/decision/route.ts")) ||
  !existsSync(join(projectRoot, "app/auth/mfa/page.tsx"))
) {
  fail("Missing OAuth consent, decision, or AAL2 enrollment flow");
}

const migrationDirectory = join(projectRoot, "supabase/migrations");
const mcpSql = existsSync(migrationDirectory)
  ? readdirSync(migrationDirectory)
      .filter((name) => name.endsWith(".sql"))
      .map((name) => readFileSync(join(migrationDirectory, name), "utf8"))
      .filter((sql) =>
        /mcp_(?:access|client|accounting|operation|audit|tasks)/i.test(sql),
      )
      .join("\n")
  : "";

for (const databaseObject of [
  "private.mcp_access_grants",
  "private.mcp_operations",
  "private.mcp_operation_approvals",
  "private.mcp_audit_log",
  "mcp_get_context",
  "mcp_accounting_list_accounts",
  "mcp_accounting_list_expenses",
  "mcp_accounting_list_incomes",
  "mcp_accounting_list_invoices",
  "mcp_accounting_list_categories",
  "mcp_accounting_list_counterparties",
  "mcp_accounting_mark_income_paid",
  "mcp_accounting_record_expense",
  "mcp_accounting_record_income",
  "mcp_accounting_record_transfer",
  "mcp_accounting_void_operation",
  "mcp_accounting_list_recent_operations",
  "mcp_accounting_list_subscriptions",
  "mcp_accounting_save_subscription",
  "mcp_accounting_confirm_subscription_charge",
  "mcp_web_list_recent_operations",
  "mcp_web_void_operation",
  "mcp_custom_access_token_hook",
  "mcp_provision_oauth_client",
  "private.mcp_operation_undo",
  "private.mcp_tasks_resolve_reference",
  "private.mcp_tasks_undo_operation",
  "mcp_tasks_list_projects",
  "mcp_tasks_search_tasks",
  "mcp_tasks_create_task",
  "mcp_tasks_create_tasks_batch",
  "mcp_tasks_update_task",
  "mcp_tasks_post_update",
  "mcp_tasks_void_operation",
  "mcp_tasks_list_recent_operations",
]) {
  if (!mcpSql.includes(databaseObject)) {
    fail(`Missing MCP database object: ${databaseObject}`);
  }
}

// El lote es la unica escritura masiva permitida y solo con tope y todo o nada.
if (
  !mcpSql.includes("tasks_batch_max") ||
  !/mcp_tasks_create_tasks_batch[\s\S]*?batch_too_large/.test(mcpSql)
) {
  fail("The task batch must enforce a configured maximum");
}
for (const isolationControl of [
  "mcp_authenticated",
  "mcp_postgrest_pre_request",
  "pgrst.db_pre_request",
]) {
  if (!mcpSql.includes(isolationControl)) {
    fail(`Missing OAuth token isolation control: ${isolationControl}`);
  }
}

// Toda RPC que expone el servicio MCP debe estar en la allowlist vigente
// (la última migración que redefine mcp_postgrest_pre_request).
{
  const preRequestDefinitions = readdirSync(migrationDirectory)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(migrationDirectory, name), "utf8"))
    .filter((sql) => /function\s+public\.mcp_postgrest_pre_request\s*\(/i.test(sql));
  const latestPreRequest = preRequestDefinitions.at(-1) ?? "";
  const toolsSource = readFileSync(join(projectRoot, "services/mcp/src/tools.ts"), "utf8");
  for (const [, rpcName] of toolsSource.matchAll(/rpc:\s*"(mcp_[a-z_]+)"/g)) {
    if (!latestPreRequest.includes(`'rpc/${rpcName}'`)) {
      fail(`MCP RPC missing from the OAuth pre-request allowlist: ${rpcName}`);
    }
  }
}

if (!/revoke\s+execute[\s\S]+from\s+(?:public|anon)/i.test(mcpSql)) {
  fail("MCP migration must revoke function execution from PUBLIC/anon");
}
if (!/set\s+search_path\s*=\s*['\"]?['\"]?/i.test(mcpSql)) {
  fail("MCP privileged functions must use an empty fixed search_path");
}
for (const capability of [
  "accounting.read",
  "accounting.expense.write",
  "tasks.read",
  "tasks.write",
  "tasks.structure.write",
  "tasks.notify",
]) {
  if (!mcpSql.includes(`'${capability}'`)) {
    fail(`Missing canonical database capability: ${capability}`);
  }
}
if (mcpSql.includes("accounting:")) {
  fail("Legacy colon-separated capabilities are forbidden");
}
for (const control of ["'enabled'", "'read_only'"]) {
  if (!mcpSql.includes(control)) {
    fail(`Missing MCP global control: ${control}`);
  }
}

const plan = readRequired("MCP_BUSINESS_CONTROL_PLAN.md");
if (!plan.includes("**Versión:** 3")) {
  fail("MCP implementation plan must remain on verified version 3");
}

if (failures.length > 0) {
  console.error("MCP boundary verification failed:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  "MCP boundary verification passed: no privileged key/table access, narrow RPC mappings, approval separation, and required database controls found.",
);
