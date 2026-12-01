import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { sha256 } from './archives.mjs';

export function sourceTreeHash(directory) {
  const files = [];
  function walk(folder, prefix = '') {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name === '.git') continue;
      const path = resolve(folder, entry.name);
      const relative = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('Linked source file');
      if (entry.isDirectory()) walk(path, relative + '/');
      else if (entry.isFile()) files.push([relative, sha256(readFileSync(path))]);
      else throw new Error('Unsupported source file');
    }
  }
  walk(directory);
  files.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  return sha256(JSON.stringify(files));
}

export function retainedFile(root, item) {
  if (!item || typeof item.path !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256 ?? '')) throw new Error('Invalid retained file');
  const path = resolve(root, item.path);
  if (!path.startsWith(resolve(root) + sep) || item.path.includes('..') || lstatSync(path).isSymbolicLink() ||
      !realpathSync(path).startsWith(realpathSync(root) + sep)) {
    throw new Error('Retained file escapes repository');
  }
  const data = readFileSync(path);
  if (!data.length || sha256(data) !== item.sha256) throw new Error(`Retained file mismatch: ${item.path}`);
  return data;
}

export function verifyNotices(root, evidence) {
  if (!evidence?.notices?.length) throw new Error('Notice text absent');
  for (const item of [...evidence.notices, ...(evidence.sourceNotices ?? [])]) {
    retainedFile(root, { path: item.file, sha256: item.sha256 });
    if (!item.origin?.trim()) throw new Error('Notice origin absent');
  }
  for (const item of evidence.modifiedFiles ?? []) retainedFile(root, item);
  for (const item of evidence.sourceFiles ?? []) {
    retainedFile(root, item);
    if (!item.origin?.trim()) throw new Error('Source origin absent');
  }
}
