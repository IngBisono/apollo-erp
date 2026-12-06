import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { admissionState } from '../admission.mjs';
import { withCustodySession } from '../backup/custody-session.mjs';
import { custodyLockDescriptor } from '../custody-lock.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { EXECUTABLE_CACHES } from '../installation-principals.mjs';
import { assertRootPath } from '../systemd-client.mjs';
import { isProfileError, profileFailure } from '../systemd-profile.mjs';

const TARGET = 'bootstrap-cache';
const INCOMPLETE = '.writing';
const caches = Object.values(EXECUTABLE_CACHES);
const byteLimit = 8n * 1024n * 1024n;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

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
export async function publishAdoptionCaches({ descriptor: d, binary, operationId, expected }, lock) {
  try {
    const fd = custodyLockDescriptor(lock, d);
    requireCache(admissionState(d) === 'offline' && typeof operationId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId));
    requireCache(expected && Object.keys(expected).length === caches.length &&
      caches.every(name => Object.hasOwn(expected, name) && typeof expected[name] === 'string' &&
        /^[a-f0-9]{64}$/.test(expected[name])));
    const { control, runtime } = d.principals;
    const build = join(d.custody_root, 'build', TARGET);
    for (const path of [d.custody_root, d.runtime_root, build]) assertPhysicalPath(path, 'directory');
    assertRootPath(dirname(d.custody_root));
    assertRootPath(dirname(d.runtime_root));
    assertPhysicalPath(binary, 'file');
    assertRootPath(binary, undefined, { file: true });
    await withCustodySession(binary, [d.custody_root, d.runtime_root], fd, async session => {
      const [custody, root] = session.roots;
      requireMetadata(custody, 'd', control.uid, control.gid, 0o700);
      requireMetadata(root, 'd', control.uid, runtime.gid, 0o750);

      const work = await session.dir(custody.id, 'build', (await session.list(custody.id)).get('build'));
      requireMetadata(work, 'd', control.uid, control.gid, 0o700);
      const source = await session.dir(work.id, TARGET, (await session.list(work.id)).get(TARGET));
      requireMetadata(source, 'd', control.uid, control.gid, 0o700);
      const files = await verifyComplete(session, source, expected, 0o600);

      const candidate = `adoption-cache-${operationId}`;
      const staged = (await session.list(custody.id)).get(candidate);
      const published = (await session.list(root.id)).get(TARGET);
      if (published !== undefined) {
        requireCache(staged === undefined);
        const result = await session.dir(root.id, TARGET, published);
        requireMetadata(result, 'd', control.uid, runtime.gid, 0o750);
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
      await session.rename(custody.id, candidate, target.ino, root.id, TARGET);
    });
    return Object.freeze({ status: 'caches-published-offline', operation_id: operationId });
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('adoption_cache_uncertain');
  }
}
