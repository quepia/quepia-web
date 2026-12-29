import { z } from "zod/v4";

export const uuidSchema = z.uuid();
export const isoDateSchema = z.iso.date();
export const currencySchema = z.enum(["ARS", "USD"]);
export const cursorSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/, "Cursor must be an opaque base64url string");

export const moneySchema = z
  .string()
  .regex(
    /^(?:0\.\d{2}|[1-9]\d{0,9}\.\d{2})$/,
    "Amount must be a canonical decimal string with exactly two decimals",
  )
  .refine((value) => value !== "0.00", "Amount must be greater than zero");

// Comisiones e impuestos pueden ser cero; un movimiento nunca.
export const feeSchema = z
  .string()
  .regex(
    /^(?:0\.\d{2}|[1-9]\d{0,9}\.\d{2})$/,
    "Amount must be a canonical decimal string with exactly two decimals",
  );

export const exchangeRateSchema = z
  .string()
  .regex(
    /^(?:0|[1-9]\d{0,5})\.\d{1,4}$/,
    "Exchange rate must be a decimal string with up to four decimals",
  )
  .refine(
    (value) => Number(value) > 0,
    "Exchange rate must be greater than zero",
  );

export const idempotencyKeySchema = z.uuid();

export const rpcErrorOutputSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export const rpcEnvelopeOutputSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: rpcErrorOutputSchema.nullish(),
});

