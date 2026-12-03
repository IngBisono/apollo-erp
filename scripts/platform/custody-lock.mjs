import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { profileFailure } from './systemd-profile.mjs';

// ADR-0027: one custody lock per installation. The lock is an exclusive flock(2)
// on the open custody directory, so a crash releases it and no lock file can go
// stale. Every path that closes, reopens or reconciles admission acquires it
// through acquireCustodyLock and nothing else.
//
// Node has no flock binding. flock(1) locks the open file description that this
// process shares with it through the inherited descriptor, so the lock outlives
// the helper and lasts exactly as long as this process keeps the descriptor open.

const live = new WeakSet();
const FLOCK = '/usr/bin/flock';

export function acquireCustodyLock(d, { waitMs = 0 } = {}) {
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 600_000) throw profileFailure('unit_invalid');
  const { control } = d.principals;
  let fd;
  try {
    fd = openSync(d.custody_root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const info = fstatSync(fd);
    if (!info.isDirectory() || info.uid !== control.uid) throw profileFailure('custody_locked');
    const args = waitMs > 0 ? ['-x', '-w', String(Math.ceil(waitMs / 1000)), '3'] : ['-x', '-n', '3'];
    const result = spawnSync(FLOCK, args, { stdio: ['ignore', 'ignore', 'ignore', fd],
      env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, timeout: waitMs + 10_000 });
    if (result.error || result.status !== 0) throw profileFailure('custody_locked');
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    throw error?.code === 'SystemdProfileError' ? error : profileFailure('custody_locked');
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
  live.add(lock);
  return lock;
}

// Functions that must run under the lock call this with the handle they were given.
export function assertCustodyLock(lock, d) {
  if (!live.has(lock) || lock.custody !== d.custody_root) throw profileFailure('unit_invalid');
}

export async function withCustodyLock(d, operation, options) {
  const lock = acquireCustodyLock(d, options);
  try { return await operation(lock); } finally { lock.release(); }
}
