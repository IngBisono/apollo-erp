import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { admissionState } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { EXECUTABLE_CACHES } from '../installation-principals.mjs';
import { assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';
import { openBuildWorkspace } from './build-workspace.mjs';

const TARGET = 'bootstrap-cache';
const INCOMPLETE = '.writing';
const CACHE_PIN_LIMIT = 4096;
const caches = Object.values(EXECUTABLE_CACHES);
const byteLimit = 8n * 1024n * 1024n;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function parseCachePublicationRecord(bytes, { installationId, operationId }) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2 || bytes.length > CACHE_PIN_LIMIT) return undefined;
  let parsed;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { return undefined; }
  const keys = ['device', 'inode', 'installation_id', 'operation_id', 'schema_version', 'state'];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
    Object.keys(parsed).sort().join() !== keys.sort().join() ||
    parsed.schema_version !== 1 || parsed.state !== 'published' ||
    parsed.installation_id !== installationId || parsed.operation_id !== operationId ||
    typeof parsed.device !== 'string' || !/^\d{1,20}$/.test(parsed.device) ||
    typeof parsed.inode !== 'string' || !/^[1-9]\d{0,19}$/.test(parsed.inode)) {
    return undefined;
  }
  return parsed;
}

export async function verifyCachePublicationPin(
  session,
  custody,
  d,
  custodyEntries,
  operationId,
  cacheInfo,
  { flush = false } = {},
) {
  const { control } = d.principals;
  const pubName = `adoption-cache-${operationId}.published`;
  const pubIno = custodyEntries.get(pubName);
  if (pubIno === undefined) return false;
  const check = info => requireCache(
    info.type === 'f' && info.uid === control.uid && info.gid === control.gid &&
      info.mode === 0o600 && info.bytes >= 2n && info.bytes <= BigInt(CACHE_PIN_LIMIT),
  );
  try {
    check(await session.stat(custody.id, pubName, pubIno));
  } catch {
    return false;
  }
  const chunks = [];
  await session.read(custody.id, pubName, pubIno, check, chunk => chunks.push(Buffer.from(chunk)));
  const parsed = parseCachePublicationRecord(Buffer.concat(chunks), {
    installationId: d.installation_id,
    operationId,
  });
  if (parsed === undefined || parsed.device !== String(cacheInfo.dev) || parsed.inode !== String(cacheInfo.ino)) {
    return false;
  }
  if (flush) {
    await session.flush(custody.id, pubName, pubIno);
    const pubStage = `${pubName}-stage`;
    const stageIno = custodyEntries.get(pubStage);
    if (stageIno !== undefined) {
      const stageInfo = await session.stat(custody.id, pubStage, stageIno);
      requireCache(stageInfo.type === 'f' && stageInfo.uid === control.uid && stageInfo.gid === control.gid &&
        stageInfo.mode === 0o600 && stageInfo.bytes <= BigInt(CACHE_PIN_LIMIT));
      await session.remove(custody.id, pubStage, stageIno);
    }
  }
  return true;
}

function requireCache(condition) {
  if (!condition) throw profileFailure('adoption_cache_uncertain');
}

function requireMetadata(info, type, uid, gid, mode) {
  requireCache(info.type === type && info.uid === uid && info.gid === gid && info.mode === mode);
}

async function verifiedBytes(session, directory, name, inode, expected, mode) {
  const validate = info => {
    requireMetadata(info, 'f', directory.uid, directory.gid, mode);
    requireCache(info.bytes > 0n && info.bytes <= byteLimit);
  };
  validate(await session.stat(directory.id, name, inode));
  const chunks = [];
  await session.read(directory.id, name, inode, validate, chunk => chunks.push(Buffer.from(chunk)));
  const bytes = Buffer.concat(chunks);
  requireCache(digest(bytes) === expected);
  return bytes;
}

async function entriesOf(session, directory) {
  const entries = await session.list(directory.id);
  requireCache([...entries.keys()].every(name => caches.includes(name)));
  return entries;
}

async function verifyComplete(session, directory, expected, mode, { flush = false } = {}) {
  const entries = await entriesOf(session, directory);
  requireCache(entries.size === caches.length);
  const files = new Map();
  for (const name of caches) {
    const inode = entries.get(name);
    files.set(name, await verifiedBytes(session, directory, name, inode, expected[name], mode));
    if (flush) await session.flush(directory.id, name, inode);
  }
  return files;
}

