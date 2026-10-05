import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { root } from '../core/runtime.mjs';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const cache = resolve(root, '.apollo/legal-cache');
const listings = new Map();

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
  const fingerprint = sha256(readFileSync(path));
  if (listings.get(path)?.fingerprint === fingerprint) return listings.get(path).members;
  const files = execFileSync('tar', ['-tf', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const members = files.split(/\r?\n/).filter(Boolean).map(file => {
    if (file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.includes('\\') || file.split('/').includes('..') || /[\x00-\x1f]/.test(file)) {
      throw new Error('Unsafe archive member');
    }
    return file;
  });
  listings.set(path, { fingerprint, members });
  return members;
}

export function archiveText(path, member) {
  // Member must originate from the validated listing; reject option injection too.
  if (member.startsWith('-') || !archiveFiles(path).includes(member)) throw new Error('Unknown archive member');
  return execFileSync('tar', ['-xOf', path, member], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
}

export function archiveTreeHash(path, prefix) {
  const files = archiveFiles(path).filter(member => member.startsWith(prefix) && !member.endsWith('/'))
    .map(member => {
      if (member.startsWith('-')) throw new Error('Unsafe archive member');
      const bytes = execFileSync('tar', ['-xOf', path, member], { maxBuffer: 128 * 1024 * 1024, timeout: 120_000 });
      return [member.slice(prefix.length), sha256(bytes)];
    }).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  if (!files.length) throw new Error('Empty source archive tree');
  return sha256(JSON.stringify(files));
}