export const listAccountsInputSchema = z
  .object({
    active_only: z.boolean().default(true),
    currency: currencySchema.optional(),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict();

export const listExpensesInputSchema = z
  .object({
    date_from: isoDateSchema.optional(),
    date_to: isoDateSchema.optional(),
    account_id: uuidSchema.optional(),
    category_id: uuidSchema.optional(),
    currency: currencySchema.optional(),
    query: z.string().trim().min(1).max(200).optional(),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.date_from ||
      !value.date_to ||
      value.date_from <= value.date_to,
    {
      message: "date_from must not be after date_to",
      path: ["date_from"],
    },
  );

const listPaging = {
  page_size: z.number().int().min(1).max(100).default(25),
  cursor: cursorSchema.optional(),
};
const listQuerySchema = z.string().trim().min(1).max(200).optional();
const orderedDates = (value: { date_from?: string | undefined; date_to?: string | undefined }) =>
  !value.date_from || !value.date_to || value.date_from <= value.date_to;
const orderedDatesIssue = {
  message: "date_from must not be after date_to",
  path: ["date_from"],
};

export const listIncomesInputSchema = z
  .object({
    date_from: isoDateSchema
      .describe("Payment date; for unpaid incomes, the expected date.")
      .optional(),
    date_to: isoDateSchema.optional(),
    period: z
      .string()
      .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "period must use YYYY-MM")
      .describe("Month the income belongs to, YYYY-MM.")
      .optional(),
    status: z.enum(["pending", "paid", "overdue", "cancelled"]).optional(),
    invoice_status: z
      .enum(["none", "manual", "in_progress", "authorized", "conflict", "credited"])
      .describe(
        "none: no invoice. manual: a number typed by a person, not issued here. in_progress: sent to ARCA, unconfirmed. credited: invoice fully cancelled by credit notes.",
      )
      .optional(),
    account_id: uuidSchema.optional(),
    project_id: uuidSchema.optional(),
    currency: currencySchema.optional(),
    query: listQuerySchema.describe("Searches client, notes and invoice number."),
    ...listPaging,
  })
  .strict()
  .refine(orderedDates, orderedDatesIssue);

export const listInvoicesInputSchema = z
  .object({
    date_from: isoDateSchema.describe("Voucher date.").optional(),
    date_to: isoDateSchema.optional(),
    status: z
      .enum(["pending", "authorized", "rejected", "indeterminate", "conflict", "discarded", "credited"])
      .describe("Omit it to leave out rejected and discarded attempts.")
      .optional(),
    payment_id: uuidSchema.optional(),
    project_id: uuidSchema.optional(),
    query: listQuerySchema.describe("Searches client, receiver, description and number."),
    include_receiver: z
      .boolean()
      .default(false)
      .describe(
        "true only when the receiver's stored tax data is needed, for example to invoice the same client again.",
      ),
    ...listPaging,
  })
  .strict()
  .refine(orderedDates, orderedDatesIssue);

export const listCategoriesInputSchema = z
  .object({
    query: listQuerySchema,
    page_size: z.number().int().min(1).max(100).default(100),
    cursor: cursorSchema.optional(),
  })
  .strict();

export const listCounterpartiesInputSchema = z
  .object({
    query: listQuerySchema,
    kind: z.enum(["team_member", "freelancer", "vendor", "partner", "other"]).optional(),
    include_inactive: z.boolean().default(false),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict();

function requireExactlyOne(
  context: z.RefinementCtx,
  idValue: unknown,
  queryValue: unknown,
  idKey: string,
  queryKey: string,
): void {
  if (Boolean(idValue) === Boolean(queryValue)) {
    context.addIssue({
      code: "custom",
      message: `Supply exactly one of ${idKey} or ${queryKey}`,
      path: [idKey],
    });
  }
}

function rejectBoth(
  context: z.RefinementCtx,
  idValue: unknown,
  queryValue: unknown,
  idKey: string,
  queryKey: string,
): void {
  if (idValue && queryValue) {
    context.addIssue({
      code: "custom",
      message: `Supply at most one of ${idKey} or ${queryKey}`,
      path: [idKey],
    });
  }
}

export const recordExpenseInputSchema = z
  .object({
    amount: moneySchema,
    currency: currencySchema,
    date: isoDateSchema,
    account_id: uuidSchema.optional(),
    account_query: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(500),
    category_id: uuidSchema.optional(),
    category_query: z.string().trim().min(1).max(120).optional(),
    counterparty_id: uuidSchema.optional(),
    counterparty_query: z.string().trim().min(1).max(160).optional(),
    project_id: uuidSchema.optional(),
    project_query: z.string().trim().min(1).max(160).optional(),
    notes: z.string().trim().max(2_000).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .strict()
  .superRefine((value, context) => {
    requireExactlyOne(
      context,
      value.account_id,
      value.account_query,
      "account_id",
      "account_query",
    );
    rejectBoth(
      context,
      value.category_id,
      value.category_query,
      "category_id",
      "category_query",
    );
    rejectBoth(
      context,
      value.counterparty_id,
      value.counterparty_query,
      "counterparty_id",
      "counterparty_query",
    );
    rejectBoth(
      context,
      value.project_id,
      value.project_query,
      "project_id",
      "project_query",
    );
  });

export const recordIncomeInputSchema = z
  .object({
    amount: moneySchema,
    currency: currencySchema,
    date: isoDateSchema,
    status: z.enum(["paid", "pending"]).optional(),
    period: z
      .string()
      .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, "period must use YYYY-MM")
      .describe("Month the income belongs to, YYYY-MM. Defaults to the month of date.")
      .optional(),
    account_id: uuidSchema.optional(),
    account_query: z.string().trim().min(1).max(120).optional(),
    project_id: uuidSchema.optional(),
    project_query: z.string().trim().min(1).max(160).optional(),
    client_name: z.string().trim().min(1).max(200).optional(),
    payment_method: z.string().trim().min(1).max(50).optional(),
    invoice_number: z.string().trim().min(1).max(100).optional(),
    notes: z.string().trim().max(2_000).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .strict()
  .superRefine((value, context) => {
    requireExactlyOne(
      context,
      value.account_id,
      value.account_query,
      "account_id",
      "account_query",
    );
    rejectBoth(
      context,
      value.project_id,
      value.project_query,
      "project_id",
      "project_query",
    );
    // La contabilidad imputa cada cobro a un proyecto o a un cliente suelto.
    const hasProject = Boolean(value.project_id ?? value.project_query);
    if (hasProject === Boolean(value.client_name)) {
      context.addIssue({
        code: "custom",
        message:
          "Supply a project selector or client_name, not both and not neither",
        path: ["client_name"],
      });
    }
  });

// Receptor fiscal de la factura. Consumidor final puede ir sin documento; toda
// otra condición de IVA exige el CUIT. El nombre solo queda en el sistema.
const invoiceReceiverSchema = z
  .object({
    condition: z.enum([
      "consumidor_final",
      "responsable_inscripto",
      "monotributo",
      "exento",
      "no_alcanzado",
    ]),
    doc_type: z.enum(["cuit", "dni"]).optional(),
    doc_number: z
      .string()
      .trim()
      .regex(/^[0-9-. ]{7,20}$/, "doc_number must contain only digits")
      .optional(),
    name: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Boolean(value.doc_type) !== Boolean(value.doc_number)) {
      context.addIssue({
        code: "custom",
        message: "doc_type and doc_number go together",
        path: ["doc_number"],
      });
    }
    if (value.condition !== "consumidor_final" && value.doc_type !== "cuit") {
      context.addIssue({
        code: "custom",
        message: "A receiver other than consumidor_final requires a CUIT",
        path: ["doc_type"],
      });
    }
  });

export const issueInvoiceInputSchema = z
  .object({
    payment_id: uuidSchema,
    receiver: invoiceReceiverSchema,
    // Detalle impreso en la factura (Producto / Servicio); no viaja a ARCA.
    description: z.string().trim().min(1).max(500).optional(),
    voucher_date: isoDateSchema.optional(),
    service_from: isoDateSchema.optional(),
    service_to: isoDateSchema.optional(),
    payment_due_date: isoDateSchema.optional(),
  })
  .strict();

// Nota de crédito sobre una factura emitida por el sistema. total anula la
// factura entera; partial acredita amount (pesos con dos decimales).
export const issueCreditNoteInputSchema = z
  .object({
    invoice_id: uuidSchema,
    mode: z.enum(["total", "partial"]),
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,10}(\.\d{1,2})?$/, "amount must be pesos like 1500.50")
      .refine((value) => Number(value) > 0, "amount must be greater than zero")
      .describe("Pesos to credit, greater than zero, like 1500.50. Only for mode partial.")
      .optional(),
    description: z.string().trim().min(1).max(500),
    voucher_date: isoDateSchema.optional(),
    // Opcional en el esquema solo para no cortar a los agentes que ya tienen
    // cargada la versión anterior; la base frena sus repeticiones dudosas.
    idempotency_key: idempotencyKeySchema
      .describe(
        "Always send it: one new UUID per credit note, reused unchanged on every retry of that same note.",
      )
      .optional(),
    confirm_repeat: z
      .boolean()
      .describe(
        "true only after possible_duplicate_credit_note, when the user confirmed a second note for the same amount. Needs a new idempotency_key.",
      )
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.confirm_repeat && !value.idempotency_key) {
      context.addIssue({
        code: "custom",
        message: "confirm_repeat needs a new idempotency_key",
        path: ["idempotency_key"],
      });
    }
    if ((value.mode === "partial") !== Boolean(value.amount)) {
      context.addIssue({
        code: "custom",
        message: "amount is required for a partial note and not allowed for a total one",
        path: ["amount"],
      });
    }
  });

export const recordTransferInputSchema = z
  .object({
    amount: moneySchema,
    date: isoDateSchema,
    from_account_id: uuidSchema.optional(),
    from_account_query: z.string().trim().min(1).max(120).optional(),
    to_account_id: uuidSchema.optional(),
    to_account_query: z.string().trim().min(1).max(120).optional(),
    exchange_rate: exchangeRateSchema.optional(),
    commission: feeSchema.optional(),
    tax: feeSchema.optional(),
    notes: z.string().trim().max(2_000).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .strict()
  .superRefine((value, context) => {
    requireExactlyOne(
      context,
      value.from_account_id,
      value.from_account_query,
      "from_account_id",
      "from_account_query",
    );
    requireExactlyOne(
      context,
      value.to_account_id,
      value.to_account_query,
      "to_account_id",
      "to_account_query",
    );
    if (
      value.from_account_id &&
      value.from_account_id === value.to_account_id
    ) {
      context.addIssue({
        code: "custom",
        message: "The origin and destination accounts must be different",
        path: ["to_account_id"],
      });
    }
  });

export const listSubscriptionsInputSchema = z
  .object({
    horizon_days: z.number().int().min(1).max(366).default(31),
    buffer_usd: feeSchema.default("5.00"),
    include_inactive: z.boolean().default(false),
  })
  .strict();

const subscriptionStatusSchema = z.enum(["active", "paused", "cancelled"]);
const subscriptionPaidBySchema = z.enum(["quepia", "partner"]);

export const saveSubscriptionInputSchema = z
  .object({
    subscription_id: uuidSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    amount: moneySchema.optional(),
    currency: currencySchema.optional(),
    billing_cycle: z.enum(["monthly", "yearly"]).optional(),
    next_charge_date: isoDateSchema.optional(),
    account_id: uuidSchema.optional(),
    account_query: z.string().trim().min(1).max(120).optional(),
    category_id: uuidSchema.optional(),
    category_query: z.string().trim().min(1).max(120).optional(),
    status: subscriptionStatusSchema.optional(),
    paid_by: subscriptionPaidBySchema.optional(),
    notes: z.string().trim().max(2_000).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBoth(context, value.account_id, value.account_query, "account_id", "account_query");
    rejectBoth(context, value.category_id, value.category_query, "category_id", "category_query");
    if (
      !value.subscription_id &&
      (!value.name || !value.amount || !value.currency || !value.next_charge_date)
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A new subscription needs name, amount, currency and next_charge_date; pass subscription_id to update one",
        path: ["subscription_id"],
      });
    }
  });

export const confirmSubscriptionChargeInputSchema = z
  .object({
    subscription_id: uuidSchema,
    date: isoDateSchema,
    amount: moneySchema.optional(),
    period: isoDateSchema
      .describe(
        "Billing date being paid, YYYY-MM-DD, exactly as next_charge_date shows it (not a YYYY-MM month).",
      )
      .optional(),
    account_id: uuidSchema.optional(),
    account_query: z.string().trim().min(1).max(120).optional(),
    update_subscription_amount: z.boolean().optional(),
    notes: z.string().trim().max(2_000).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .strict()
  .superRefine((value, context) => {
    rejectBoth(context, value.account_id, value.account_query, "account_id", "account_query");
  });

export const voidOperationInputSchema = z
  .object({
    operation_id: uuidSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const markIncomePaidInputSchema = z
  .object({
    payment_id: uuidSchema.describe("From accounting_list_incomes."),
    date: isoDateSchema.describe("Day the money was received; not in the future."),
    account_id: uuidSchema.optional(),
    account_query: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .describe("Only when the money entered an account other than the one already set.")
      .optional(),
    payment_method: z.string().trim().min(1).max(50).optional(),
    idempotency_key: idempotencyKeySchema,
  })
  .strict()
  .superRefine((value, context) => {
    rejectBoth(
      context,
      value.account_id,
      value.account_query,
      "account_id",
      "account_query",
    );
  });

export const voidAccountingOperationInputSchema = z
  .object({
    operation_id: uuidSchema,
    reason: z.string().trim().min(1).max(500).optional(),
    confirm_edited: z
      .boolean()
      .describe(
        "true only after record_edited_after, when the user saw the later edits and still wants the record deleted.",
      )
      .optional(),
  })
  .strict();

export const listRecentOperationsInputSchema = z
  .object({
    hours: z.number().int().min(1).max(720).default(24),
    limit: z.number().int().min(1).max(200).default(50),
    include_voided: z.boolean().default(true),
  })
  .strict();

// --------------------------------------------------------------------------
// Tareas
// --------------------------------------------------------------------------

export const TASK_BATCH_MAX = 50;
export const TASK_SUBTASK_BATCH_MAX = 50;
export const TASK_LINK_BATCH_MAX = 20;
export const TASK_DEPENDENCY_MAX = 20;

const selectorTextSchema = z.string().trim().min(1).max(200);
const taskTitleSchema = z.string().trim().min(1).max(300);
const prioritySchema = z.enum(["P1", "P2", "P3", "P4"]);
// Una fecha sola se ancla al mediodia del dia, que es la convencion de la
// tabla; un instante ISO se respeta tal cual.
const deadlineSchema = z.union([isoDateSchema, z.iso.datetime({ offset: true })]);
const taskDateSchema = deadlineSchema.describe(
  "A date without time means 12:00 in the project's timezone.",
);
const taskTypeSchema = z.enum([
  "diseno",
  "copy",
  "video",
  "reel",
  "story",
  "strategy",
  "revision",
  "otro",
]);

// Compara instantes. Con una fecha sola de un lado y una hora del otro decide
// la base, que conoce la zona del proyecto.
function isRangeReversed(from?: string, to?: string): boolean {
  if (!from || !to) return false;
  if (from.includes("T") !== to.includes("T")) return false;
  return Date.parse(from) > Date.parse(to);
}

// null quita el responsable: junto con un nombre se contradicen.
function rejectClearAndSetAssignee(
  context: z.RefinementCtx,
  value: { assignee_id?: string | null | undefined; assignee_query?: string | undefined },
): void {
  if (value.assignee_id === null && value.assignee_query !== undefined) {
    context.addIssue({
      code: "custom",
      message:
        "Supply assignee_id null to clear the assignee or assignee_query to set one, not both",
      path: ["assignee_id"],
    });
  }
}
const labelsSchema = z.array(z.string().trim().min(1).max(60)).max(10);
const estimatedHoursSchema = z.number().min(0).max(9_999.9);
const linkUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(2048)
  .regex(
    /^https?:\/\/[^\s/@]+(\/[^\s]*)?$/,
    "url must be an http(s) address without embedded credentials",
  );

function rejectBothSelectors(
  context: z.RefinementCtx,
  value: Record<string, unknown>,
  idKey: string,
  queryKey: string,
): void {
  rejectBoth(context, value[idKey], value[queryKey], idKey, queryKey);
}

function requireOneSelector(
  context: z.RefinementCtx,
  value: Record<string, unknown>,
  idKey: string,
  queryKey: string,
): void {
  requireExactlyOne(context, value[idKey], value[queryKey], idKey, queryKey);
}

export const listProjectsInputSchema = z
  .object({
    query: selectorTextSchema.optional(),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict();

export const getProjectIntelligenceInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    include_sources: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "project_id", "project_query");
  });

export const listColumnsInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "project_id", "project_query");
  });

export const listMembersInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
  });

export const searchTasksInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
    completed: z.boolean().optional(),
    priority: prioritySchema.optional(),
    deadline_from: deadlineSchema.optional(),
    deadline_to: deadlineSchema.optional(),
    planned_publish_from: deadlineSchema.optional(),
    planned_publish_to: deadlineSchema.optional(),
    unassigned: z.boolean().optional().describe("true keeps only cards without an assignee."),
    include_description: z
      .boolean()
      .optional()
      .describe("Descriptions come cut to 240 characters unless this is true."),
    query: selectorTextSchema.optional(),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
    rejectBothSelectors(context, value, "column_id", "column_query");
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    if (value.unassigned && (value.assignee_id || value.assignee_query)) {
      context.addIssue({
        code: "custom",
        message: "Supply unassigned or an assignee selector, not both",
        path: ["unassigned"],
      });
    }
    if (isRangeReversed(value.deadline_from, value.deadline_to)) {
      context.addIssue({
        code: "custom",
        message: "deadline_from must not be after deadline_to",
        path: ["deadline_from"],
      });
    }
    if (isRangeReversed(value.planned_publish_from, value.planned_publish_to)) {
      context.addIssue({
        code: "custom",
        message: "planned_publish_from must not be after planned_publish_to",
        path: ["planned_publish_from"],
      });
    }
  });

