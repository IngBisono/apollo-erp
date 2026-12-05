import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pin } from '../../core/runtime.mjs';
import { assertPhysicalPath, validateDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { backupFailure, backupRelativePath, ownedTree, pathsOverlap, physicalFile, readOwnedFile, readSmallOwnedFile, unchangedFile } from './files.mjs';

const MAGIC = Buffer.from('APOLLO-BACKUP-1\n');
const MANIFEST_LIMIT = 4 * 1024 * 1024;
export const FILE_LIMIT = 10000;
const IDENTITY_KEYS = ['schema_version', 'operator_id', 'installation_id', 'environment', 'database_name',
  'runtime_role', 'key_reference', 'app_key_fingerprint', 'release_sha', 'core_revision'];
const HEX64 = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// Upper bound of the serialized manifest that `sealBackup()` would write for a tree
// of attachments. The envelope assumes the longest runtime role (a PostgreSQL
// identifier) and a full SHA-256; every entry assumes a safe-integer size, so the
// estimate never falls below the real size. The importer admits only trees that fit.
export function manifestBudget(descriptor) {
  const text = value => Buffer.byteLength(canonical(value));
  const entry = path => text({ path, file: '00000.enc', bytes: Number.MAX_SAFE_INTEGER, sha256: '0'.repeat(64),
    iv: '0'.repeat(24), tag: '0'.repeat(32) }) + 1;
  const identity = { schema_version: 1, operator_id: descriptor.operator_id, installation_id: descriptor.installation_id,
    environment: descriptor.environment, database_name: descriptor.database_name, runtime_role: 'r'.repeat(63),
    key_reference: descriptor.key_reference, app_key_fingerprint: '0'.repeat(64),
    release_sha: descriptor.release_sha ?? '0'.repeat(40), core_revision: descriptor.core_revision ?? '0'.repeat(40) };
  let used = text({ schema_version: 1, identity, snapshot_id: '0'.repeat(36), created_at: '0'.repeat(24), files: [] });
  used += entry('database.dump');
  return { admit: path => (used += entry(path)) <= MANIFEST_LIMIT, used: () => used };
}

function record(value, keys) {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) backupFailure();
  const properties = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(properties).length !== keys.length || keys.some(key => !properties[key]?.enumerable || !Object.hasOwn(properties[key], 'value'))) backupFailure();
  return Object.fromEntries(keys.map(key => [key, properties[key].value]));
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function identitySnapshot(value) {
  const identity = record(value, IDENTITY_KEYS);
  const fields = IDENTITY_KEYS.filter(key => key !== 'schema_version');
  if (identity.schema_version !== 1 || fields.some(key => typeof identity[key] !== 'string' || /[\x00-\x1f\x7f]/.test(identity[key])) ||
    !/^[a-z0-9][a-z0-9-]{2,63}$/.test(identity.operator_id) || !UUID.test(identity.installation_id) ||
    !['local', 'preview', 'staging'].includes(identity.environment) || !/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(identity.database_name) ||
    !/^[A-Za-z_][A-Za-z0-9_$]{0,62}$/.test(identity.runtime_role) || !/^keyref:[A-Za-z0-9][A-Za-z0-9._/-]{0,95}$/.test(identity.key_reference) ||
    identity.key_reference.slice(7).split('/').some(part => ['', '.', '..'].includes(part)) || !HEX64.test(identity.app_key_fingerprint) ||
    !/^[a-f0-9]{40}$/.test(identity.release_sha) || identity.core_revision !== pin) backupFailure();
  return Object.freeze(identity);
}

