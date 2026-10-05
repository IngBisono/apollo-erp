import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { root } from '../core/runtime.mjs';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const cache = resolve(root, '.apollo/legal-cache');

export async function archive(url, integrity) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      !['registry.npmjs.org', 'codeload.github.com'].includes(parsed.hostname)) throw new Error('Unexpected archive origin');
  mkdirSync(cache, { recursive: true });
  const path = resolve(cache, `${sha256(url)}.tgz`);
  if (!existsSync(path)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
    if (!response.ok) throw new Error(`Archive HTTP ${response.status}: ${parsed.hostname}${parsed.pathname}`);
    const chunks = []; let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 128 * 1024 * 1024) throw new Error('Archive too large');
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    verifyIntegrity(data, integrity);
    writeFileSync(path, data);
  }
  verifyIntegrity(readFileSync(path), integrity);
  return path;
}

export function verifyIntegrity(data, integrity) {
  if (!integrity) return;
  const match = /^(sha256|sha512)-([A-Za-z0-9+/]+=*)$/.exec(integrity);
  if (!match || createHash(match[1]).update(data).digest('base64') !== match[2]) throw new Error('Archive integrity mismatch');
}

// Listing and stdout-only reads: never extract archive paths to the workspace.
export function archiveFiles(path) {
  const files = execFileSync('tar', ['-tf', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return files.split(/\r?\n/).filter(Boolean).map(file => {
    if (file.startsWith('/') || file.includes('\\') || file.split('/').includes('..') || /[\x00-\x1f]/.test(file)) {
      throw new Error('Unsafe archive member');
    }
    return file;
  });
}

export function archiveText(path, member) {
  // Member must originate from the validated listing; reject option injection too.
  if (member.startsWith('-') || !archiveFiles(path).includes(member)) throw new Error('Unknown archive member');
  return execFileSync('tar', ['-xOf', path, member], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
}