export const getTaskInputSchema = z
  .object({
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
    rejectBothSelectors(context, value, "project_id", "project_query");
  });

// Exact image copy lives in task.type_metadata.story, shared with the story editor.
export const taskStoryInputSchema = z.object({
  request: z.string().trim().max(4000).optional().describe("Creative direction and objective; not image copy"),
  headline: z.string().trim().max(120).optional().describe("Exact main headline printed in the image"),
  cta: z.string().trim().max(70).optional().describe("Exact call to action printed in the image"),
  kicker: z.string().trim().max(60).optional(),
  supportingText: z.string().trim().max(180).optional().describe("Exact secondary text printed in the image"),
  rules: z.string().trim().max(3000).optional(),
  format: z.enum(["story", "portrait", "square"]).optional(),
  backgroundSource: z.enum(["bank", "ai"]).optional(),
  referenceAssetIds: z.array(uuidSchema).max(4).optional(),
  referenceDriveFileIds: z.array(z.string().regex(/^[a-zA-Z0-9_-]{10,200}$/)).max(4).optional(),
  includeLogo: z.boolean().optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Supply at least one story field");

export const createTaskInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
    title: taskTitleSchema,
    description: z.string().trim().max(5_000).optional(),
    social_copy: z.string().trim().max(5_000).optional(),
    story: taskStoryInputSchema.optional(),
    task_type: taskTypeSchema.optional(),
    priority: prioritySchema.optional(),
    deadline: taskDateSchema.optional(),
    planned_publish_at: taskDateSchema.optional(),
    labels: labelsSchema.optional(),
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
    estimated_hours: estimatedHoursSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "project_id", "project_query");
    rejectBothSelectors(context, value, "column_id", "column_query");
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
  });

