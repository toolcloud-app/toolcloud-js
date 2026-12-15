/** Node-only helpers: read inputs from disk and save results. Import from "@toolcloud/sdk/node". */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Result } from './client.js';
import type { NamedFile } from './types.js';

/** Read a file from disk as an upload, keeping its file name. */
export async function fromPath(path: string): Promise<NamedFile> {
  const data = await readFile(path);
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), filename: basename(path) };
}

/**
 * Download a result to disk. `target` may be a directory (the result's own file name is used) or a file path.
 * Defaults to the current directory. Returns the path written.
 */
export async function saveResult(result: Result, target = '.'): Promise<string> {
  let path = target;
  const isDir = target.endsWith('/') || target.endsWith('\\') || (await stat(target).catch(() => null))?.isDirectory();
  if (isDir) {
    await mkdir(target, { recursive: true });
    path = join(target, basename(result.filename || 'output'));
  }
  await writeFile(path, new Uint8Array(await result.arrayBuffer()));
  return path;
}
