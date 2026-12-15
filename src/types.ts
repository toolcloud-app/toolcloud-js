/** A JSON Schema object describing a tool's `params`. */
export interface ParamsSchema {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required: string[];
}

export type InputKind = 'file' | 'files' | 'text' | 'none';

export interface Tool {
  name: string;
  displayName: string;
  description: string;
  category: string;
  cost: number;
  supportedFormats: string[];
  maxFileSize: number | null;
  bulkSupported: boolean;
  /** What the tool takes: one file, two or more files, text, or params only. */
  input: InputKind;
  /** Extra named file inputs, e.g. `["watermark_file"]`. */
  extraFiles: string[];
  parameters: ParamsSchema;
  raw: Record<string, unknown>;
}

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ResultInfo {
  downloadId: number | null;
  filename: string;
  fileSize: number | null;
  mimeType: string | null;
  downloadUrl: string;
  expiresAt: string | null;
  /** Inline output when it is text/JSON and at most 1 MB. */
  text: string | null;
}

export interface Task {
  id: string;
  tool: string | null;
  status: TaskStatus;
  progress: number;
  error: string | null;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  etaSeconds: number | null;
  result: ResultInfo | null;
  raw: Record<string, unknown>;
}

export interface Account {
  username: string;
  credits: number;
  freeCredits: number;
  raw: Record<string, unknown>;
}

/** Anything the SDK can upload. In Node, use `fromPath()` from `@toolcloud/sdk/node` for files on disk. */
export type FileInput = Blob | ArrayBuffer | ArrayBufferView;

export interface NamedFile {
  data: FileInput;
  filename: string;
}

export interface RunInput {
  /** One input file (tools with `input: "file"`, or a text file for text tools). */
  file?: FileInput | NamedFile;
  /** Two or more input files (tools with `input: "files"`). */
  files?: Array<FileInput | NamedFile>;
  /** Input text (tools with `input: "text"`). */
  text?: string;
  /** Public URL the server downloads instead of an upload. */
  fileUrl?: string;
  /** Public URLs for multi-file tools. */
  fileUrls?: string[];
  /** Extra named files, e.g. `{ watermark_file: blob }`. */
  extraFiles?: Record<string, FileInput | NamedFile>;
  /** Extra named files by URL, e.g. `{ watermark_file: "https://..." }`. */
  extraFileUrls?: Record<string, string>;
  /** Tool options; see `tool.parameters`. */
  params?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface WaitOptions {
  /** Give up after this long (default 300 000 ms). */
  timeoutMs?: number;
  /** First poll delay; grows ×1.5 up to 5 s (default 1000 ms). */
  pollIntervalMs?: number;
  signal?: AbortSignal;
}

export interface ClientOptions {
  /** Defaults to the TOOLCLOUD_API_KEY environment variable. */
  apiKey?: string;
  /** Defaults to TOOLCLOUD_BASE_URL, then https://www.tool-cloud.com. */
  baseUrl?: string;
  /** Per-request timeout (default 60 000 ms). */
  timeoutMs?: number;
  /** Retries for 429, 502/503/504 and network errors (default 2). */
  maxRetries?: number;
  /** Custom fetch implementation (defaults to the global fetch). */
  fetch?: typeof fetch;
}
