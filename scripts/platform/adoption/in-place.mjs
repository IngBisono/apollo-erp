import { lstatSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { admissionState } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { backupRelativePath } from '../backup/files.mjs';
import { isLegacyCheckpointPath, isShortPathAlias } from '../checkpoint-path.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { assertNoLegacyCheckpoints } from '../installation-principals.mjs';
import { assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { restoreTreeBudget } from './import-storage.mjs';
import { readRequiredRuntimeDirectories } from './runtime-directories.mjs';

export const PERMISSIONS_LIMIT = 8n * 1024n * 1024n;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const ENTRY_KEYS = ['dev', 'from_gid', 'from_mode', 'ino', 'path', 'to_gid', 'to_mode', 'type', 'uid'].join();
const RECORD_KEYS = ['context_digest', 'entries', 'installation_id', 'operation_id', 'runtime_root', 'schema_version', 'storage'].join();

const SUBTREES = Object.freeze({
  environment: Object.freeze({ dirMode: 0o750, fileMode: 0o640 }),
  storage: Object.freeze({ dirMode: 0o2770, fileMode: 0o660 }),
  cache: Object.freeze({ dirMode: 0o2770, fileMode: 0o660 }),
  releases: Object.freeze({ dirMode: 0o750, fileMode: 0o640 }),
});
const SUBTREE_NAMES = Object.freeze(Object.keys(SUBTREES));

function requireInPlace(condition, code = 'adoption_storage_uncertain') {
  if (!condition) throw profileFailure(code);
}

function isRecordObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function readCustodyRecord(session, custody, name, inode, limit, { minBytes = 1n } = {}) {
  const check = info => requireInPlace(
    info.type === 'f' && info.uid === custody.uid && info.gid === custody.gid &&
      info.mode === 0o600 && info.bytes >= minBytes && info.bytes <= limit,
  );
  check(await session.stat(custody.id, name, inode));
  const chunks = [];
  await session.read(custody.id, name, inode, check, chunk => chunks.push(Buffer.from(chunk)));
  return Buffer.concat(chunks);
}

function validLegacyMode(type, mode) {
  return type === 'd' ? (mode === 0o700 || mode === 0o750) : (mode === 0o600 || mode === 0o640);
}

function expectedTargetSpec(relPath) {
  if (relPath === '') return { dirMode: 0o750, fileMode: 0o640 };
  const top = relPath.split('/')[0];
  return SUBTREES[top];
}

export function parsePermissionsRecord(bytes, { descriptor: d, operationId, contextDigest }) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2 || BigInt(bytes.length) > PERMISSIONS_LIMIT) return undefined;
  let parsed;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { return undefined; }
  if (!isRecordObject(parsed) || Object.keys(parsed).sort().join() !== RECORD_KEYS ||
    parsed.schema_version !== 1 || parsed.installation_id !== d.installation_id ||
    parsed.operation_id !== operationId || parsed.context_digest !== contextDigest ||
    parsed.runtime_root !== d.runtime_root || !isRecordObject(parsed.storage) ||
    typeof parsed.storage.device !== 'string' || !/^\d{1,20}$/.test(parsed.storage.device) ||
    typeof parsed.storage.inode !== 'string' || !/^[1-9]\d{0,19}$/.test(parsed.storage.inode) ||
    !Array.isArray(parsed.entries) || parsed.entries.length < 5) {
    return undefined;
  }
  const { control, runtime: rt } = d.principals;
  const seen = new Set();
  for (const entry of parsed.entries) {
    if (!isRecordObject(entry) || Object.keys(entry).sort().join() !== ENTRY_KEYS) return undefined;
    if (typeof entry.path !== 'string' || seen.has(entry.path)) return undefined;
    if (entry.type !== 'd' && entry.type !== 'f') return undefined;
    if (entry.path === '' && entry.type !== 'd') return undefined;
    if (entry.path !== '' && !SUBTREE_NAMES.includes(entry.path.split('/')[0])) return undefined;
    const spec = expectedTargetSpec(entry.path);
    if (!spec) return undefined;
    if (typeof entry.dev !== 'string' || !/^\d{1,20}$/.test(entry.dev) ||
      typeof entry.ino !== 'string' || !/^[1-9]\d{0,19}$/.test(entry.ino) ||
      entry.uid !== control.uid || entry.from_gid !== control.gid || entry.to_gid !== rt.gid ||
      !validLegacyMode(entry.type, entry.from_mode) ||
      entry.to_mode !== (entry.type === 'd' ? spec.dirMode : spec.fileMode)) {
      return undefined;
    }
    seen.add(entry.path);
  }
  if (parsed.entries[parsed.entries.length - 1].path !== '') return undefined;
  const requiredDirs = readRequiredRuntimeDirectories();
  if (!seen.has('environment/.env.apollo') || !seen.has('storage/app') || !seen.has('releases') ||
    !requiredDirs.every(dir => seen.has(dir))) {
    return undefined;
  }
  const storageEntry = parsed.entries.find(entry => entry.path === 'storage');
  if (!storageEntry || storageEntry.type !== 'd' ||
    storageEntry.dev !== parsed.storage.device || storageEntry.ino !== parsed.storage.inode) {
    return undefined;
  }
  return parsed;
}

