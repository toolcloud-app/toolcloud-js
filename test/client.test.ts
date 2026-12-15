import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthError,
  InsufficientCreditsError,
  NotFoundError,
  RateLimitError,
  ServerError,
  TaskTimeoutError,
  ToolCloud,
  ToolError,
  ValidationError,
} from '../src/index.js';
import { fromPath, saveResult } from '../src/node.js';

type Call = { url: string; init: RequestInit };

/** A fetch mock that replays queued responses and records every call. */
function mockFetch(...responses: Array<Response | (() => Response) | Error>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const task = (status: string, extra: Record<string, unknown> = {}) =>
  json({ success: true, task: { id: 't1', tool: 'resize', status, progress: 0, error: null, result: null, ...extra } });

const completed = (result: Record<string, unknown> = {}) =>
  task('completed', {
    progress: 100,
    result: {
      download_id: 7,
      filename: 'out.png',
      file_size: 3,
      mime_type: 'image/png',
      download_url: 'https://api.test/media/download/7/',
      expires_at: '2026-10-13T00:00:00Z',
      ...result,
    },
  });

const client = (f: typeof fetch, extra = {}) => new ToolCloud({ apiKey: 'k', baseUrl: 'https://api.test/', fetch: f, ...extra });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('config', () => {
  it('reads the key and base URL from the environment', async () => {
    vi.stubEnv('TOOLCLOUD_API_KEY', 'env-key');
    vi.stubEnv('TOOLCLOUD_BASE_URL', 'https://env.test');
    const { fetch, calls } = mockFetch(json({ success: true, account: { username: 'u', credits: 5, free_credits: 1 } }));
    const tc = new ToolCloud({ fetch });
    expect(await tc.account()).toMatchObject({ username: 'u', credits: 5, freeCredits: 1 });
    expect(calls[0]!.url).toBe('https://env.test/api/v1/me');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer env-key');
  });

  it('throws AuthError without a key', () => {
    vi.stubEnv('TOOLCLOUD_API_KEY', '');
    expect(() => new ToolCloud({ fetch: mockFetch().fetch })).toThrow(AuthError);
  });

  it('defaults to the www host', () => {
    vi.stubEnv('TOOLCLOUD_BASE_URL', '');
    expect(new ToolCloud({ apiKey: 'k', fetch: mockFetch().fetch }).baseUrl).toBe('https://www.tool-cloud.com');
  });
});

describe('tools', () => {
  it('lists with filters and maps to camelCase', async () => {
    const raw = {
      name: 'resize', display_name: 'Resize', description: 'd', category: 'image', cost: 2,
      supported_formats: ['png'], max_file_size: 100, bulk_supported: true, input: 'file',
      parameters: { type: 'object', properties: { width: { type: 'integer' } }, required: [] },
    };
    const { fetch, calls } = mockFetch(json({ success: true, count: 1, tools: [raw] }));
    const [tool] = await client(fetch).tools.list({ category: 'image', query: 'resize' });
    expect(calls[0]!.url).toBe('https://api.test/api/v1/tools?category=image&q=resize');
    expect(tool).toMatchObject({ name: 'resize', displayName: 'Resize', supportedFormats: ['png'], maxFileSize: 100, input: 'file', extraFiles: [] });
    expect(tool!.raw).toEqual(raw);
  });

  it('gets one tool', async () => {
    const { fetch, calls } = mockFetch(json({ success: true, tool: { name: 'count_words', input: 'text' } }));
    expect((await client(fetch).tools.get('count_words')).input).toBe('text');
    expect(calls[0]!.url).toBe('https://api.test/api/v1/tools/count_words');
  });
});

describe('submit', () => {
  it('uploads files as multipart with params as a JSON string', async () => {
    const { fetch, calls } = mockFetch(json({ success: true, task_id: 't1', status: 'pending' }, 202));
    const t = await client(fetch).submit('resize', {
      file: { data: new Uint8Array([1, 2, 3]), filename: 'a.png' },
      extraFiles: { watermark_file: new Blob(['x']) },
      params: { width: 4 },
    });
    expect(t).toMatchObject({ id: 't1', status: 'pending', tool: 'resize' });
    expect(calls[0]!.url).toBe('https://api.test/api/v1/tools/resize/run');
    const form = calls[0]!.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect((form.get('file') as File).name).toBe('a.png');
    expect(form.get('watermark_file')).toBeInstanceOf(Blob);
    expect(form.get('params')).toBe('{"width":4}');
  });

  it('sends several files under "files"', async () => {
    const { fetch, calls } = mockFetch(json({ success: true, task_id: 't1' }, 202));
    await client(fetch).submit('images_to_pdf', { files: [new Blob(['a']), new Blob(['b'])] });
    expect((calls[0]!.init.body as FormData).getAll('files')).toHaveLength(2);
  });

  it('sends text as multipart', async () => {
    const { fetch, calls } = mockFetch(json({ success: true, task_id: 't1' }, 202));
    await client(fetch).submit('count_words', { text: 'one two' });
    expect((calls[0]!.init.body as FormData).get('text')).toBe('one two');
  });

  it('uses a JSON body for params-only jobs and file URLs', async () => {
    const { fetch, calls } = mockFetch(json({ success: true, task_id: 't1' }, 202));
    await client(fetch).submit('resize', { fileUrl: 'https://x.test/a.png', params: { width: 4 } });
    expect((calls[0]!.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ params: { width: 4 }, file_url: 'https://x.test/a.png' });
  });

  it('rejects mixing uploads and URLs', async () => {
    await expect(client(mockFetch().fetch).submit('resize', { file: new Blob(['a']), fileUrl: 'https://x' })).rejects.toThrow(ValidationError);
  });
});

describe('run', () => {
  it('submits, polls until completed and downloads with auth', async () => {
    const { fetch, calls } = mockFetch(
      json({ success: true, task_id: 't1', status: 'pending' }, 202),
      task('pending'),
      task('running', { progress: 50 }),
      completed(),
      new Response(new Uint8Array([9, 8, 7])),
    );
    const result = await client(fetch).run('resize', { file: new Blob(['a']), pollIntervalMs: 1 });
    expect(result).toMatchObject({ filename: 'out.png', mimeType: 'image/png', fileSize: 3, text: null });
    expect(calls.filter((c) => c.url.endsWith('/api/v1/tasks/t1'))).toHaveLength(3);
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]));
    const download = calls[4]!;
    expect(download.url).toBe('https://api.test/media/download/7/');
    expect((download.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
  });

  it('exposes inline text', async () => {
    const { fetch } = mockFetch(json({ success: true, task_id: 't1' }, 202), completed({ text: 'Words: 2', mime_type: 'text/plain' }));
    expect((await client(fetch).run('count_words', { text: 'a b' })).text).toBe('Words: 2');
  });

  it('throws ToolError when the task fails', async () => {
    const { fetch } = mockFetch(json({ success: true, task_id: 't1' }, 202), task('failed', { error: 'boom' }));
    const err = await client(fetch).run('resize', { file: new Blob(['a']) }).catch((e) => e);
    expect(err).toBeInstanceOf(ToolError);
    expect(err.task.error).toBe('boom');
  });

  it('throws TaskTimeoutError when the job takes too long', async () => {
    const { fetch } = mockFetch(json({ success: true, task_id: 't1' }, 202), task('running'), task('running'), task('running'));
    const err = await client(fetch).run('resize', { file: new Blob(['a']), timeoutMs: 5, pollIntervalMs: 3 }).catch((e) => e);
    expect(err).toBeInstanceOf(TaskTimeoutError);
    expect(err.task.id).toBe('t1');
  });

  it('can be aborted while polling', async () => {
    const controller = new AbortController();
    const { fetch } = mockFetch(json({ success: true, task_id: 't1' }, 202), () => {
      controller.abort(new Error('stop'));
      return task('running');
    });
    await expect(client(fetch).run('resize', { file: new Blob(['a']), signal: controller.signal })).rejects.toThrow('stop');
  });
});