const batchTaskSchema = z
  .object({
    title: taskTitleSchema,
    description: z.string().trim().max(5_000).optional(),
    social_copy: z.string().trim().max(5_000).optional(),
    story: taskStoryInputSchema.optional(),
    task_type: taskTypeSchema.optional(),
    priority: prioritySchema.optional(),
    deadline: taskDateSchema.optional(),
    planned_publish_at: taskDateSchema.optional(),
    labels: labelsSchema.optional(),
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    rejectBothSelectors(context, value, "column_id", "column_query");
  });

export const createTasksBatchInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
    tasks: z.array(batchTaskSchema).min(1).max(TASK_BATCH_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "project_id", "project_query");
    rejectBothSelectors(context, value, "column_id", "column_query");
  });

export const updateTaskInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    title: taskTitleSchema.optional(),
    // null limpia el campo; omitirlo lo deja como esta.
    description: z.string().trim().max(5_000).nullable().optional(),
    social_copy: z.string().trim().max(5_000).nullable().optional(),
    story: taskStoryInputSchema.optional(),
    task_type: taskTypeSchema.nullable().optional(),
    priority: prioritySchema.optional(),
    deadline: taskDateSchema.nullable().optional(),
    planned_publish_at: taskDateSchema.nullable().optional(),
    labels: labelsSchema.optional(),
    assignee_id: uuidSchema.nullable().optional(),
    assignee_query: selectorTextSchema.optional(),
    estimated_hours: estimatedHoursSchema.nullable().optional(),
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
    completed: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
    rejectBothSelectors(context, value, "project_id", "project_query");
    rejectClearAndSetAssignee(context, value);
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    rejectBothSelectors(context, value, "column_id", "column_query");

    const changesTask = [
      "title",
      "description",
      "social_copy",
      "story",
      "task_type",
      "priority",
      "deadline",
      "planned_publish_at",
      "labels",
      "assignee_id",
      "assignee_query",
      "estimated_hours",
      "column_id",
      "column_query",
      "completed",
    ].some((key) => key in value);
    if (!changesTask) {
      context.addIssue({
        code: "custom",
        message: "Supply at least one field to change",
        path: ["title"],
      });
    }
  });

