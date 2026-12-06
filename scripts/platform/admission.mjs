import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs';
import { acquireCustodyLock, assertCustodyLock } from './custody-lock.mjs';
import { isProfileError, profileFailure, profilePaths } from './systemd-profile.mjs';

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

function marker(d) {
  const paths = profilePaths(d);
  directory(paths, d.principals.control);
  return inspect(paths.marker, d.principals.control);
}

export function admissionClosed(d) {
  return marker(d) !== null;
}

// 'open' (no marker), 'closed' (empty marker) or 'offline' (a marker that keeps
// the reason of an offline restore).
export function admissionState(d) {
  const existing = marker(d);
  if (!existing) return 'open';
  return existing.size === 0 ? 'closed' : 'offline';
}

// A single byte distinguishes adoption even if the controller dies during a
// write. Other recovery paths must leave an adoption marker in place.
export function admissionHeldForAdoption(d, lock) {
  assertCustodyLock(lock, d);
  const existing = marker(d);
  if (!existing?.size) return false;
  let fd;
  try {
    fd = openSync(profilePaths(d).marker, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const current = fstatSync(fd);
    if (current.dev !== existing.dev || current.ino !== existing.ino || current.size !== existing.size) {
      throw profileFailure('admission_invalid');
    }
    const reason = Buffer.alloc(1);
    if (readSync(fd, reason, 0, 1, 0) !== 1) throw profileFailure('admission_invalid');
    return reason[0] === 65;
  } catch { throw profileFailure('admission_invalid'); }
  finally { if (fd !== undefined) closeSync(fd); }
}

// Idempotent. Requires the custody lock handle of this installation.
export function closeAdmission(d, lock) {
  assertCustodyLock(lock, d);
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
    if (isProfileError(error)) throw error;
    throw profileFailure('admission_invalid');
  } finally { if (fd !== undefined) closeSync(fd); }
  syncDirectory(paths.admission);
  return true;
}

// A nonempty marker survives reconciliation with a negative journal verdict.
// A short write also means closed, so an interruption cannot erase the reason.
export function retainOfflineAdmission(d, lock, adoption = false) {
  assertCustodyLock(lock, d);
  const previous = marker(d);
  if (!previous) throw profileFailure('admission_invalid');
  let fd;
  try {
    fd = openSync(profilePaths(d).marker, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== previous.dev || info.ino !== previous.ino || info.nlink !== 1 ||
        info.mode !== previous.mode || info.uid !== previous.uid || info.gid !== previous.gid) {
      throw profileFailure('admission_invalid');
    }
    const reason = Buffer.from(adoption ? 'A' : 'restore-offline\n', 'utf8');
    if (info.size === 0 && writeSync(fd, reason) !== reason.length) {
      throw profileFailure('admission_invalid');
    }
    fsyncSync(fd);
  } catch {
    throw profileFailure('admission_invalid');
  } finally { if (fd !== undefined) closeSync(fd); }
}

function syncDirectory(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function openAdmission(d, lock) {
  assertCustodyLock(lock, d);
  const paths = profilePaths(d);
  directory(paths, d.principals.control);
  if (!inspect(paths.marker, d.principals.control)) return false;
  unlinkSync(paths.marker);
  syncDirectory(paths.admission);
  return true;
}

// Decide under the custody lock. `journalPending` may be a function so that the
// journal is read after the lock is held, never before.
function reconcileUnder(d, lock, journalPending, ownedByCaller) {
  const pending = typeof journalPending === 'function' ? journalPending() : journalPending;
  if (typeof pending !== 'boolean') throw profileFailure('unit_invalid');
  const existing = marker(d);
  if (pending) {
    if (!existing) closeAdmission(d, lock);
    throw profileFailure('admission_closed');
  }
  if (!existing) return 'open';
  if (existing.size !== 0) throw profileFailure('admission_closed');
  // The caller's own operation owns a marker it closed under its lock.
  if (ownedByCaller) return 'closed';
  openAdmission(d, lock);
  return 'reconciled';
}

// Run at the start of every operation. With the caller's lock the marker belongs
// to the caller's operation. Without one, the lock is taken without blocking.
// Only flock's own conflict report (`custody_locked`) means that somebody else
// holds it: their backup or restore owns the marker and nothing is removed. Any
// other failure to acquire it (`custody_unavailable`) is propagated, because
// then nothing is known about the holder. A marker is residual only when the lock
// is free and no journal is pending. Every branch that cannot prove an open and
// consistent state fails closed: a pending journal never yields `open`, and an
// absent marker under a lock held elsewhere is `admission_closed`, not `open`.
export function reconcileAdmission(d, { lock, journalPending }) {
  if (typeof journalPending !== 'boolean' && typeof journalPending !== 'function') throw profileFailure('unit_invalid');
  if (lock !== undefined) {
    assertCustodyLock(lock, d);
    return reconcileUnder(d, lock, journalPending, true);
  }
  let acquired;
  try { acquired = acquireCustodyLock(d); }
  catch (error) {
    if (error?.code !== 'custody_locked') throw error;
    // Held elsewhere. A journal already known to be pending is not open, whoever
    // holds the lock. The marker is not restored without the lock; the holder owns it.
    if (journalPending === true || !admissionClosed(d)) throw profileFailure('admission_closed');
    return 'closed';
  }
  try { return reconcileUnder(d, acquired, journalPending, false); } finally { acquired.release(); }
}

export function assertAdmissionOpen(d) {
  if (admissionClosed(d)) throw profileFailure('admission_closed');
}
