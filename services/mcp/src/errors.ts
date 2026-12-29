import { randomUUID } from "node:crypto";

export interface HttpErrorOptions {
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export class HttpError extends Error {
  // Une lo que ve la persona con la línea exacta del registro del servidor.
  readonly traceId: string = newTraceId();
  readonly details: Record<string, unknown> | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    options: HttpErrorOptions = {},
  ) {
    super(message);
    this.name = "HttpError";
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function newTraceId(): string {
  return randomUUID().slice(0, 8);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}
