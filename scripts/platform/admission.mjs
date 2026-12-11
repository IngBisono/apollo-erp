import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, unlinkSync, writeSync } from 'node:fs';
import { acquireCustodyLock, assertCustodyLock } from './custody-lock.mjs';
import { isProfileError, profileFailure, profilePaths } from './systemd-profile.mjs';

const operationIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const adoptionStatuses = { A: 'adopted-offline', R: 'rolled-back-offline' };
const digestPattern = /^[a-f0-9]{64}$/;
const adoptionOwnerBytes = 37;
const adoptionContextBytes = adoptionOwnerBytes + 1 + 64;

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

// The first byte reserves the marker for adoption, even after a short write.
// An older or incomplete marker stays closed and cannot be claimed by a retry.
export function adoptionAdmission(d, lock) {
  assertCustodyLock(lock, d);
  const existing = marker(d);
  if (!existing?.size) return null;
  let fd;
  try {
    fd = openSync(profilePaths(d).marker, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const current = fstatSync(fd);
    if (current.dev !== existing.dev || current.ino !== existing.ino || current.size !== existing.size) {
      throw profileFailure('admission_invalid');
    }
    const reason = Buffer.alloc(Math.min(existing.size, adoptionContextBytes + 1));
    if (readSync(fd, reason, 0, reason.length, 0) !== reason.length) throw profileFailure('admission_invalid');
    if (reason[0] !== 65) return null;
    const contents = reason.toString('latin1');
    const operationId = contents.slice(1, adoptionOwnerBytes);
    if (!operationIdPattern.test(operationId)) return {};
    if (reason.length === adoptionOwnerBytes) return { operationId };
    const phase = contents[adoptionOwnerBytes];
    const status = adoptionStatuses[phase];
    const contextDigest = contents.slice(adoptionOwnerBytes + 1);
    if (reason.length !== adoptionContextBytes || (!status && phase !== 'P') || !digestPattern.test(contextDigest)) return {};
    return { operationId, status, contextDigest };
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
export function retainOfflineAdmission(d, lock) {
  writeMarker(d, lock, 'restore-offline\n', 0);
}

export function retainAdoptionAdmission(d, lock, operationId, contextDigest) {
  if (typeof operationId !== 'string' || !operationIdPattern.test(operationId) ||
    typeof contextDigest !== 'string' || !digestPattern.test(contextDigest)) {
    throw profileFailure('admission_invalid');
  }
  writeMarker(d, lock, `A${operationId}P${contextDigest}`, 0, 0);
}

export function recordAdoptionOutcome(d, lock, operationId, status, contextDigest) {
  const adoption = adoptionAdmission(d, lock);
  const entry = Object.entries(adoptionStatuses).find(([, outcome]) => outcome === status);
  if (adoption?.operationId !== operationId || adoption.status !== undefined || !entry ||
    adoption.contextDigest === undefined || adoption.contextDigest !== contextDigest) {
    throw profileFailure('adoption_outcome_uncertain');
  }
  // A single byte advances the outcome without replacing the verified digest.
  writeMarker(d, lock, entry[0], adoptionOwnerBytes, adoptionContextBytes);
}

function writeMarker(d, lock, contents, offset, requiredSize) {
  assertCustodyLock(lock, d);
  const previous = marker(d);
  if (!previous) throw profileFailure('admission_invalid');
  let fd;
  try {
    fd = openSync(profilePaths(d).marker, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.dev !== previous.dev || info.ino !== previous.ino || info.nlink !== 1 ||
        info.mode !== previous.mode || info.uid !== previous.uid || info.gid !== previous.gid ||
        (requiredSize !== undefined && info.size !== requiredSize)) {
      throw profileFailure('admission_invalid');
    }
    const bytes = Buffer.from(contents, 'utf8');
    if (info.size === (requiredSize ?? offset) && writeSync(fd, bytes, 0, bytes.length, offset) !== bytes.length) {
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
