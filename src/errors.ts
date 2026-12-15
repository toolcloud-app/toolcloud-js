import type { Task } from './types.js';

/** Base class for every error the SDK throws. */
export class ToolCloudError extends Error {
  readonly status?: number;
  readonly errorCode?: string;
  readonly body?: unknown;

  constructor(message: string, opts: { status?: number; errorCode?: string; body?: unknown } = {}) {
    super(message);
    this.name = new.target.name;
    this.status = opts.status;
    this.errorCode = opts.errorCode;
    this.body = opts.body;
  }
}

/** 401: missing or invalid API key. */
export class AuthError extends ToolCloudError {}
/** 402: not enough credits; nothing was charged. */
export class InsufficientCreditsError extends ToolCloudError {}
/** 404: unknown tool, or a task/download that isn't yours. */
export class NotFoundError extends ToolCloudError {}
/** 400/413: bad params, missing input, unsupported or too-large file. */
export class ValidationError extends ToolCloudError {}
/** 429: rate limited. `retryAfter` is in seconds. */
export class RateLimitError extends ToolCloudError {
  readonly retryAfter?: number;
  constructor(message: string, opts: { status?: number; errorCode?: string; body?: unknown; retryAfter?: number }) {
    super(message, opts);
    this.retryAfter = opts.retryAfter;
  }
}
/** 5xx. */
export class ServerError extends ToolCloudError {}
/** The job ran but failed or was cancelled. */
export class ToolError extends ToolCloudError {
  readonly task: Task;
  constructor(message: string, task: Task) {
    super(message);
    this.task = task;
  }
}
/** The job didn't finish within the wait timeout. It may still complete; poll `task.id` later. */
export class TaskTimeoutError extends ToolCloudError {
  readonly task: Task;
  constructor(message: string, task: Task) {
    super(message);
    this.task = task;
  }
}

/** Build the right error subclass for a failed HTTP response. */
export function errorFromResponse(status: number, body: unknown, retryAfterHeader: string | null): ToolCloudError {
  const data = (body && typeof body === 'object' ? body : {}) as { error?: string; error_code?: string };
  const message = data.error || `HTTP ${status}`;
  const opts = { status, errorCode: data.error_code, body };
  if (status === 401 || status === 403) return new AuthError(message, opts);
  if (status === 402) return new InsufficientCreditsError(message, opts);
  if (status === 404) return new NotFoundError(message, opts);
  if (status === 429) {
    const seconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    return new RateLimitError(message, { ...opts, retryAfter: Number.isFinite(seconds) ? seconds : undefined });
  }
  if (status === 400 || status === 413 || status === 422) return new ValidationError(message, opts);
  if (status >= 500) return new ServerError(message, opts);
  return new ToolCloudError(message, opts);
}
