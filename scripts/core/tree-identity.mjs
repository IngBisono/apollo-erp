import { createHash } from 'node:crypto';

export function hashGitObject(type, body) {
  return createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest('hex');
}

export function readTreeBlobs(git, revision) {
  const result = git(['ls-tree', '-r', '-z', revision], { encoding: 'buffer', trimOutput: false });
  const records = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result);
  const blobs = new Map();
  for (const record of records.split('\0').filter(Boolean)) {
    const entry = /^(100644|100755|120000) blob ([0-9a-f]{40})\t([\s\S]+)$/.exec(record);
    if (!entry) throw new Error('Unsupported entry in the pinned AureusERP tree');
    const [, mode, oid, path] = entry;
    blobs.set(path, { mode, oid });
  }
  return blobs;
}

export function hashGitTree(blobs) {
  const root = new Map();
  for (const [path, blob] of blobs) {
    const parts = path.split('/');
    const name = parts.pop();
    let directory = root;
    for (const part of parts) {
      if (!directory.has(part)) directory.set(part, new Map());
      directory = directory.get(part);
    }
    directory.set(name, blob);
  }

  function hashDirectory(directory) {
    const entries = [...directory].map(([name, entry]) => {
      const tree = entry instanceof Map;
      const mode = tree ? '40000' : entry.mode;
      const oid = tree ? hashDirectory(entry) : entry.oid;
      return {
        // Git compares raw pathname bytes and treats a directory as ending in '/'.
        key: Buffer.from(tree ? `${name}/` : name),
        body: Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')]),
      };
    });
    entries.sort((left, right) => Buffer.compare(left.key, right.key));
    return hashGitObject('tree', Buffer.concat(entries.map(({ body }) => body)));
  }
  return hashDirectory(root);
}

// The dependency patch only edits existing LF-terminated UTF-8 text files. Check the
// exact pin preimage and patch metadata so an unsupported patch fails closed.
export function applyCompositionPatch(git, sourcePatch, original, paths) {
  const invalid = () => new Error('Unsupported or invalid approved core composition patch');
  const lines = sourcePatch.split('\n');
  if (lines.pop() !== '') throw invalid();
  const files = new Map();
  let cursor = 0;
  while (cursor < lines.length) {
    const path = paths.find(path => lines[cursor] === `diff --git a/${path} b/${path}`);
    if (!path || !original.has(path) || files.has(path)) throw invalid();
    const { mode, oid } = original.get(path);
    const header = /^index ([0-9a-f]{7,40})\.\.([0-9a-f]{7,40}) (100644|100755)$/.exec(lines[++cursor]);
    if (!header || !oid.startsWith(header[1]) || header[3] !== mode ||
        lines[++cursor] !== `--- a/${path}` || lines[++cursor] !== `+++ b/${path}`) throw invalid();
    cursor++;

    const source = git(['cat-file', 'blob', oid], { trimOutput: false }).split('\n');
    if (source.pop() !== '') throw invalid();
    const result = [];
    let offset = 0;
    while (lines[cursor]?.startsWith('@@ ')) {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[cursor++]);
      if (!hunk) throw invalid();
      const removed = Number(hunk[2] ?? 1);
      const added = Number(hunk[4] ?? 1);
      const start = Number(hunk[1]) - (removed === 0 ? 0 : 1);
      const target = Number(hunk[3]) - (added === 0 ? 0 : 1);
      if (start < offset || start > source.length) throw invalid();
      result.push(...source.slice(offset, start));
      if (result.length !== target) throw invalid();
      offset = start;
      let remainingSource = removed;
      let remainingTarget = added;
      while (remainingSource > 0 || remainingTarget > 0) {
        const line = lines[cursor++];
        const kind = line?.[0];
        if (kind !== ' ' && kind !== '-' && kind !== '+') throw invalid();
        if (kind !== '+' && (--remainingSource < 0 || line.slice(1) !== source[offset++])) throw invalid();
        if (kind !== '-') {
          if (--remainingTarget < 0) throw invalid();
          result.push(line.slice(1));
        }
      }
    }
    result.push(...source.slice(offset));
    const body = Buffer.from(result.length ? `${result.join('\n')}\n` : '');
    const patchedOid = hashGitObject('blob', body);
    if (!patchedOid.startsWith(header[2])) throw invalid();
    files.set(path, { mode, oid: patchedOid, body });
  }
  if (files.size !== paths.length) throw invalid();
  return files;
}

// Git applies the binary payload. The full index lines identify its exact
// preimage and postimage without writing a temporary index or Git objects.
export function readAssetPatchBlobs(source, original) {
  const invalid = () => new Error('Unsupported or invalid approved Filament asset patch');
  const files = new Map();
  for (const entry of source.split(/^diff --git /m).slice(1)) {
    const match = /^a\/(public\/(?:js|css)\/filament\/[\w./-]+) b\/\1\n(?:(new file mode 100644)\n)?index ([a-f0-9]{40})\.\.([a-f0-9]{40})( 100644)?\nGIT binary patch\n/.exec(entry);
    if (!match) throw invalid();
    const [, path, added, before, oid, mode] = match;
    const pinned = original.get(path);
    const component = path.split('/');
    if (component.some(part => !part || part === '.' || part === '..') ||
        files.has(path) || oid === '0'.repeat(40) ||
        (added ? pinned || mode || before !== '0'.repeat(40)
          : !mode || pinned?.mode !== '100644' || pinned.oid !== before)) throw invalid();
    files.set(path, { mode: '100644', oid });
  }
  if (!source.startsWith('diff --git ') || files.size === 0) throw invalid();
  return files;
}

export function compositionTransition(actual, approved, readWorktreeFile) {
  return [...approved].map(([path, { body, oid }]) => {
    const previous = actual.get(path);
    if (previous.oid === oid) return '';
    const before = readWorktreeFile(path).toString('utf8');
    // Git hashes CRLF checkouts with the LF rule in the pin's .gitattributes.
    const source = Buffer.from(before.replaceAll('\r\n', '\n'));
    if (hashGitObject('blob', source) !== previous.oid) {
      throw new Error(`Cannot build the core composition transition for ${path}`);
    }
    const oldLines = source.toString('utf8').slice(0, -1).split('\n');
    const newLines = body.toString('utf8').slice(0, -1).split('\n');
    return [
      `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`,
      `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
      ...oldLines.map(line => `-${line}`), ...newLines.map(line => `+${line}`), '',
    ].join('\n');
  }).join('');
}
