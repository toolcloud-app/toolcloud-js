<p align="center">
  <img src="https://raw.githubusercontent.com/toolcloud-app/toolcloud-js/main/.github/logo.png" alt="Tool Cloud" width="96" height="96">
</p>

<h1 align="center">Tool Cloud for JavaScript</h1>

<p align="center">Convert, compress and edit images, video, audio, vector and text files with one API call.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@toolcloud/sdk"><img src="https://img.shields.io/npm/v/@toolcloud/sdk?color=2f7dc4" alt="npm version"></a>
  <a href="https://github.com/toolcloud-app/toolcloud-js/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f7dc4" alt="MIT license"></a>
  <a href="https://www.npmjs.com/package/@toolcloud/sdk"><img src="https://img.shields.io/node/v/@toolcloud/sdk?color=2f7dc4" alt="Node version"></a>
</p>

## Install

```bash
npm install @toolcloud/sdk
```

Works in Node 18+, browsers, Deno and Bun. Ships ESM, CommonJS and TypeScript types.

Create an API key under **Settings → API keys** on [tool-cloud.com](https://www.tool-cloud.com/settings/), then set it:

```bash
export TOOLCLOUD_API_KEY=your_api_key
```

## Quick start

```ts
import { ToolCloud } from '@toolcloud/sdk';
import { fromPath, saveResult } from '@toolcloud/sdk/node';

const tc = new ToolCloud(); // reads TOOLCLOUD_API_KEY

const result = await tc.run('resize', {
  file: await fromPath('photo.jpg'),
  params: { width: 800, height: 600 },
});
await saveResult(result, 'out/');
```

## Usage

Run any of the 160+ tools by name. Pass a file, several files, a file URL or text, depending on the tool.

```ts
await tc.run('count_words', { text: 'Hello world' });
await tc.run('png_to_webp_converter', { fileUrl: 'https://example.com/a.png' });
await tc.run('images_to_pdf', { files: [await fromPath('1.jpg'), await fromPath('2.jpg')] });
await tc.run('qr_generator', { params: { url: 'https://www.tool-cloud.com' } });
```

Find tools and check your balance:

```ts
const tools = await tc.tools.list({ category: 'image', query: 'resize' });
const tool = await tc.tools.get('resize');
tool.cost;       // credits per run
tool.parameters; // JSON Schema for params
```

Results have `filename`, `mimeType`, `fileSize`, `downloadUrl`, `text` (for text output), `blob()` and `arrayBuffer()`. Outputs are kept for 7 days.

For long jobs, submit and wait separately:

```ts
const task = await tc.submit('compress_video', { file });
const done = await tc.tasks.wait(task.id, { timeoutMs: 600_000 });
```

### Errors

All errors extend `ToolCloudError`.

| Error | Meaning |
|---|---|
| `AuthError` | Missing or invalid API key |
| `InsufficientCreditsError` | Not enough credits |
| `ValidationError` | Invalid parameters or input |
| `NotFoundError` | Unknown tool or task |
| `RateLimitError` | Too many requests |
| `ToolError` | The job failed |
| `TaskTimeoutError` | The job didn't finish in time |
| `ServerError` | Something went wrong on our side |

## Links

- [npm: @toolcloud/sdk](https://www.npmjs.com/package/@toolcloud/sdk)
- [Documentation](https://www.tool-cloud.com/docs/)
- Python SDK and CLI: [PyPI: toolcloud](https://pypi.org/project/toolcloud/)
- MCP server for AI assistants: [PyPI: toolcloud-mcp](https://pypi.org/project/toolcloud-mcp/)
- [Hosted MCP server](https://mcp.tool-cloud.com): nothing to install
- [Website](https://www.tool-cloud.com)
- [Changelog](https://github.com/toolcloud-app/toolcloud-js/blob/main/CHANGELOG.md) · [Source on GitHub](https://github.com/toolcloud-app/toolcloud-js) · [Report an issue](https://github.com/toolcloud-app/toolcloud-js/issues)
- Support: [support@tool-cloud.com](mailto:support@tool-cloud.com)

## License

[MIT](https://github.com/toolcloud-app/toolcloud-js/blob/main/LICENSE)