const subtaskSchema = z
  .object({
    title: taskTitleSchema,
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
  });

export const addSubtasksInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    subtasks: z.array(subtaskSchema).min(1).max(TASK_SUBTASK_BATCH_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
  });

export const updateSubtaskInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    subtask_id: uuidSchema,
    title: taskTitleSchema.optional(),
    completed: z.boolean().optional(),
    assignee_id: uuidSchema.nullable().optional(),
    assignee_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectClearAndSetAssignee(context, value);
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    const changesSubtask = [
      "title",
      "completed",
      "assignee_id",
      "assignee_query",
    ].some((key) => key in value);
    if (!changesSubtask) {
      context.addIssue({
        code: "custom",
        message: "Supply at least one field to change",
        path: ["title"],
      });
    }
  });

export const setDependenciesInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    depends_on_task_ids: z.array(uuidSchema).max(TASK_DEPENDENCY_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
  });

const taskLinkSchema = z
  .object({
    url: linkUrlSchema,
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const addLinksInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    links: z.array(taskLinkSchema).min(1).max(TASK_LINK_BATCH_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
  });

export const createColumnInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    name: z.string().trim().min(1).max(120),
    wip_limit: z.number().int().min(1).max(999).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "project_id", "project_query");
  });

export const createProjectInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2_000).optional(),
    parent_project_id: uuidSchema.optional(),
    parent_project_query: selectorTextSchema.optional(),
    columns: z.array(z.string().trim().min(1).max(120)).min(1).max(12).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(
      context,
      value,
      "parent_project_id",
      "parent_project_query",
    );
  });

export const postTaskUpdateInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    message: z.string().trim().min(1).max(2_000),
    notify: z.boolean().optional(),
    recipient_id: uuidSchema.optional(),
    recipient_query: selectorTextSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
    rejectBothSelectors(context, value, "recipient_id", "recipient_query");
  });

