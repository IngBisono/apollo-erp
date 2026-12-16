import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeSync } from 'node:fs';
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

// A prefix from the old in-place writer stays closed. It cannot establish that
// a retry owns the marker or that no adoption stages have run.
export function adoptionAdmission(d, lock) {
  assertCustodyLock(lock, d);
  const paths = profilePaths(d);
  const existing = marker(d);
  if (!existing?.size) return null;
  let fd;
  try {
    fd = openSync(paths.marker, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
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
    if (reason.length === adoptionOwnerBytes) {
      syncDirectory(paths.admission);
      return { operationId };
    }
    const phase = contents[adoptionOwnerBytes];
    const status = adoptionStatuses[phase];
    const contextDigest = contents.slice(adoptionOwnerBytes + 1);
    if (reason.length !== adoptionContextBytes || (!status && phase !== 'P') || !digestPattern.test(contextDigest)) return {};
    syncDirectory(paths.admission);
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
  if (inspect(paths.marker, control)) {
    syncDirectory(paths.admission);
    return false;
  }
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
export function retainOfflineAdmission(d, lock) {
  replaceMarker(d, lock, 'restore-offline\n', 0, { retainExisting: true });
}

export function retainAdoptionAdmission(d, lock, operationId, contextDigest) {
  if (typeof operationId !== 'string' || !operationIdPattern.test(operationId) ||
    typeof contextDigest !== 'string' || !digestPattern.test(contextDigest)) {
    throw profileFailure('admission_invalid');
  }
  replaceMarker(d, lock, `A${operationId}P${contextDigest}`, 0);
}

export function recordAdoptionOutcome(d, lock, operationId, status, contextDigest) {
  const adoption = adoptionAdmission(d, lock);
  const entry = Object.entries(adoptionStatuses).find(([, outcome]) => outcome === status);
  if (adoption?.operationId !== operationId || adoption.status !== undefined || !entry ||
    adoption.contextDigest === undefined || adoption.contextDigest !== contextDigest) {
    throw profileFailure('adoption_outcome_uncertain');
  }
  replaceMarker(d, lock, `A${operationId}${entry[0]}${contextDigest}`, adoptionContextBytes);
}

function markerStage(path, previous) {
  return `${path}.staged-${previous.dev}-${previous.ino}`;
}

function discardMarkerStage(path, previous, control) {
  // Only the reserved staging name bound to this marker in the private
  // admission directory is recoverable. It is never an admission decision.
  const staged = markerStage(path, previous);
  const info = inspect(staged, control);
  if (!info) return { staged, removed: false };
  if (info.size > adoptionContextBytes) throw profileFailure('admission_invalid');
  unlinkSync(staged);
  return { staged, removed: true };
}

export function reconcileAdoptionMarkerStage(d, lock) {
  assertCustodyLock(lock, d);
  const paths = profilePaths(d);
  const { control } = d.principals;
  const adoption = adoptionAdmission(d, lock);
  if (!adoption?.contextDigest) throw profileFailure('admission_invalid');
  const previous = marker(d);
  if (!previous) throw profileFailure('admission_invalid');
  const { removed } = discardMarkerStage(paths.marker, previous, control);
  if (!removed) return false;
  syncDirectory(paths.admission);
  return true;
}

function replaceMarker(d, lock, contents, requiredSize, { retainExisting = false } = {}) {
  assertCustodyLock(lock, d);
  const paths = profilePaths(d);
  const { control } = d.principals;
  const previous = marker(d);
  if (!previous) throw profileFailure('admission_invalid');
  if (retainExisting && previous.size !== 0) {
    syncDirectory(paths.admission);
    return;
  }
  if (previous.size !== requiredSize) throw profileFailure('admission_invalid');
  let fd;
  try {
    const { staged } = discardMarkerStage(paths.marker, previous, control);
    fd = openSync(staged, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== control.uid || info.gid !== control.gid ||
        (info.mode & 0o7777) !== 0o600) {
      throw profileFailure('admission_invalid');
    }
    const bytes = Buffer.from(contents, 'utf8');
    if (writeSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) {
      throw profileFailure('admission_invalid');
    }
    fsyncSync(fd);
    const current = marker(d);
    const stage = inspect(staged, control);
    if (current?.dev !== previous.dev || current.ino !== previous.ino || current.size !== requiredSize ||
        stage?.dev !== info.dev || stage.ino !== info.ino || stage.size !== bytes.length) {
      throw profileFailure('admission_invalid');
    }
    renameSync(staged, paths.marker);
    syncDirectory(paths.admission);
  } catch {
    throw profileFailure('admission_invalid');
  } finally { if (fd !== undefined) closeSync(fd); }
}

function syncDirectory(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    fsyncSync(fd);
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure('admission_invalid');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function openAdmission(d, lock) {
  assertCustodyLock(lock, d);
  const paths = profilePaths(d);
  directory(paths, d.principals.control);
  const previous = inspect(paths.marker, d.principals.control);
  if (!previous) return false;
  discardMarkerStage(paths.marker, previous, d.principals.control);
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