function checkComponentSafety(relPath, name) {
  requireInPlace(!isShortPathAlias(name));
  backupRelativePath(`storage/app/public/${name}`);
  if (relPath.startsWith('storage/')) {
    requireInPlace(!isLegacyCheckpointPath(relPath));
  }
}

async function planSubtree(session, parentHandle, relPath, subtreeName, d, budget, depth, entries, state) {
  const { control, runtime: rt } = d.principals;
  const spec = SUBTREES[subtreeName];
  const children = await session.list(parentHandle.id);
  const names = [...children.keys()].sort();
  for (const name of names) {
    const childRel = `${relPath}/${name}`;
    checkComponentSafety(childRel, name);
    const ino = children.get(name);
    const info = await session.stat(parentHandle.id, name, ino);
    requireInPlace(info.uid === control.uid && info.gid === control.gid &&
      (info.type === 'd' || info.type === 'f') && validLegacyMode(info.type, info.mode));
    if (subtreeName === 'environment' && childRel === 'environment/.env.apollo') {
      requireInPlace(info.type === 'f');
      state.hasEnvFile = true;
    }
    if (subtreeName === 'storage') {
      if (childRel === 'storage/app') { requireInPlace(info.type === 'd'); state.hasApp = true; }
      if (childRel.startsWith('storage/app/')) {
        if (info.type === 'd') requireInPlace(budget.directory(depth));
        else {
          backupRelativePath(childRel);
          requireInPlace(budget.file(childRel));
        }
      }
    }
    if (info.type === 'd') {
      state.seenDirs.add(childRel);
      const childDir = await session.dir(parentHandle.id, name, ino);
      await planSubtree(session, childDir, childRel, subtreeName, d, budget, depth + 1, entries, state);
      entries.push({
        path: childRel,
        type: 'd',
        dev: String(info.dev),
        ino: String(info.ino),
        uid: info.uid,
        from_gid: info.gid,
        from_mode: info.mode,
        to_gid: rt.gid,
        to_mode: spec.dirMode,
      });
    } else {
      entries.push({
        path: childRel,
        type: 'f',
        dev: String(info.dev),
        ino: String(info.ino),
        uid: info.uid,
        from_gid: info.gid,
        from_mode: info.mode,
        to_gid: rt.gid,
        to_mode: spec.fileMode,
      });
    }
  }
}