// ---------------------------------------------------------------------------
// Analítica social (solo lectura). Mismos parámetros que la capa semántica de
// Quepia; la base vuelve a validar pertenencia de IDs y rechaza claves extra.
// ---------------------------------------------------------------------------

const socialScopeShape = {
  client_ids: z.array(uuidSchema).max(50).optional(),
  project_ids: z.array(uuidSchema).max(50).optional(),
  account_ids: z.array(uuidSchema).max(100).optional(),
  platforms: z.array(z.string().regex(/^[a-z]{2,20}$/)).max(20).optional(),
  formats: z.array(z.enum(["reel", "image", "carousel", "video", "story", "text", "unknown"])).max(7).optional(),
  origins: z.array(z.enum(["quepia", "zernio_api", "external"])).max(3).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  timezone: z.string().min(3).max(64).optional(),
  project_mode: z.enum(["attributed", "accounts"]).optional(),
};

export const socialNoInputSchema = z.object({}).strict();
export const socialScopeInputSchema = z.object(socialScopeShape).strict();
export const socialTimeseriesInputSchema = z
  .object({
    ...socialScopeShape,
    metric: z.enum(["followers", "posts_published", "views", "reach", "likes", "comments", "shares", "saves"]).default("followers"),
    granularity: z.enum(["day", "week", "month"]).default("day"),
    attribution: z.enum(["publish", "received"]).default("publish"),
  })
  .strict();
export const socialComparePeriodsInputSchema = z
  .object({ ...socialScopeShape, compare_from: isoDateSchema.optional(), compare_to: isoDateSchema.optional() })
  .strict()
  .superRefine((value, context) => {
    if ((value.compare_from === undefined) !== (value.compare_to === undefined)) {
      context.addIssue({
        code: "custom",
        message: "compare_from and compare_to must be sent together",
        path: [value.compare_from === undefined ? "compare_from" : "compare_to"],
      });
    }
  });
export const socialRankPostsInputSchema = z
  .object({
    ...socialScopeShape,
    metric: z.enum(["views", "reach", "likes", "comments", "shares", "saves", "interactions", "engagement_rate_reach",
      "ig_reels_avg_watch_time", "ig_reels_total_watch_time"]).default("views"),
    age_days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14), z.literal(30)]).optional(),
    limit: z.number().int().min(1).max(50).default(10),
    order: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export const socialCompareFormatsInputSchema = z
  .object({
    ...socialScopeShape,
    metric: z.enum(["views", "reach", "likes", "comments", "shares", "saves"]).default("views"),
    age_days: z.union([z.literal(1), z.literal(3), z.literal(7), z.literal(14), z.literal(30)]).optional(),
  })
  .strict();
export const socialPostPerformanceInputSchema = z
  .object({ ...socialScopeShape, post_id: uuidSchema })
  .strict();

// ---------------------------------------------------------------------------
// Publicación social vía Zernio. La web vuelve a validar todo, resuelve el
// perfil Zernio del cliente por proyecto y exige administrador global.
// ---------------------------------------------------------------------------

export const SOCIAL_PUBLICATION_STATUSES = [
  "preparing",
  "draft",
  "scheduled",
  "publishing",
  "published",
  "partial",
  "failed",
  "cancelled",
] as const;

const offsetDateTimeSchema = z.iso.datetime({ offset: true });

export const socialPublishTargetsInputSchema = z
  .object({
    project_id: uuidSchema.describe("Project of the client, from tasks_list_projects."),
    task_id: uuidSchema
      .optional()
      .describe("Card whose assets, copy and type should also be returned."),
  })
  .strict();

export const socialListPublicationsInputSchema = z
  .object({
    project_id: uuidSchema,
    task_id: uuidSchema.optional(),
    publication_id: uuidSchema.optional(),
    statuses: z.array(z.enum(SOCIAL_PUBLICATION_STATUSES)).max(8).optional(),
    from: offsetDateTimeSchema
      .optional()
      .describe("Only publications scheduled at or after this instant."),
    to: offsetDateTimeSchema.optional(),
    limit: z.number().int().min(1).max(50).default(25),
  })
  .strict();

export const socialCreateMediaUploadInputSchema = z
  .object({
    task_id: uuidSchema,
    filename: z.string().min(1).max(200),
    content_type: z.enum([
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "video/x-m4v",
      "image/jpeg",
      "image/png",
      "image/webp",
    ]).describe("Instagram only takes MP4 or MOV video: a WEBM or M4V is refused as a reel and cannot be published there."),
    size_bytes: z
      .number()
      .int()
      .positive()
      .max(250 * 1024 * 1024),
  })
  .strict();

export const socialCreateUploadLinkInputSchema = z
  .object({
    task_ids: z
      .array(uuidSchema)
      .min(1)
      .max(20)
      .describe("Cards the user will upload files to, e.g. the five story cards of a week."),
  })
  .strict();