// Internal publication step. Expected hashes must come from the verified build
// in this custody operation, never from scanning the candidate or destination.
// Callers must maintain the host and SQL fences through first start.
export async function publishAdoptionCaches({ descriptor: d, binary, operationId, expected, contextDigest }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, d);
    requireCache(admissionState(d) === 'offline' && typeof operationId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId) &&
      typeof contextDigest === 'string' && /^[a-f0-9]{64}$/.test(contextDigest));
    requireCache(expected && Object.keys(expected).length === caches.length &&
      caches.every(name => Object.hasOwn(expected, name) && typeof expected[name] === 'string' &&
        /^[a-f0-9]{64}$/.test(expected[name])));
    const { control, runtime } = d.principals;
    for (const path of [d.custody_root, d.runtime_root]) assertPhysicalPath(path, 'directory');
    assertRootPath(dirname(d.custody_root));
    assertRootPath(dirname(d.runtime_root));
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, root] = session.roots;
      requireMetadata(custody, 'd', control.uid, control.gid, 0o700);
      requireMetadata(root, 'd', control.uid, runtime.gid, 0o750);

      const workspace = await openBuildWorkspace(session, custody, d, operationId, contextDigest);
      requireCache(workspace?.directory !== undefined);
      const work = workspace.directory;
      const sourceIno = (await session.list(work.id)).get(TARGET);
      requireCache(sourceIno !== undefined);
      const source = await session.dir(work.id, TARGET, sourceIno);
      requireMetadata(source, 'd', control.uid, control.gid, 0o700);
      const files = await verifyComplete(session, source, expected, 0o600);

      const candidate = `adoption-cache-${operationId}`;
      const staged = (await session.list(custody.id)).get(candidate);
      const published = (await session.list(root.id)).get(TARGET);
      if (published !== undefined) {
        requireCache(staged === undefined);
        const result = await session.dir(root.id, TARGET, published);
        requireMetadata(result, 'd', control.uid, runtime.gid, 0o750);
        const custodyEntries = await session.list(custody.id);
        requireCache(await verifyCachePublicationPin(session, custody, d, custodyEntries, operationId, result, { flush: true }));
        await verifyComplete(session, result, expected, 0o640, { flush: true });
        await session.sync(result.id);
        await session.sync(root.id);
        await session.sync(custody.id);
        return;
      }

      let target;
      if (staged !== undefined) {
        target = await session.dir(custody.id, candidate, staged);
        // mkdirat starts at 0700 and fchown precedes fchmod. Only discard an
        // empty directory consistent with an interruption before fchmod.
        if (target.mode === 0o700 && target.uid === control.uid &&
            [control.gid, runtime.gid].includes(target.gid)) {
          requireCache((await session.list(target.id)).size === 0);
          await session.remove(custody.id, candidate, target.ino);
          target = undefined;
        }
      }
      target ??= await session.mkdir(custody.id, candidate, runtime.gid, 0o750);
      requireMetadata(target, 'd', control.uid, runtime.gid, 0o750);
      const present = await session.list(target.id);
      requireCache([...present.keys()].every(name => name === INCOMPLETE || caches.includes(name)));
      // The adapter writes directly to the name it opens. A controller loss
      // can leave that file incomplete, so only complete verified files get
      // their final names. The single unfinished file can be discarded.
      const incomplete = present.get(INCOMPLETE);
      if (incomplete !== undefined) {
        const info = await session.stat(target.id, INCOMPLETE, incomplete);
        requireCache(info.type === 'f' && info.uid === control.uid &&
          [control.gid, runtime.gid].includes(info.gid) && [0o600, 0o640].includes(info.mode) && info.bytes <= byteLimit);
        await session.remove(target.id, INCOMPLETE, incomplete);
      }
      for (const [name, bytes] of files) {
        if (present.has(name)) {
          await verifiedBytes(session, target, name, present.get(name), expected[name], 0o640);
        } else {
          const file = await session.write(target.id, INCOMPLETE, runtime.gid, 0o640, bytes.length, [bytes]);
          await verifiedBytes(session, target, INCOMPLETE, file.ino, expected[name], 0o640);
          await session.flush(target.id, INCOMPLETE, file.ino);
          await session.rename(target.id, INCOMPLETE, file.ino, target.id, name);
        }
      }
      await verifyComplete(session, target, expected, 0o640, { flush: true });
      await session.sync(target.id);
      // Pin the staged cache directory's device/inode before publishing it so
      // rollback never claims a foreign bootstrap-cache directory.
      const custodyEntries = await session.list(custody.id);
      const pubName = `adoption-cache-${operationId}.published`;
      const pubStage = `${pubName}-stage`;
      const existingPub = custodyEntries.get(pubName);
      if (existingPub !== undefined) {
        requireCache(await verifyCachePublicationPin(session, custody, d, custodyEntries, operationId, target, { flush: true }));
        await session.sync(custody.id);
      } else {
        const existingStage = custodyEntries.get(pubStage);
        if (existingStage !== undefined) {
          const info = await session.stat(custody.id, pubStage, existingStage);
          requireCache(info.type === 'f' && info.uid === control.uid && info.gid === control.gid &&
            info.mode === 0o600 && info.bytes <= BigInt(CACHE_PIN_LIMIT));
          await session.remove(custody.id, pubStage, existingStage);
        }
        const pinPayload = Buffer.from(JSON.stringify({
          schema_version: 1,
          installation_id: d.installation_id,
          operation_id: operationId,
          state: 'published',
          device: String(target.dev),
          inode: String(target.ino),
        }), 'utf8');
        requireCache(pinPayload.length <= CACHE_PIN_LIMIT);
        const pinFile = await session.write(custody.id, pubStage, control.gid, 0o600, pinPayload.length, [pinPayload]);
        await session.flush(custody.id, pubStage, pinFile.ino);
        await session.rename(custody.id, pubStage, pinFile.ino, custody.id, pubName);
      }
      await session.rename(custody.id, candidate, target.ino, root.id, TARGET);
    });
    return Object.freeze({ status: 'caches-published-offline', operation_id: operationId });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_cache_uncertain');
  }
}
