import {
  AuthError,
  TaskTimeoutError,
  ToolCloudError,
  ToolError,
  ValidationError,
  errorFromResponse,
} from './errors.js';
import type {
  Account,
  ClientOptions,
  FileInput,
  NamedFile,
  ResultInfo,
  RunInput,
  Task,
  Tool,
  WaitOptions,
} from './types.js';

declare const __TC_VERSION__: string | undefined;
export const VERSION: string = typeof __TC_VERSION__ !== 'undefined' ? __TC_VERSION__ : '0.0.0';
const DEFAULT_BASE_URL = 'https://www.tool-cloud.com';
const MAX_RETRY_WAIT_MS = 30_000;

type Json = Record<string, any>;

function env(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name] || undefined;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isNamed(value: unknown): value is NamedFile {
  return !!value && typeof value === 'object' && 'data' in value && 'filename' in value;
}

function toBlob(input: FileInput | NamedFile, fallbackName: string): { blob: Blob; filename: string } {
  const data = isNamed(input) ? input.data : input;
  const named = isNamed(input) ? input.filename : undefined;
  let blob: Blob;
  if (typeof Blob !== 'undefined' && data instanceof Blob) blob = data;
  else if (data instanceof ArrayBuffer) blob = new Blob([data]);
  else if (ArrayBuffer.isView(data)) blob = new Blob([data as unknown as BlobPart]);
  else throw new ValidationError('Unsupported file input: pass a Blob, File, ArrayBuffer or Uint8Array');
  const fileName = (data as { name?: unknown }).name;
  return { blob, filename: named || (typeof fileName === 'string' && fileName) || fallbackName };
}

export function parseTool(raw: Json): Tool {
  return {
    name: raw.name,
    displayName: raw.display_name ?? raw.name,
    description: raw.description ?? '',
    category: raw.category ?? '',
    cost: Number(raw.cost ?? 0),
    supportedFormats: raw.supported_formats ?? [],
    maxFileSize: raw.max_file_size ?? null,
    bulkSupported: !!raw.bulk_supported,
    input: raw.input ?? 'file',
    extraFiles: raw.extra_files ?? [],
    parameters: raw.parameters ?? { type: 'object', properties: {}, required: [] },
    raw,
  };
}

export function parseTask(raw: Json): Task {
  const r = raw.result as Json | null | undefined;
  const result: ResultInfo | null = r
    ? {
        downloadId: r.download_id ?? null,
        filename: r.filename ?? '',
        fileSize: r.file_size ?? null,
        mimeType: r.mime_type ?? null,
        downloadUrl: r.download_url ?? '',
        expiresAt: r.expires_at ?? null,
        text: typeof r.text === 'string' ? r.text : null,
      }
    : null;
  return {
    id: raw.id ?? raw.task_id,
    tool: raw.tool ?? null,
    status: raw.status ?? 'pending',
    progress: Number(raw.progress ?? 0),
    error: raw.error ?? null,
    createdAt: raw.created_at ?? null,
    startedAt: raw.started_at ?? null,
    completedAt: raw.completed_at ?? null,
    etaSeconds: raw.eta_seconds ?? null,
    result,
    raw,
  };
}

/** A finished job's output. Download it with `blob()` / `arrayBuffer()`, or read `text` for text outputs. */
export class Result implements ResultInfo {
  readonly downloadId: number | null;
  readonly filename: string;
  readonly fileSize: number | null;
  readonly mimeType: string | null;
  readonly downloadUrl: string;
  readonly expiresAt: string | null;
  readonly text: string | null;

  constructor(
    readonly task: Task,
    private readonly client: ToolCloud,
  ) {
    const info = task.result!;
    this.downloadId = info.downloadId;
    this.filename = info.filename;
    this.fileSize = info.fileSize;
    this.mimeType = info.mimeType;
    this.downloadUrl = info.downloadUrl;
    this.expiresAt = info.expiresAt;
    this.text = info.text;
  }

