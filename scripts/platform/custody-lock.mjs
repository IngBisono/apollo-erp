import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync } from 'node:fs';
import { isProfileError, profileFailure } from './systemd-profile.mjs';

// ADR-0027: one custody lock per installation. The lock is an exclusive flock(2)
// on the open custody directory, so a crash releases it and no lock file can go
// stale. Every path that closes, reopens or reconciles admission acquires it
// through acquireCustodyLock and nothing else.
//
// Node has no flock binding. flock(1) locks the open file description that this
// process shares with it through the inherited descriptor, so the lock outlives
// the helper and lasts exactly as long as this process keeps the descriptor open.
//
// Two failures stay apart. `custody_locked` means flock itself reported the
// conflict (exit status CONFLICT, which no other failure of flock uses): another
// process holds the lock. `custody_unavailable` means the lock could not be
// acquired for any other reason (no directory, wrong owner, no flock, timeout of
// the helper), so nothing is known about who holds it. The lock is bound to the
// identity (dev, ino) of the directory it was taken on: a directory swapped for
// another one under the same path voids it.

const live = new WeakMap();
const FLOCK = '/usr/bin/flock';
const CONFLICT = 100;

function sameDirectory(path, identity) {
  let info;
  try { info = lstatSync(path); } catch { return false; }
  return info.isDirectory() && info.dev === identity.dev && info.ino === identity.ino;
}

export function acquireCustodyLock(d, { waitMs = 0 } = {}) {
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 600_000) throw profileFailure('unit_invalid');
  const { control } = d.principals;
  let fd;
  let identity;
  try {
    fd = openSync(d.custody_root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const info = fstatSync(fd);
    if (!info.isDirectory() || info.uid !== control.uid) throw profileFailure('custody_unavailable');
    const args = waitMs > 0 ? ['-x', '-E', String(CONFLICT), '-w', String(Math.ceil(waitMs / 1000)), '3']
      : ['-x', '-E', String(CONFLICT), '-n', '3'];
    const result = spawnSync(FLOCK, args, { stdio: ['ignore', 'ignore', 'ignore', fd],
      env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: waitMs + 10_000 });
    if (result.error || result.signal) throw profileFailure('custody_unavailable');
    if (result.status === CONFLICT) throw profileFailure('custody_locked');
    if (result.status !== 0) throw profileFailure('custody_unavailable');
    identity = { dev: info.dev, ino: info.ino };
    // The path may have been replaced while the lock was awaited.
    if (!sameDirectory(d.custody_root, identity)) throw profileFailure('custody_unavailable');
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    throw isProfileError(error) ? error : profileFailure('custody_unavailable');
  }
  let released = false;
  const lock = Object.freeze({
    custody: d.custody_root,
    release() {
      if (released) return;
      released = true;
      live.delete(lock);
      closeSync(fd);
    },
  });
  live.set(lock, { ...identity, fd });
  return lock;
}

// Functions that must run under the lock call this with the handle they were given.
// It also proves that the path still names the directory the lock was taken on.
export function assertCustodyLock(lock, d) {
  const identity = live.get(lock);
  if (identity === undefined || lock.custody !== d.custody_root) throw profileFailure('unit_invalid');
  if (!sameDirectory(d.custody_root, identity)) throw profileFailure('custody_unavailable');
}

export function custodyLockDescriptor(lock, d) {
  assertCustodyLock(lock, d);
  return live.get(lock).fd;
}

export async function withCustodyLock(d, operation, options) {
  const lock = acquireCustodyLock(d, options);
  try { return await operation(lock); } finally { lock.release(); }
}