const mediaItemSchema = z
  .object({
    source_url: z
      .url({ protocol: /^https$/ })
      .max(2048)
      .optional()
      .describe("Public https URL of a finished video or image (for example an AI generation result)."),
    upload_path: z
      .string()
      .min(1)
      .max(512)
      .optional()
      .describe("upload_path returned by social_create_media_upload after the PUT succeeded."),
    name: z.string().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (Boolean(value.source_url) === Boolean(value.upload_path)) {
      context.addIssue({
        code: "custom",
        message: "Send exactly one of source_url or upload_path",
      });
    }
  });

export const socialAttachMediaInputSchema = z
  .object({
    task_id: uuidSchema,
    asset_type: z
      .enum(["single", "reel", "carousel"])
      .optional()
      .describe("Defaults to reel for one video, single for one image and carousel for several files. A reel must be MP4 or MOV."),
    name: z.string().min(1).max(120).optional(),
    items: z.array(mediaItemSchema).min(1).max(10),
  })
  .strict();

export const socialRemoveMediaInputSchema = z
  .object({ task_id: uuidSchema, asset_id: uuidSchema })
  .strict();

const instagramPublishOptionsSchema = z
  .object({
    publication_type: z.enum(["feed", "story"]).optional(),
    share_to_feed: z.boolean().optional(),
    comments_enabled: z.boolean().optional(),
    is_ai_generated: z
      .boolean()
      .optional()
      .describe("Set true when the media was generated with AI."),
    first_comment: z
      .string()
      .max(2200)
      .optional()
      .describe("Posted by Instagram right after publishing. Works on feed posts, carousels and reels. Stories do not support it: the call is refused before publishing."),
    collaborators: z.array(z.string().regex(/^@?[A-Za-z0-9._]{1,30}$/)).max(3).optional(),
    location_id: z.string().regex(/^\d{1,40}$/).optional(),
    audio_name: z.string().max(100).optional(),
    trial_reel: z.boolean().optional(),
  })
  .strict();

export const socialPublishTaskInputSchema = z
  .object({
    task_id: uuidSchema,
    publication_id: uuidSchema
      .optional()
      .describe("Edit this existing draft or scheduled publication instead of creating one."),
    idempotency_key: idempotencyKeySchema.describe("Fresh UUID per publication. Repeating it with the same request returns that publication; with different content, accounts, time, files or options it is refused as a conflict, and so is repeating a request that failed or was cancelled."),
    mode: z
      .enum(["draft", "schedule", "now"])
      .describe("draft leaves it in Zernio for review, schedule hands it to Zernio for the given time, now publishes immediately."),
    scheduled_for: offsetDateTimeSchema
      .optional()
      .describe("Required for schedule. ISO 8601 with offset, e.g. 2026-11-25T19:30:00-03:00 (Buenos Aires)."),
    content: z.string().max(10_000).describe("Final caption/copy exactly as it will be published."),
    account_ids: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(20)
      .describe("account_id values from social_list_publish_targets for this project."),
    asset_ids: z.array(uuidSchema).max(20).default([]),
    save_copy_to_task: z.boolean().default(true),
    approve_assets: z
      .boolean()
      .optional()
      .describe("Set true when the user confirmed these are the final pieces: marks the selected assets as approved so a story can be scheduled or published without opening the panel. Assets with changes requested are refused."),
    instagram: instagramPublishOptionsSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.mode === "schedule" && !value.scheduled_for) {
      context.addIssue({
        code: "custom",
        path: ["scheduled_for"],
        message: "scheduled_for is required when mode is schedule",
      });
    }
    if (value.mode !== "schedule" && value.scheduled_for) {
      context.addIssue({
        code: "custom",
        path: ["scheduled_for"],
        message: "scheduled_for is only accepted when mode is schedule",
      });
    }
    if (!value.content.trim() && value.asset_ids.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["content"],
        message: "A publication needs copy or at least one asset",
      });
    }
  });

export const socialPublicationActionInputSchema = z
  .object({ publication_id: uuidSchema })
  .strict();

// --------------------------------------------------------------------------
// Editorial calendar, publication verification, alerts & batch Kanban updates
// --------------------------------------------------------------------------

const editorialStatusFilterSchema = z.enum([
  "unscheduled",
  "scheduled",
  "published",
  "partial",
  "failed",
  "unverifiable",
  "needs_intervention",
]);

const editorialDateScopeSchema = z.enum([
  "publication",
  "planned_publish",
  "confirmed_scheduled",
  "actual_published",
  "internal_due",
  "any",
]);

const editorialEventTypeSchema = z.enum([
  "publication_confirmed",
  "publication_failed",
  "schedule_changed",
  "upcoming_missing_requirements",
]);

function validateEditorialRange(
  context: z.RefinementCtx,
  fromValue: string | undefined,
  toValue: string | undefined,
): void {
  if (!fromValue || !toValue) return;
  const bothDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(fromValue) && /^\d{4}-\d{2}-\d{2}$/.test(toValue);
  if (bothDateOnly) {
    if (fromValue > toValue) {
      context.addIssue({
        code: "custom",
        message: "date_from must not be after date_to",
        path: ["date_from"],
      });
    }
    return;
  }
  const bothInstants = fromValue.includes("T") && toValue.includes("T");
  if (bothInstants && Date.parse(fromValue) > Date.parse(toValue)) {
    context.addIssue({
      code: "custom",
      message: "date_from must not be after date_to",
      path: ["date_from"],
    });
  }
}