export function makeBackupIdentity(descriptor, runtimeRole, appKeyFingerprint) {
  try {
    const d = validateDeploymentDescriptor(descriptor);
    return identitySnapshot({ schema_version: 1, operator_id: d.operator_id, installation_id: d.installation_id,
      environment: d.environment, database_name: d.database_name, runtime_role: runtimeRole, key_reference: d.key_reference,
      app_key_fingerprint: appKeyFingerprint, release_sha: d.release_sha, core_revision: d.core_revision });
  } catch { backupFailure(); }
}
function derivedKeys(key, identity) {
  if (!Buffer.isBuffer(key) || key.length !== 32 || createHash('sha256').update(key).digest('hex') === identity.app_key_fingerprint) backupFailure();
  const salt = createHash('sha256').update(canonical(identity)).digest();
  return ['manifest', 'file'].map(purpose => Buffer.from(hkdfSync('sha256', key, salt, `apollo-operator-backup/v1/${purpose}`, 32)));
}
function aad(snapshot, path) { return Buffer.from(canonical({ snapshot_id: snapshot, path })); }
function digestStream() {
  let bytes = 0; const hash = createHash('sha256');
  return { stream: new Transform({ transform(chunk, _encoding, next) {
    bytes += chunk.length;
    if (!Number.isSafeInteger(bytes)) { next(new Error('Backup size unavailable.')); return; }
    hash.update(chunk); next(null, chunk);
  } }), result: () => ({ bytes, sha256: hash.digest('hex') }) };
}
const discard = () => new Writable({ write(_chunk, _encoding, next) { next(); } });
function noFileAncestors(entries) {
  const paths = new Set(entries.map(entry => entry.path.toLowerCase()));
  return entries.every(entry => {
    const parts = entry.path.toLowerCase().split('/');
    return parts.every((_part, index) => index === 0 || !paths.has(parts.slice(0, index).join('/')));
  });
}