describe('errors and retries', () => {
  it.each([
    [400, 'VALIDATION_ERROR', ValidationError],
    [413, 'FILE_TOO_LARGE', ValidationError],
    [401, 'UNAUTHORIZED', AuthError],
    [402, 'INSUFFICIENT_CREDITS', InsufficientCreditsError],
    [404, 'NOT_FOUND', NotFoundError],
    [500, 'INTERNAL_ERROR', ServerError],
  ])('maps HTTP %i to the right error', async (status, code, cls) => {
    const { fetch } = mockFetch(json({ success: false, error: 'nope', error_code: code }, status));
    const err = await client(fetch, { maxRetries: 0 }).tools.get('x').catch((e) => e);
    expect(err).toBeInstanceOf(cls);
    expect(err).toMatchObject({ status, errorCode: code, message: 'nope' });
  });

  it('retries 429 after Retry-After, even for POST', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = mockFetch(
      json({ success: false, error: 'slow down', error_code: 'RATE_LIMITED' }, 429, { 'Retry-After': '2' }),
      json({ success: true, task_id: 't1' }, 202),
    );
    const pending = client(fetch).submit('count_words', { text: 'a' });
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).id).toBe('t1');
    expect(calls).toHaveLength(2);
  });

  it('gives up with RateLimitError after maxRetries', async () => {
    const { fetch } = mockFetch(json({ success: false, error: 'slow', error_code: 'RATE_LIMITED' }, 429, { 'Retry-After': '7' }));
    const err = await client(fetch, { maxRetries: 0 }).tools.list().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(7);
  });

  it('retries GETs on 503 and network errors', async () => {
    vi.useFakeTimers();
    const { fetch, calls } = mockFetch(json({}, 503), new TypeError('fetch failed'), json({ success: true, tools: [] }));
    const pending = client(fetch).tools.list();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it('never retries a POST on 5xx (the job may have been accepted)', async () => {
    const { fetch, calls } = mockFetch(json({ success: false, error: 'x' }, 503));
    await expect(client(fetch).submit('count_words', { text: 'a' })).rejects.toThrow(ServerError);
    expect(calls).toHaveLength(1);
  });
});

describe('node helpers', () => {
  it('reads inputs from disk and saves results', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'toolcloud-'));
    await writeFile(join(dir, 'in.png'), new Uint8Array([1, 2]));
    const input = await fromPath(join(dir, 'in.png'));
    expect(input.filename).toBe('in.png');
    const { fetch, calls } = mockFetch(json({ success: true, task_id: 't1' }, 202), completed(), new Response(new Uint8Array([5, 6])));
    const result = await client(fetch).run('resize', { file: input });
    expect(((calls[0]!.init.body as FormData).get('file') as File).name).toBe('in.png');
    const saved = await saveResult(result, dir);
    expect(saved).toBe(join(dir, 'out.png'));
    expect(new Uint8Array(await readFile(saved))).toEqual(new Uint8Array([5, 6]));
  });
});