  /** Download the output file. */
  async blob(signal?: AbortSignal): Promise<Blob> {
    const response = await this.client.download(this.downloadUrl, signal);
    return response.blob();
  }

  async arrayBuffer(signal?: AbortSignal): Promise<ArrayBuffer> {
    const response = await this.client.download(this.downloadUrl, signal);
    return response.arrayBuffer();
  }
}

/** Client for the Tool Cloud API (https://www.tool-cloud.com/docs/). */
export class ToolCloud {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  readonly tools = {
    /** Search the tool catalog. */
    list: async (opts: { category?: string; query?: string; signal?: AbortSignal } = {}): Promise<Tool[]> => {
      const qs = new URLSearchParams();
      if (opts.category) qs.set('category', opts.category);
      if (opts.query) qs.set('q', opts.query);
      const suffix = qs.toString() ? `?${qs}` : '';
      const data = await this.request('GET', `/api/v1/tools${suffix}`, { signal: opts.signal });
      return (data.tools as Json[]).map(parseTool);
    },
    /** One tool, including the JSON Schema of its params. */
    get: async (name: string, signal?: AbortSignal): Promise<Tool> => {
      const data = await this.request('GET', `/api/v1/tools/${encodeURIComponent(name)}`, { signal });
      return parseTool(data.tool);
    },
  };

  readonly tasks = {
    get: async (id: string, signal?: AbortSignal): Promise<Task> => {
      const data = await this.request('GET', `/api/v1/tasks/${encodeURIComponent(id)}`, { signal });
      return parseTask(data.task);
    },
    /** Poll until the task completes. Throws ToolError if it fails, TaskTimeoutError on timeout. */
    wait: async (id: string, opts: WaitOptions = {}): Promise<Task> => {
      const timeoutMs = opts.timeoutMs ?? 300_000;
      let delay = opts.pollIntervalMs ?? 1000;
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const task = await this.tasks.get(id, opts.signal);
        if (task.status === 'completed') return task;
        if (task.status === 'failed' || task.status === 'cancelled') {
          throw new ToolError(`Task ${task.id} ${task.status}: ${task.error ?? 'unknown error'}`, task);
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new TaskTimeoutError(`Task ${task.id} did not finish within ${timeoutMs} ms`, task);
        await sleep(Math.min(delay, remaining), opts.signal);
        delay = Math.min(delay * 1.5, 5000);
      }
    },
  };