function inputFiles(files, directory) {
  if (!Array.isArray(files) || files.length < 1 || files.length > FILE_LIMIT) backupFailure();
  const entries = files.map(value => {
    const { path, source } = record(value, ['path', 'source']);
    backupRelativePath(path); physicalFile(source);
    const difference = relative(directory, source);
    if (!difference || (!isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`))) backupFailure();
    return Object.freeze({ path, source });
  }).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (entries[0].path !== 'database.dump' || new Set(entries.map(entry => entry.path.toLowerCase())).size !== entries.length) backupFailure();
  if (!noFileAncestors(entries)) backupFailure();
  return entries;
}

export async function sealBackup({ directory, identity, key, files, signal, beforeCommit }) {
  let tree; let keys;
  try {
    signal?.throwIfAborted();
    identity = identitySnapshot(identity); keys = derivedKeys(key, identity);
    const entries = inputFiles(files, directory);
    tree = ownedTree(directory);
    const snapshot = randomUUID(); const metadata = [];
    for (const [index, entry] of entries.entries()) {
      const file = `${String(index).padStart(5, '0')}.enc`;
      const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', keys[1], iv, { authTagLength: 16 });
      cipher.setAAD(aad(snapshot, entry.path));
      let source; let output;
      try {
        source = readOwnedFile(entry.source); const digest = digestStream();
        output = tree.file(file);
        await pipeline(source.stream, digest.stream, cipher, output.stream, { signal });
        unchangedFile(entry.source, source.before);
        const result = digest.result();
        if (BigInt(result.bytes) !== source.before.size) backupFailure();
        metadata.push(Object.freeze({ path: entry.path, file, ...result, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') }));
      } finally { source?.stream.destroy(); output?.stream.destroy(); }
    }
    if (beforeCommit) await beforeCommit();
    signal?.throwIfAborted();
    const manifest = { schema_version: 1, identity, snapshot_id: snapshot, created_at: new Date().toISOString(), files: metadata };
    const plain = Buffer.from(canonical(manifest));
    if (plain.length > MANIFEST_LIMIT) backupFailure();
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', keys[0], iv, { authTagLength: 16 });
    cipher.setAAD(MAGIC);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const output = tree.file('manifest.bin');
    await pipeline([Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted])], output.stream, { signal });
    tree.checkRoot();
    tree.sync();
    return Object.freeze({ snapshot_id: snapshot, file_count: metadata.length });
  } catch {
    if (tree) { try { tree.cleanup(); } catch { backupFailure('backup_cleanup_required'); } }
    backupFailure();
  } finally { keys?.forEach(part => part.fill(0)); }
}

function readManifest(directory, identity, manifestKey) {
  assertPhysicalPath(directory, 'directory');
  const path = join(directory, 'manifest.bin'); const before = physicalFile(path);
  if (before.size < BigInt(MAGIC.length + 29) || before.size > BigInt(MANIFEST_LIMIT + MAGIC.length + 28)) backupFailure();
  const input = readSmallOwnedFile(path, MANIFEST_LIMIT + MAGIC.length + 28);
  if (!input.subarray(0, MAGIC.length).equals(MAGIC)) backupFailure();
  const decipher = createDecipheriv('aes-256-gcm', manifestKey, input.subarray(MAGIC.length, MAGIC.length + 12), { authTagLength: 16 });
  decipher.setAAD(MAGIC); decipher.setAuthTag(input.subarray(MAGIC.length + 12, MAGIC.length + 28));
  const plain = Buffer.concat([decipher.update(input.subarray(MAGIC.length + 28)), decipher.final()]);
  const manifest = record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)), ['schema_version', 'identity', 'snapshot_id', 'created_at', 'files']);
  if (manifest.schema_version !== 1 || canonical(identitySnapshot(manifest.identity)) !== canonical(identity) || !UUID.test(manifest.snapshot_id) ||
    typeof manifest.created_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(manifest.created_at) ||
    !Number.isFinite(Date.parse(manifest.created_at)) || new Date(manifest.created_at).toISOString() !== manifest.created_at ||
    !Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > FILE_LIMIT) backupFailure();
  const paths = new Set();
  manifest.files = manifest.files.map((value, index) => {
    const file = record(value, ['path', 'file', 'bytes', 'sha256', 'iv', 'tag']);
    backupRelativePath(file.path);
    if ((index === 0 && file.path !== 'database.dump') || (index > 0 && manifest.files[index - 1].path >= file.path) || paths.has(file.path.toLowerCase()) ||
      file.file !== `${String(index).padStart(5, '0')}.enc` || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || !HEX64.test(file.sha256) ||
      typeof file.iv !== 'string' || !/^[a-f0-9]{24}$/.test(file.iv) || typeof file.tag !== 'string' || !/^[a-f0-9]{32}$/.test(file.tag)) backupFailure();
    paths.add(file.path.toLowerCase());
    if (physicalFile(join(directory, file.file)).size !== BigInt(file.bytes)) backupFailure();
    return Object.freeze(file);
  });
  if (!noFileAncestors(manifest.files)) backupFailure();
  const names = readdirSync(directory).sort();
  if (names.join('\0') !== [...manifest.files.map(file => file.file), 'manifest.bin'].sort().join('\0')) backupFailure();
  return { manifest: Object.freeze({ ...manifest, files: Object.freeze(manifest.files) }),
    manifestSha256: createHash('sha256').update(plain).digest('hex') };
}

async function decryptFile(directory, manifest, entry, fileKey, destination, signal) {
  const source = readOwnedFile(join(directory, entry.file));
  const decipher = createDecipheriv('aes-256-gcm', fileKey, Buffer.from(entry.iv, 'hex'), { authTagLength: 16 });
  decipher.setAAD(aad(manifest.snapshot_id, entry.path)); decipher.setAuthTag(Buffer.from(entry.tag, 'hex'));
  const digest = digestStream();
  await pipeline(source.stream, decipher, digest.stream, destination, { signal });
  unchangedFile(join(directory, entry.file), source.before);
  const result = digest.result();
  if (result.bytes !== entry.bytes || result.sha256 !== entry.sha256) backupFailure();
}
async function verified(directory, identity, key, signal) {
  identity = identitySnapshot(identity); const keys = derivedKeys(key, identity);
  try {
    signal?.throwIfAborted();
    const { manifest, manifestSha256 } = readManifest(directory, identity, keys[0]);
    for (const entry of manifest.files) await decryptFile(directory, manifest, entry, keys[1], discard(), signal);
    return { manifest, manifestSha256, keys };
  } catch { keys.forEach(part => part.fill(0)); backupFailure(); }
}
export async function verifyBackupDetails({ directory, identity, key, signal }) {
  const { manifest, manifestSha256, keys } = await verified(directory, identity, key, signal);
  keys.forEach(part => part.fill(0));
  return { manifest, manifestSha256 };
}
export async function verifyBackup(options) {
  try { return (await verifyBackupDetails(options)).manifest; }
  catch { backupFailure(); }
}
export async function openBackupWorkspace({ directory, identity, key, destination, signal }) {
  let tree; let keys;
  try {
    const result = await verified(directory, identity, key, signal); keys = result.keys;
    if (pathsOverlap(directory, destination)) backupFailure();
    tree = ownedTree(destination);
    for (const entry of result.manifest.files) await decryptFile(directory, result.manifest, entry, keys[1], tree.file(entry.path).stream, signal);
    tree.checkRoot();
    return Object.freeze({ manifest: result.manifest, manifestSha256: result.manifestSha256, discard: () => {
      try { tree.cleanup(); } catch { backupFailure('backup_cleanup_required'); }
    } });
  } catch {
    if (tree) { try { tree.cleanup(); } catch { backupFailure('backup_cleanup_required'); } }
    backupFailure();
  } finally { keys?.forEach(part => part.fill(0)); }
}

export async function openBackup(options) {
  return (await openBackupWorkspace(options)).manifest;
}