async function buildPermissionsJournal(session, custody, runtime, d, operationId, contextDigest) {
  const { control, runtime: rt } = d.principals;
  requireInPlace(runtime.uid === control.uid && runtime.gid === control.gid && runtime.mode === 0o700);
  const rootEntries = await session.list(runtime.id);
  requireInPlace(!rootEntries.has('bootstrap-cache'));

  const entries = [];
  const budget = restoreTreeBudget(d);
  const state = { hasEnvFile: false, hasApp: false, seenDirs: new Set() };
  let storageInfo;

  for (const name of SUBTREE_NAMES) {
    const ino = rootEntries.get(name);
    requireInPlace(ino !== undefined);
    const info = await session.stat(runtime.id, name, ino);
    requireInPlace(info.type === 'd' && info.uid === control.uid && info.gid === control.gid &&
      validLegacyMode('d', info.mode));
    state.seenDirs.add(name);
    if (name === 'storage') storageInfo = info;
    const dirHandle = await session.dir(runtime.id, name, ino);
    await planSubtree(session, dirHandle, name, name, d, budget, 1, entries, state);
    entries.push({
      path: name,
      type: 'd',
      dev: String(info.dev),
      ino: String(info.ino),
      uid: info.uid,
      from_gid: info.gid,
      from_mode: info.mode,
      to_gid: rt.gid,
      to_mode: SUBTREES[name].dirMode,
    });
  }
  const requiredDirs = readRequiredRuntimeDirectories();
  requireInPlace(state.hasEnvFile && state.hasApp &&
    requiredDirs.every(dir => state.seenDirs.has(dir)) && storageInfo !== undefined);

  entries.push({
    path: '',
    type: 'd',
    dev: String(runtime.dev),
    ino: String(runtime.ino),
    uid: runtime.uid,
    from_gid: runtime.gid,
    from_mode: runtime.mode,
    to_gid: rt.gid,
    to_mode: 0o750,
  });

  const journal = {
    schema_version: 1,
    installation_id: d.installation_id,
    operation_id: operationId,
    context_digest: contextDigest,
    runtime_root: d.runtime_root,
    storage: { device: String(storageInfo.dev), inode: String(storageInfo.ino) },
    entries,
  };
  const serialized = JSON.stringify(journal);
  const target = `adoption-permissions-${operationId}.json`;
  const temporary = `adoption-permissions-stage-${operationId}`;
  const custodyEntries = await session.list(custody.id);
  const stagedIno = custodyEntries.get(temporary);
  if (stagedIno !== undefined) {
    const raw = await readCustodyRecord(session, custody, temporary, stagedIno, PERMISSIONS_LIMIT, { minBytes: 0n });
    const text = raw.toString('utf8');
    if (text === serialized) {
      await session.flush(custody.id, temporary, stagedIno);
      await session.rename(custody.id, temporary, stagedIno, custody.id, target);
      await session.sync(custody.id);
      return journal;
    }
    requireInPlace(serialized.startsWith(text));
    await session.remove(custody.id, temporary, stagedIno);
  }
  const bytes = Buffer.from(serialized, 'utf8');
  requireInPlace(BigInt(bytes.length) <= PERMISSIONS_LIMIT);
  const file = await session.write(custody.id, temporary, custody.gid, 0o600, bytes.length, [bytes]);
  await session.flush(custody.id, temporary, file.ino);
  await session.rename(custody.id, temporary, file.ino, custody.id, target);
  await session.sync(custody.id);
  return journal;
}

export function matchesTransitionState(info, entry, direction) {
  return (
    String(info.dev) === entry.dev &&
    String(info.ino) === entry.ino &&
    info.type === entry.type &&
    info.uid === entry.uid &&
    (
      (info.gid === entry.from_gid && info.mode === entry.from_mode) ||
      (info.gid === entry.to_gid && info.mode === entry.from_mode) ||
      (direction === 'backward' && info.gid === entry.from_gid && info.mode === entry.to_mode) ||
      (info.gid === entry.to_gid && info.mode === entry.to_mode)
    )
  );
}

async function collectLiveTree(session, parentHandle, relPrefix, byPath, stateMap, dirHandles, parentHandles, direction) {
  const children = await session.list(parentHandle.id);
  for (const [name, ino] of children) {
    const rel = relPrefix === '' ? name : `${relPrefix}/${name}`;
    if (relPrefix === '' && !SUBTREE_NAMES.includes(name)) continue;
    const planned = byPath.get(rel);
    requireInPlace(planned !== undefined);
    const info = await session.stat(parentHandle.id, name, ino);
    requireInPlace(matchesTransitionState(info, planned, direction));
    stateMap.set(rel, { gid: info.gid, mode: info.mode });
    if (info.type === 'd') {
      const childDir = await session.dir(parentHandle.id, name, ino);
      dirHandles.set(rel, childDir);
      await collectLiveTree(session, childDir, rel, byPath, stateMap, dirHandles, parentHandles, direction);
    } else {
      parentHandles.set(relPrefix, parentHandle);
    }
  }
}