  constructor(opts: ClientOptions = {}) {
    const apiKey = opts.apiKey ?? env('TOOLCLOUD_API_KEY');
    if (!apiKey) throw new AuthError('No API key: pass { apiKey } or set TOOLCLOUD_API_KEY');
    this.apiKey = apiKey;
    this.baseUrl = (opts.baseUrl ?? env('TOOLCLOUD_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.maxRetries = opts.maxRetries ?? 2;
    const f = opts.fetch ?? globalThis.fetch;
    if (!f) throw new ToolCloudError('No fetch implementation available; pass { fetch }');
    this.fetchImpl = f.bind(globalThis);
  }

  /** Submit a job and return immediately with a pending Task. */
  async submit(tool: string, input: RunInput = {}): Promise<Task> {
    const hasUpload = !!(input.file || input.files?.length || (input.extraFiles && Object.keys(input.extraFiles).length));
    const hasUrls = !!(input.fileUrl || input.fileUrls?.length || (input.extraFileUrls && Object.keys(input.extraFileUrls).length));
    if (hasUpload && hasUrls) throw new ValidationError('Pass either uploaded files or file URLs, not both');
    let body: BodyInit;
    let headers: Record<string, string> = {};
    if (hasUpload || (input.text !== undefined && !hasUrls)) {
      const form = new FormData();
      if (input.file) {
        const { blob, filename } = toBlob(input.file, 'file');
        form.append('file', blob, filename);
      }
      (input.files ?? []).forEach((f, i) => {
        const { blob, filename } = toBlob(f, `file${i}`);
        form.append('files', blob, filename);
      });
      for (const [field, f] of Object.entries(input.extraFiles ?? {})) {
        const { blob, filename } = toBlob(f, field);
        form.append(field, blob, filename);
      }
      if (input.text !== undefined) form.append('text', input.text);
      form.append('params', JSON.stringify(input.params ?? {}));
      body = form;
    } else {
      const json: Json = { params: input.params ?? {} };
      if (input.text !== undefined) json.text = input.text;
      if (input.fileUrl) json.file_url = input.fileUrl;
      if (input.fileUrls?.length) json.file_urls = input.fileUrls;
      if (input.extraFileUrls) json.extra_file_urls = input.extraFileUrls;
      body = JSON.stringify(json);
      headers = { 'Content-Type': 'application/json' };
    }
    const data = await this.request('POST', `/api/v1/tools/${encodeURIComponent(tool)}/run`, {
      body,
      headers,
      signal: input.signal,
    });
    return parseTask({ id: data.task_id, tool, status: data.status ?? 'pending', ...data });
  }

  /** Submit a job, wait for it, and return the Result. */
  async run(tool: string, input: RunInput & { timeoutMs?: number; pollIntervalMs?: number } = {}): Promise<Result> {
    const task = await this.submit(tool, input);
    const done = await this.tasks.wait(task.id, {
      timeoutMs: input.timeoutMs,
      pollIntervalMs: input.pollIntervalMs,
      signal: input.signal,
    });
    return new Result(done, this);
  }

  /** Credit balance of the account behind the API key. */
  async account(signal?: AbortSignal): Promise<Account> {
    const data = await this.request('GET', '/api/v1/me', { signal });
    const a = data.account as Json;
    return { username: a.username, credits: Number(a.credits), freeCredits: Number(a.free_credits), raw: a };
  }

  /** Authenticated GET of a result file. */
  async download(url: string, signal?: AbortSignal): Promise<Response> {
    const absolute = /^https?:\/\//.test(url) ? url : `${this.baseUrl}${url}`;
    return this.send('GET', absolute, { signal });
  }

  private async request(
    method: string,
    path: string,
    opts: { body?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal } = {},
  ): Promise<Json> {
    const response = await this.send(method, `${this.baseUrl}${path}`, opts);
    return (await response.json()) as Json;
  }

  /** fetch with auth, timeout, retries and error mapping. Returns only successful responses. */
  private async send(
    method: string,
    url: string,
    opts: { body?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal },
  ): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}`, ...opts.headers };
    if (typeof window === 'undefined') headers['User-Agent'] = `toolcloud-js/${VERSION}`;
    // A POST may have been accepted (and billed) before a 5xx or dropped connection, so only 429 is retried for it.
    const idempotent = method === 'GET';
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const onAbort = () => controller.abort(opts.signal!.reason);
      if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException('Aborted', 'AbortError');
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => controller.abort(new ToolCloudError(`Request timed out after ${this.timeoutMs} ms`)), this.timeoutMs);
      let response: Response;
      try {
        response = await this.fetchImpl(url, { method, headers, body: opts.body, signal: controller.signal });
      } catch (err) {
        if (opts.signal?.aborted) throw opts.signal.reason ?? err;
        if (idempotent && attempt < this.maxRetries) {
          await sleep(500 * 2 ** attempt, opts.signal);
          continue;
        }
        if (err instanceof ToolCloudError) throw err;
        throw new ToolCloudError(`Network error: ${(err as Error)?.message ?? err}`);
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      }
      if (response.ok) return response;
      const retryable = response.status === 429 || (idempotent && [502, 503, 504].includes(response.status));
      if (retryable && attempt < this.maxRetries) {
        const header = Number(response.headers.get('Retry-After'));
        const wait = response.status === 429 && Number.isFinite(header) && header > 0 ? header * 1000 : 500 * 2 ** attempt;
        await response.body?.cancel().catch(() => {});
        await sleep(Math.min(wait, MAX_RETRY_WAIT_MS), opts.signal);
        continue;
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        /* non-JSON error body */
      }
      throw errorFromResponse(response.status, body, response.headers.get('Retry-After'));
    }
  }
}
