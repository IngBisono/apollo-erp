import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, unlinkSync } from 'node:fs';
import { profileFailure, profilePaths } from './systemd-profile.mjs';

// ADR-0027 "Marcador de admision". The marker is a regular `ctl:ctl` 0600 file
// in a `ctl:ctl` 0750 directory below a root-owned parent, never a symlink.
// Every runtime unit asserts its absence, so a closed marker fails `start`.

function inspect(path, control) {
  let info;
  try { info = lstatSync(path); }
  catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw profileFailure('admission_invalid');
  }
  if (!info.isFile() || info.nlink !== 1 || info.uid !== control.uid || info.gid !== control.gid ||
    (info.mode & 0o7777) !== 0o600) throw profileFailure('admission_invalid');
  return info;
}

function directory(paths, control) {
  let info;
  try { info = lstatSync(paths.admission); } catch { throw profileFailure('admission_invalid'); }
  if (!info.isDirectory() || info.uid !== control.uid || info.gid !== control.gid || (info.mode & 0o7777) !== 0o750) {
    throw profileFailure('admission_invalid');
  }
}

export function admissionClosed(d) {
  const paths = profilePaths(d);
  directory(paths, d.principals.control);
  return inspect(paths.marker, d.principals.control) !== null;
}

// Idempotent. The caller holds the custody lock before closing.
export function closeAdmission(d) {
  const paths = profilePaths(d);
  const { control } = d.principals;
  directory(paths, control);
  if (inspect(paths.marker, control)) return false;
  let fd;
  try {
    fd = openSync(paths.marker, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const info = fstatSync(fd);
    if (info.uid !== control.uid || info.gid !== control.gid || (info.mode & 0o7777) !== 0o600) {
      throw profileFailure('admission_invalid');
    }
    fsyncSync(fd);
  } catch (error) {
    if (error?.code === 'SystemdProfileError') throw error;
    throw profileFailure('admission_invalid');
  } finally { if (fd !== undefined) closeSync(fd); }
  syncDirectory(paths.admission);
  return true;
}

function syncDirectory(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function openAdmission(d) {
  const paths = profilePaths(d);
  directory(paths, d.principals.control);
  if (!inspect(paths.marker, d.principals.control)) return false;
  unlinkSync(paths.marker);
  syncDirectory(paths.admission);
  return true;
}

function restorePendingMarker(d, lockHeld) {
  if (lockHeld) return closeAdmission(d);
  // Use the custody directory inode as the lock when reconciliation is called
  // outside the custody operation. No lock file can become stale after a crash.
  const fd = openSync(d.custody_root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const lock = spawnSync('/usr/bin/flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd],
      env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' } });
    if (lock.status !== 0) throw profileFailure('admission_closed');
    return closeAdmission(d);
  } finally { closeSync(fd); }
}

// lockHeld means the caller already holds the custody directory lock.
export function reconcileAdmission(d, { lockHeld, journalPending }) {
  if (typeof lockHeld !== 'boolean' || typeof journalPending !== 'boolean') throw profileFailure('unit_invalid');
  if (journalPending) {
    if (!admissionClosed(d)) restorePendingMarker(d, lockHeld);
    throw profileFailure('admission_closed');
  }
  if (!admissionClosed(d)) return 'open';
  if (lockHeld) return 'closed';
  openAdmission(d);
  return 'reconciled';
}

export function assertAdmissionOpen(d) {
  if (admissionClosed(d)) throw profileFailure('admission_closed');
}