async function applyPermissionsJournal(session, runtime, journal, direction) {
  const byPath = new Map(journal.entries.map(entry => [entry.path, entry]));
  const rootEntry = byPath.get('');
  requireInPlace(rootEntry !== undefined && matchesTransitionState(runtime, rootEntry, direction));

  const stateMap = new Map([['', { gid: runtime.gid, mode: runtime.mode }]]);
  const dirHandles = new Map([['', runtime]]);
  const parentHandles = new Map();
  await collectLiveTree(session, runtime, '', byPath, stateMap, dirHandles, parentHandles, direction);
  requireInPlace(stateMap.size === journal.entries.length);

  if (direction === 'forward') {
    const rootState = stateMap.get('');
    if (rootState.gid === rootEntry.to_gid && rootState.mode === rootEntry.to_mode) {
      for (const entry of journal.entries) {
        const current = stateMap.get(entry.path);
        requireInPlace(current.gid === entry.to_gid && current.mode === entry.to_mode);
      }
      await session.sync(runtime.id);
      return;
    }
    for (const entry of journal.entries) {
      const current = stateMap.get(entry.path);
      if (current.gid === entry.to_gid && current.mode === entry.to_mode) continue;
      if (entry.type === 'd') {
        await session.dirMetadata(dirHandles.get(entry.path).id, entry.to_gid, entry.to_mode);
      } else {
        const parentRel = posix.dirname(entry.path);
        const name = posix.basename(entry.path);
        await session.metadata(parentHandles.get(parentRel).id, name, entry.ino, entry.to_gid, entry.to_mode);
      }
    }
  } else {
    for (const entry of [...journal.entries].reverse()) {
      const current = stateMap.get(entry.path);
      if (current.gid === entry.from_gid && current.mode === entry.from_mode) continue;
      if (entry.type === 'd') {
        await session.dirMetadata(dirHandles.get(entry.path).id, entry.from_gid, entry.from_mode);
      } else {
        const parentRel = posix.dirname(entry.path);
        const name = posix.basename(entry.path);
        await session.metadata(parentHandles.get(parentRel).id, name, entry.ino, entry.from_gid, entry.from_mode);
      }
    }
  }
  await session.sync(runtime.id);
}

function validateHostInputs(d, binary, operationId, contextDigest) {
  requireInPlace(admissionState(d) === 'offline');
  requireInPlace(typeof operationId === 'string' && UUID_V4.test(operationId), 'unit_invalid');
  requireInPlace(typeof contextDigest === 'string' && SHA256_HEX.test(contextDigest));
  for (const path of [d.custody_root, d.runtime_root]) {
    assertPhysicalPath(path, 'directory');
    assertRootPath(dirname(path));
  }
  assertPhysicalPath(binary, 'file');
  assertRootPath(binary, undefined, { file: true });
}

function verifyRuntimeTmpPrincipal(d) {
  const tmpPath = join(d.runtime_root, 'tmp');
  assertPhysicalPath(tmpPath, 'directory');
  const info = lstatSync(tmpPath);
  const { runtime: rt } = d.principals;
  requireInPlace(info.isDirectory() && !info.isSymbolicLink() &&
    info.uid === rt.uid && info.gid === rt.gid && (info.mode & 0o7777) === 0o700);
}

async function openRelativeDirectory(session, rootDir, relPath, checkDir) {
  let current = rootDir;
  for (const component of relPath.split('/')) {
    const ino = (await session.list(current.id)).get(component);
    requireInPlace(ino !== undefined);
    const info = await session.stat(current.id, component, ino);
    checkDir(info);
    current = await session.dir(current.id, component, ino);
  }
  return current;
}

export async function verifyInPlaceRuntimeDirectories({ descriptor: d, binary, operationId, contextDigest }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, d);
    requireInPlace(typeof operationId === 'string' && UUID_V4.test(operationId), 'unit_invalid');
    for (const path of [d.custody_root, d.runtime_root]) {
      assertPhysicalPath(path, 'directory');
      assertRootPath(dirname(path));
    }
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    verifyRuntimeTmpPrincipal(d);
    const requiredDirs = readRequiredRuntimeDirectories();
    const { control, runtime: rt } = d.principals;
    await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireInPlace(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      const custodyEntries = await session.list(custody.id);
      const permIno = custodyEntries.get(`adoption-permissions-${operationId}.json`);
      const runtimeEntries = await session.list(runtime.id);
      if (permIno === undefined) {
        requireInPlace(runtime.uid === control.uid && runtime.gid === control.gid && runtime.mode === 0o700);
        requireInPlace(!runtimeEntries.has('bootstrap-cache'));
        const checkLegacyDir = info => requireInPlace(
          info.type === 'd' && info.uid === control.uid && info.gid === control.gid &&
            validLegacyMode('d', info.mode),
        );
        for (const dirPath of [...requiredDirs, 'releases']) {
          await openRelativeDirectory(session, runtime, dirPath, checkLegacyDir);
        }
        const envDir = await openRelativeDirectory(session, runtime, 'environment', checkLegacyDir);
        const envIno = (await session.list(envDir.id)).get('.env.apollo');
        requireInPlace(envIno !== undefined);
        const envInfo = await session.stat(envDir.id, '.env.apollo', envIno);
        requireInPlace(envInfo.type === 'f' && envInfo.uid === control.uid && envInfo.gid === control.gid &&
          validLegacyMode('f', envInfo.mode));
      } else {
        requireInPlace(runtime.uid === control.uid &&
          ((runtime.gid === control.gid && (runtime.mode === 0o700 || runtime.mode === 0o750)) ||
            (runtime.gid === rt.gid && (runtime.mode === 0o700 || runtime.mode === 0o750))));
        const raw = await readCustodyRecord(session, custody, `adoption-permissions-${operationId}.json`, permIno, PERMISSIONS_LIMIT);
        requireInPlace(parsePermissionsRecord(raw, { descriptor: d, operationId, contextDigest }) !== undefined);
        for (const dirPath of [...requiredDirs, 'releases']) {
          await openRelativeDirectory(session, runtime, dirPath, info => requireInPlace(info.type === 'd'));
        }
      }
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
}

