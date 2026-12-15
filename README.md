# @toolcloud/sdk

The official JavaScript/TypeScript client for the [Tool Cloud API](https://www.tool-cloud.com/docs/). It runs 160+ image, video, audio, vector and text tools in the cloud.

- Has zero dependencies. Works in Node 18+, browsers, Deno, Bun and edge runtimes, and ships ESM and CommonJS builds with types.
- Uploads, polling, downloads, retries and typed errors are handled for you.

```bash
npm install @toolcloud/sdk
```

Source: [github.com/toolcloud-app/toolcloud-js](https://github.com/toolcloud-app/toolcloud-js).

To let an AI assistant use Tool Cloud, you don't need this package. Use the [MCP server](https://github.com/toolcloud-app/toolcloud-mcp) (`uvx toolcloud-mcp`) or the hosted one (see the end of this README).

## Quick start (Node)

```ts
import { ToolCloud } from '@toolcloud/sdk';
import { fromPath, saveResult } from '@toolcloud/sdk/node';

const tc = new ToolCloud(); // reads TOOLCLOUD_API_KEY

const result = await tc.run('resize', {
  file: await fromPath('photo.jpg'),
  params: { width: 800, height: 600 },
});
await saveResult(result, 'out/'); // → out/<result filename>
```

Create an API key under **Settings → API keys** on [tool-cloud.com](https://www.tool-cloud.com/settings/). Keep it server-side, and never ship it in browser code that other people can read.

## Inputs

Each tool's `input` field (from `tc.tools.get(name)`) tells you what it takes:

| `input` | Pass |
|---|---|
| `file` | `file`: a `Blob`/`File`/`Uint8Array`/`ArrayBuffer`, `{ data, filename }`, or `fileUrl` |
| `files` | `files: [...]` (2+), or `fileUrls` |
| `text` | `text: '...'` (or a text `file`) |
| `none` | only `params` |

```ts
await tc.run('count_words', { text: 'Hello world' });                         // result.text holds the output
await tc.run('png_to_webp_converter', { fileUrl: 'https://example.com/a.png' });
await tc.run('images_to_pdf', { files: [await fromPath('1.jpg'), await fromPath('2.jpg')] });
await tc.run('watermark', { file, extraFiles: { watermark_file: logo }, params: { watermark_type: 'image' } });
await tc.run('qr_generator', { params: { url: 'https://www.tool-cloud.com' } });
```

## Results

```ts
result.filename; result.mimeType; result.fileSize; result.downloadUrl; result.expiresAt;
result.text;                 // inline output for text/JSON results (≤ 1 MB), else null
await result.blob();         // or result.arrayBuffer()
```

Outputs are kept for 7 days.

## Finding tools

```ts
const tools = await tc.tools.list({ category: 'image', query: 'resize' });
const tool = await tc.tools.get('resize');
tool.cost;        // credits per run
tool.parameters;  // JSON Schema for params
```

## Submitting without waiting

```ts
const task = await tc.submit('compress_video', { file });
// ...later
const done = await tc.tasks.wait(task.id, { timeoutMs: 600_000 });
```

`tc.run` and `tc.tasks.wait` poll with backoff: 1 s at first, growing ×1.5 up to 5 s. The default timeout is 5 minutes. Polling doesn't count toward your rate limit. Every method accepts an `AbortSignal`.

## Errors

| Error | When |
|---|---|
| `AuthError` | 401: missing/invalid API key |
| `InsufficientCreditsError` | 402: not enough credits (nothing charged) |
| `ValidationError` | 400/413: bad params, missing input, file too large |
| `NotFoundError` | 404: unknown tool or task |
| `RateLimitError` | 429: has `retryAfter` (seconds) |
| `ServerError` | 5xx |
| `ToolError` | the job failed; has `.task` |
| `TaskTimeoutError` | the job didn't finish in time; has `.task` so you can keep polling |

All of them extend `ToolCloudError`, which has `status`, `errorCode` and `body`.

GET requests are retried on 429, 502/503/504 and network errors. POSTs are only retried on 429, because a job may already have been accepted and billed.

## Options

```ts
new ToolCloud({
  apiKey: '...',                          // default: TOOLCLOUD_API_KEY
  baseUrl: 'https://www.tool-cloud.com',  // default: TOOLCLOUD_BASE_URL or this
  timeoutMs: 60_000,                      // per request
  maxRetries: 2,
  fetch: customFetch,
});
```

## Using an AI assistant instead?

Tool Cloud is also a hosted MCP server at `https://mcp.tool-cloud.com`. See the [docs](https://www.tool-cloud.com/docs/#mcp).

## License

MIT
