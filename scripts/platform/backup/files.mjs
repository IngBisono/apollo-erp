import { constants, createReadStream, createWriteStream, fstatSync, lstatSync, mkdirSync, openSync, closeSync, fsyncSync, readSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import { assertCanonicalPath, assertPhysicalPath } from '../deployment-descriptor.mjs';
import { isLegacyCheckpointPath, isShortPathAlias } from '../checkpoint-path.mjs';

// Indirection so tests can observe and fail durability flushes.
export const durability = { fsync: fsyncSync };

export function backupFailure(code = 'backup_unavailable', { cleanupRequired = false } = {}){
  const error = new Error('Apollo operator backup unavailable.');
  error.name = 'OperatorBackupError'; error.code = ['backup_cleanup_required', 'backup_recovery_uncertain'].includes(code) ? code : 'backup_unavailable'; error.stack = undefined;
  if (error.code === 'backup_recovery_uncertain' && cleanupRequired) error.cleanupRequired = true;
  throw Object.freeze(error);
}

export function backupRelativePath(value) {
  if (typeof value !== 'string' || value.length > 1024 || value.includes('\\') || /[\x00-\x1f\x7f]/.test(value) || value.includes('\u{10ffff}')) backupFailure();
  if (isLegacyCheckpointPath(value)) backupFailure();
  const parts = value.split('/');
  if (parts.some(isShortPathAlias)) backupFailure();
  if (value !== 'database.dump' && !(parts[0] === 'storage' && parts[1] === 'app' && parts.length >= 4)) backupFailure();
  if (parts.some(part => !part || ['.', '..'].includes(part) || /[<>:"|?*]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) backupFailure();
  return value;
}

export function physicalFile(path) {
  assertPhysicalPath(path, 'file');
  const info = lstatSync(path, { bigint: true });
  if (info.nlink !== 1n) backupFailure();
  return info;
}

function openPhysicalFile(path) {
  const before = physicalFile(path);
  const handle = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let opened;
  try { opened = fstatSync(handle, { bigint: true }); }
  catch (error) { closeSync(handle); throw error; }
  // Windows path-stat dev differs from handle dev on some libuv builds. Exact inode,
  // size and timestamps bracket the trusted hierarchy; POSIX also compares dev.
  if (!opened.isFile() || opened.nlink !== 1n || before.ino !== opened.ino ||
    (process.platform !== 'win32' && before.dev !== opened.dev) || before.size !== opened.size || before.mtimeNs !== opened.mtimeNs) {
    closeSync(handle); backupFailure();
  }
  return { handle, before };
}
export function readOwnedFile(path) {
  const { handle, before } = openPhysicalFile(path);
  try { return { stream: createReadStream(path, { fd: handle, autoClose: true }), before }; }
  catch (error) { closeSync(handle); throw error; }
}
export function readSmallOwnedFile(path, limit) {
  const { handle, before } = openPhysicalFile(path);
  try {
    if (before.size > BigInt(limit)) backupFailure();
    const bytes = Buffer.alloc(limit + 1); let length = 0;
    while (length < bytes.length) {
      const count = readSync(handle, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    unchangedFile(path, before);
    if (length > limit || BigInt(length) !== before.size) backupFailure();
    return bytes.subarray(0, length);
  } finally { closeSync(handle); }
}
export function pathsOverlap(parent, child) {
  const from = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const to = process.platform === 'win32' ? child.toLowerCase() : child;
  const inside = (a, b) => { const path = relative(a, b); return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)); };
  return inside(from, to) || inside(to, from);
}

export function unchangedFile(path, before) {
  const after = physicalFile(path);
  if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) backupFailure();
}

export function ownedTree(destination, { emptyStorage = false } = {}) {
  assertCanonicalPath(destination); assertPhysicalPath(dirname(destination), 'directory');
  if (emptyStorage) {
    assertPhysicalPath(destination, 'directory');
    if (readdirSync(destination).sort().join(',') !== 'private,public') backupFailure();
    for (const part of ['private', 'public']) {
      assertPhysicalPath(join(destination, part), 'directory');
      if (readdirSync(join(destination, part)).length !== 0) backupFailure();
    }
  } else mkdirSync(destination, { mode: 0o700 });
  const rootInfo = lstatSync(destination, { bigint: true });
  const files = []; const directories = emptyStorage ? [] : [destination];
  const knownDirectories = new Set([destination, ...(emptyStorage ? [join(destination, 'private'), join(destination, 'public')] : [])]);
  function checkRoot() {
    assertPhysicalPath(destination, 'directory');
    const current = lstatSync(destination, { bigint: true });
    if (current.ino !== rootInfo.ino || current.dev !== rootInfo.dev) backupFailure();
  }
  function file(name) {
    checkRoot();
    const path = join(destination, ...name.split('/'));
    const difference = relative(destination, path);
    if (!difference || isAbsolute(difference) || difference === '..' || difference.startsWith(`..${sep}`)) backupFailure();
    let parent = destination;
    for (const part of name.split('/').slice(0, -1)) {
      parent = join(parent, part);
      if (!knownDirectories.has(parent)) {
        mkdirSync(parent, { mode: 0o700 }); directories.push(parent); knownDirectories.add(parent);
      }
      assertPhysicalPath(parent, 'directory');
    }
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    let info;
    try { info = fstatSync(fd, { bigint: true }); }
    catch (error) { closeSync(fd); throw error; }
    files.push({ path, info });
    let stream;
    try { stream = createWriteStream(path, { fd, autoClose: true }); }
    catch (error) { closeSync(fd); throw error; }
    return { stream, path };
  }
  function cleanup() {
    checkRoot();
    // Exact files and empty directories only; never recursively follow a swapped tree.
    for (const { path, info } of [...files].reverse()) {
      try {
        const current = physicalFile(path);
        if (current.ino !== info.ino || current.dev !== info.dev) backupFailure();
        unlinkSync(path);
      }
      catch (error) { if (error?.code !== 'ENOENT') throw error; }
    }
    for (const path of [...directories].reverse()) {
      assertPhysicalPath(path, 'directory');
      if (readdirSync(path).length !== 0) backupFailure();
      rmdirSync(path);
    }
  }
  // Flush every written file, then each directory and the destination's parent, so a returned
  // receipt survives power loss. Windows cannot fsync a directory handle; there the file
  // flushes are the strongest durability available and directory flushes are skipped.
  function sync() {
    checkRoot();
    for (const { path, info } of files) {
      const handle = openSync(path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0));
      try {
        const opened = fstatSync(handle, { bigint: true });
        if (!opened.isFile() || opened.ino !== info.ino || (process.platform !== 'win32' && opened.dev !== info.dev)) backupFailure();
        durability.fsync(handle);
      } finally { closeSync(handle); }
    }
    if (process.platform === 'win32') return;
    for (const path of [...knownDirectories].reverse().concat(dirname(destination))) {
      const handle = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0));
      try { durability.fsync(handle); } finally { closeSync(handle); }
    }
  }
  return { file, cleanup, checkRoot, sync };
}
