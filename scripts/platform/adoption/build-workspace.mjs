import { randomUUID } from 'node:crypto';
import { ADAPTER_LIMITS } from '../backup/custody-session.mjs';
import { profileFailure } from '../systemd-profile.mjs';

const RECORD_LIMIT = 4096n;
const ALLOCATION_PREFIX = '.allocate-';
const OPERATION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function buildWorkspaceName(operationId) {
  return `adoption-build-${operationId}`;
}

function requireWorkspace(condition) {
  if (!condition) throw profileFailure('adoption_cache_uncertain');
}

function workspaceMetadata(info, control) {
  return info.type === 'd' && info.uid === control.uid && info.gid === control.gid && info.mode === 0o700;
}

// The pin precedes use of the workspace. A loss before the pin is published
// can strand an allocation, so retry leaves it alone and allocates a new one.
export async function openBuildWorkspace(session, custody, d, operationId, contextDigest, { create = false } = {}) {
  requireWorkspace(OPERATION_ID.test(operationId) && /^[a-f0-9]{64}$/.test(contextDigest));
  const { control } = d.principals;
  const name = buildWorkspaceName(operationId);
  const record = `${name}.json`;
  const entries = await session.list(custody.id);
  let recordIno = entries.get(record);
  let proof;
  if (recordIno === undefined) {
    if (!create) return undefined;
    requireWorkspace(!entries.has(name));
    const allocation = `${name}${ALLOCATION_PREFIX}${randomUUID()}`;
    const fresh = await session.mkdir(custody.id, allocation, control.gid, 0o700);
    requireWorkspace(workspaceMetadata(fresh, control));
    proof = {
      schema_version: 1, installation_id: d.installation_id, operation_id: operationId, context_digest: contextDigest,
      allocation, device: fresh.dev, inode: fresh.ino,
    };
    const bytes = Buffer.from(JSON.stringify(proof));
    const pending = 'workspace-pin';
    const file = await session.write(fresh.id, pending, control.gid, 0o600, bytes.length, [bytes]);
    await session.flush(fresh.id, pending, file.ino);
    await session.rename(fresh.id, pending, file.ino, custody.id, record);
    recordIno = file.ino;
    entries.set(allocation, fresh.ino);
  } else {
    const validate = info => requireWorkspace(info.type === 'f' && info.uid === control.uid &&
      info.gid === control.gid && info.mode === 0o600 && info.bytes > 0n && info.bytes <= RECORD_LIMIT);
    validate(await session.stat(custody.id, record, recordIno));
    const chunks = [];
    await session.read(custody.id, record, recordIno, validate, chunk => chunks.push(Buffer.from(chunk)));
    try { proof = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { requireWorkspace(false); }
    const prefix = `${name}${ALLOCATION_PREFIX}`;
    requireWorkspace(proof?.schema_version === 1 && proof.installation_id === d.installation_id &&
      proof.operation_id === operationId && proof.context_digest === contextDigest &&
      typeof proof.allocation === 'string' && proof.allocation.startsWith(prefix) &&
      OPERATION_ID.test(proof.allocation.slice(prefix.length)) &&
      typeof proof.device === 'string' && /^\d{1,20}$/.test(proof.device) &&
      typeof proof.inode === 'string' && /^[1-9]\d{0,19}$/.test(proof.inode));
  }

  const located = entries.has(name) ? name : proof.allocation;
  const inode = entries.get(located);
  if (inode === undefined) {
    requireWorkspace(!create);
    return { record, recordIno };
  }
  const info = await session.stat(custody.id, located, inode);
  requireWorkspace(workspaceMetadata(info, control) && info.dev === proof.device && info.ino === proof.inode);
  if (create && located !== name) {
    await session.rename(custody.id, located, inode, custody.id, name);
    return { name, directory: await session.dir(custody.id, name, inode), record, recordIno };
  }
  return { name: located, directory: await session.dir(custody.id, located, inode), record, recordIno };
}

export async function removeBuildTree(session, parent, name, inode, { control, runtime }, depth = 0) {
  requireWorkspace(depth < ADAPTER_LIMITS.depth);
  const info = await session.stat(parent.id, name, inode);
  const isDirectory = info.type === 'd';
  // Laravel can leave regular files at 0700 if PHP stops before normalization.
  const privateModes = isDirectory ? [0o700] : [0o600, 0o700];
  const stagingModes = isDirectory ? [0o700, 0o750] : [0o600, 0o640];
  requireWorkspace((isDirectory || info.type === 'f') && info.uid === control.uid &&
    ((info.gid === control.gid && privateModes.includes(info.mode)) ||
     (info.gid === runtime.gid && stagingModes.includes(info.mode))));
  if (isDirectory) {
    const directory = await session.dir(parent.id, name, inode);
    for (const [child, childIno] of await session.list(directory.id)) {
      await removeBuildTree(session, directory, child, childIno, { control, runtime }, depth + 1);
    }
  }
  await session.remove(parent.id, name, inode);
}

export async function cleanupBuildWorkspace(session, custody, d, operationId, contextDigest) {
  const workspace = await openBuildWorkspace(session, custody, d, operationId, contextDigest);
  if (workspace === undefined) return;
  if (workspace.directory !== undefined) {
    await removeBuildTree(session, custody, workspace.name, workspace.directory.ino, d.principals);
    // Make removal of the pinned directory durable before dropping its proof.
    await session.sync(custody.id);
  }
  await session.remove(custody.id, workspace.record, workspace.recordIno);
  await session.sync(custody.id);
}