export const editorialGetCalendarInputSchema = z
  .object({
    date_from: deadlineSchema.optional(),
    date_to: deadlineSchema.optional(),
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    platform: z.string().trim().min(1).max(40).optional(),
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
    status: editorialStatusFilterSchema.optional(),
    date_scope: editorialDateScopeSchema.default("publication"),
    include_completed: z.boolean().default(true),
    include_suggestions: z.boolean().default(false),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    validateEditorialRange(context, value.date_from, value.date_to);
  });

export const editorialListUndatedInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    platform: z.string().trim().min(1).max(40).optional(),
    assignee_id: uuidSchema.optional(),
    assignee_query: selectorTextSchema.optional(),
    include_with_internal_deadline: z.boolean().default(true),
    include_completed: z.boolean().default(false),
    include_excluded: z.boolean().default(false),
    page_size: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
  });

export const editorialGetTaskPublicationsInputSchema = z
  .object({
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    include_suggestions: z.boolean().default(true),
    include_history: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
    rejectBothSelectors(context, value, "project_id", "project_query");
  });

export const editorialListEventsInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    task_id: uuidSchema.optional(),
    event_types: z.array(editorialEventTypeSchema).min(1).max(10).optional(),
    date_from: deadlineSchema.optional(),
    date_to: deadlineSchema.optional(),
    include_live_upcoming: z.boolean().default(true),
    lookahead_hours: z.number().int().min(1).max(168).default(24),
    limit: z.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
    validateEditorialRange(context, value.date_from, value.date_to);
  });

export const editorialLinkPublicationInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    task_id: uuidSchema.optional(),
    task_query: selectorTextSchema.optional(),
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    mode: z.enum(["link_provider_record", "declare_expected_target"]).optional(),
    publication_id: uuidSchema.optional(),
    social_post_id: uuidSchema.optional(),
    account_id: uuidSchema.optional(),
    replication_mode: z.enum(["zernio", "external_manual", "meta_native_crosspost"]).optional(),
    planned_publish_at: deadlineSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    requireOneSelector(context, value, "task_id", "task_query");
    rejectBothSelectors(context, value, "project_id", "project_query");
    const effectiveMode =
      value.mode
      ?? (value.account_id && !value.publication_id && !value.social_post_id
        ? "declare_expected_target"
        : "link_provider_record");
    if (effectiveMode === "link_provider_record") {
      if (Boolean(value.publication_id) === Boolean(value.social_post_id)) {
        context.addIssue({
          code: "custom",
          message: "In link_provider_record mode, provide exactly one of publication_id or social_post_id",
          path: ["publication_id"],
        });
      }
    } else if (!value.account_id) {
      context.addIssue({
        code: "custom",
        message: "account_id is required in declare_expected_target mode",
        path: ["account_id"],
      });
    }
  });

const batchTaskChangesSchema = z
  .object({
    column_id: uuidSchema.optional(),
    column_query: selectorTextSchema.optional(),
    assignee_id: uuidSchema.nullable().optional(),
    assignee_query: selectorTextSchema.optional(),
    deadline: taskDateSchema.nullable().optional(),
    planned_publish_at: taskDateSchema.nullable().optional(),
    priority: prioritySchema.optional(),
    completed: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "column_id", "column_query");
    rejectClearAndSetAssignee(context, value);
    rejectBothSelectors(context, value, "assignee_id", "assignee_query");
    if (Object.keys(value).length === 0) {
      context.addIssue({
        code: "custom",
        message: "Supply at least one field to change in operation changes",
      });
    }
  });

const batchUpdateOperationSchema = z
  .object({
    task_id: uuidSchema,
    changes: batchTaskChangesSchema,
  })
  .strict();

function validateUniqueOperationTasks(
  context: z.RefinementCtx,
  operations: ReadonlyArray<{ task_id: string }>,
): void {
  const seen = new Set<string>();
  operations.forEach((op, index) => {
    if (seen.has(op.task_id)) {
      context.addIssue({
        code: "custom",
        message: "Duplicate task_id in operations array",
        path: ["operations", index, "task_id"],
      });
    }
    seen.add(op.task_id);
  });
}

export const tasksPreviewBatchUpdateInputSchema = z
  .object({
    project_id: uuidSchema.optional(),
    project_query: selectorTextSchema.optional(),
    operations: z.array(batchUpdateOperationSchema).min(1).max(TASK_BATCH_MAX),
  })
  .strict()
  .superRefine((value, context) => {
    rejectBothSelectors(context, value, "project_id", "project_query");
    validateUniqueOperationTasks(context, value.operations);
  });

export const tasksApplyBatchUpdateInputSchema = z
  .object({
    idempotency_key: idempotencyKeySchema,
    preview_token: z.string().trim().min(20).max(40_000),
    operations: z.array(batchUpdateOperationSchema).min(1).max(TASK_BATCH_MAX),
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    validateUniqueOperationTasks(context, value.operations);
  });