export async function transitionInPlacePermissions({ descriptor: d, binary, operationId, contextDigest }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, d);
    validateHostInputs(d, binary, operationId, contextDigest);
    verifyRuntimeTmpPrincipal(d);
    assertNoLegacyCheckpoints(join(d.runtime_root, 'storage'));

    const { control } = d.principals;
    const journal = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireInPlace(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      requireInPlace(runtime.uid === control.uid &&
        ((runtime.gid === control.gid && runtime.mode === 0o700) ||
          (runtime.gid === d.principals.runtime.gid && (runtime.mode === 0o700 || runtime.mode === 0o750))));

      const target = `adoption-permissions-${operationId}.json`;
      const temporary = `adoption-permissions-stage-${operationId}`;
      const entries = await session.list(custody.id);
      const existingIno = entries.get(target);
      if (existingIno !== undefined) {
        const raw = await readCustodyRecord(session, custody, target, existingIno, PERMISSIONS_LIMIT);
        const parsed = parsePermissionsRecord(raw, { descriptor: d, operationId, contextDigest });
        requireInPlace(parsed !== undefined);
        await session.flush(custody.id, target, existingIno);
        const stagedIno = entries.get(temporary);
        if (stagedIno !== undefined) {
          await readCustodyRecord(session, custody, temporary, stagedIno, PERMISSIONS_LIMIT, { minBytes: 0n });
          await session.remove(custody.id, temporary, stagedIno);
        }
        await session.sync(custody.id);
        return parsed;
      }
      return buildPermissionsJournal(session, custody, runtime, d, operationId, contextDigest);
    });

    await withCustodySession(binary, [d.runtime_root], fd, async session => {
      const [runtime] = session.roots;
      await applyPermissionsJournal(session, runtime, journal, 'forward');
    });

    return Object.freeze({
      status: 'permissions-transitioned-offline',
      operation_id: operationId,
      storage: Object.freeze({ ...journal.storage }),
    });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
}

export async function restoreInPlacePermissions({ descriptor: d, binary, operationId, contextDigest, allowMissing = false }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, d);
    validateHostInputs(d, binary, operationId, contextDigest);

    const { control, runtime: rt } = d.principals;
    const journal = await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, runtime] = session.roots;
      requireInPlace(custody.uid === control.uid && custody.gid === control.gid && custody.mode === 0o700);
      requireInPlace(runtime.uid === control.uid &&
        ((runtime.gid === control.gid && (runtime.mode === 0o700 || runtime.mode === 0o750)) ||
          (runtime.gid === rt.gid && (runtime.mode === 0o700 || runtime.mode === 0o750))));

      const target = `adoption-permissions-${operationId}.json`;
      const entries = await session.list(custody.id);
      const existingIno = entries.get(target);
      if (existingIno === undefined) {
        requireInPlace(allowMissing && runtime.gid === control.gid && runtime.mode === 0o700);
        await session.sync(runtime.id);
        return null;
      }
      const raw = await readCustodyRecord(session, custody, target, existingIno, PERMISSIONS_LIMIT);
      const parsed = parsePermissionsRecord(raw, { descriptor: d, operationId, contextDigest });
      requireInPlace(parsed !== undefined);
      await session.flush(custody.id, target, existingIno);
      await session.sync(custody.id);
      return parsed;
    });

    if (journal === null) return Object.freeze({ status: 'permissions-restored-offline', operation_id: operationId });

    await withCustodySession(binary, [d.runtime_root], fd, async session => {
      const [runtime] = session.roots;
      await applyPermissionsJournal(session, runtime, journal, 'backward');
    });

    return Object.freeze({ status: 'permissions-restored-offline', operation_id: operationId });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_storage_uncertain');
  }
}
