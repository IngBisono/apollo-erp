import { accessSync, constants } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareDeployment } from './runtime-launcher.mjs';
import { verifyRelease } from './lifecycle/release.mjs';
import { supervise } from './owner-supervision.mjs';
import { php, root, assertCheckout, assertCoreComposition } from '../core/runtime.mjs';

const self = fileURLToPath(import.meta.url);
const unavailable = (exitCode = 1) => {
  const error = new Error({
    1: 'Owner recovery unavailable.',
    2: 'Owner recovery result uncertain; reconcile the same intention.',
    3: 'Owner recovery rejected before authorization was committed.',
    4: 'Owner recovery cleanup failed.',
  }[exitCode]);
  error.exitCode = exitCode;
  error.uncertain = exitCode === 2;
  error.stack = undefined;
  return error;
};
const operationPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function fields(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const properties = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(properties).every(key => typeof key === 'string' && Object.hasOwn(properties[key], 'value')) &&
    Object.keys(properties).sort().join() === expected;
}

export function validateOwnerIntent(action, intent) {
  if (action === 'cleanup' && fields(intent, '')) return;
  if (action !== 'authorize' || !fields(intent, 'evidence_reference,expected_revision,operation_id,personally_verified,reason,user_id') ||
      intent.personally_verified !== true || typeof intent.operation_id !== 'string' || !operationPattern.test(intent.operation_id) ||
      !Number.isInteger(intent.user_id) || intent.user_id < 1 || intent.user_id > 2147483647 ||
      !Number.isInteger(intent.expected_revision) || intent.expected_revision < 0 || intent.expected_revision >= 2147483647 ||
      typeof intent.reason !== 'string' || !intent.reason.isWellFormed() || Buffer.byteLength(intent.reason) < 1 || Buffer.byteLength(intent.reason) > 2000 ||
      /\0|^[\t\n\r\v ]|[\t\n\r\v ]$/.test(intent.reason) ||
      typeof intent.evidence_reference !== 'string' || !intent.evidence_reference.isWellFormed() ||
      Buffer.byteLength(intent.evidence_reference) < 1 || Buffer.byteLength(intent.evidence_reference) > 200 ||
      /[\x00-\x1f\x7f]|^ | $/.test(intent.evidence_reference)) throw unavailable();
}

export function parseOwnerRecoveryReport(raw, action, intent) {
  try {
    validateOwnerIntent(action, intent);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > 1024) throw unavailable();
    const report = JSON.parse(raw);
    if (fields(report, 'status') &&
        (action === 'cleanup' ? report.status === 'cleanup_failed' : ['rejected', 'uncertain'].includes(report.status))) {
      return Object.freeze(report);
    }
    if (action === 'cleanup') {
      if (!fields(report, 'removed,status') || report.status !== 'cleaned' || !Number.isInteger(report.removed) || report.removed < 0 || report.removed > 1024) throw unavailable();
    } else {
      if (!fields(report, 'expires_at,operation_id,revision,status,user_id') || !['delivered', 'reconciled'].includes(report.status) ||
          report.operation_id !== intent.operation_id || report.user_id !== intent.user_id || report.revision !== intent.expected_revision + 1 ||
          typeof report.expires_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(report.expires_at)) throw unavailable();
      const date = new Date(report.expires_at);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== report.expires_at.slice(0, 19)) throw unavailable();
    }
    return Object.freeze(report);
  } catch { throw unavailable(); }
}

export function resolveOwnerRecoveryReport(raw, action, intent) {
  let report;
  try { report = parseOwnerRecoveryReport(raw, action, intent); }
  catch { throw unavailable(action === 'cleanup' ? 4 : 2); }
  if (report.status === 'rejected') throw unavailable(3);
  if (report.status === 'uncertain') throw unavailable(2);
  if (report.status === 'cleanup_failed') throw unavailable(4);
  return report;
}

function executable(name, environment) {
  if (isAbsolute(name)) { accessSync(name, constants.F_OK); return name; }
  for (const directory of (environment.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    for (const suffix of process.platform === 'win32' ? ['', '.exe'] : ['']) {
      const path = join(directory, name + suffix);
      try { accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK); return path; } catch {}
    }
  }
  throw unavailable();
}

export async function runOwnerRecovery(descriptorFile, policyFile, action, intent, timeout = 60000) {
  let environment, input, binary;
  try {
    validateOwnerIntent(action, intent);
    if (typeof policyFile !== 'string' || !isAbsolute(policyFile) || !policyFile.isWellFormed() ||
        Buffer.byteLength(policyFile) > 4096 || /[\x00-\x1f\x7f]/.test(policyFile) ||
        !Number.isInteger(timeout) || timeout < 100 || timeout > 60000) throw unavailable();
    assertCheckout(); assertCoreComposition();
    const { layout, environment: prepared } = prepareDeployment(descriptorFile);
    verifyRelease(layout.descriptor.release_sha);
    environment = prepared;
    input = JSON.stringify(intent);
    binary = executable(php, environment);
  } catch { throw unavailable(action === 'cleanup' ? 4 : 1); }
  let result;
  try {
    result = await supervise(binary, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/owner-recovery.php'), policyFile, action], input, environment, timeout);
  } catch { throw unavailable(action === 'cleanup' ? 4 : 2); }
  return resolveOwnerRecoveryReport(result.output, action, intent);
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  try {
    if (process.argv.length !== 5) throw unavailable();
    let bytes = Buffer.alloc(0);
    const timer = setTimeout(() => process.stdin.destroy(unavailable()), 15000);
    try {
      for await (const chunk of process.stdin) { bytes = Buffer.concat([bytes, chunk]); if (bytes.length > 16384) throw unavailable(); }
    } finally { clearTimeout(timer); }
    const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    console.log(JSON.stringify(await runOwnerRecovery(process.argv[2], process.argv[3], process.argv[4], input)));
  } catch (error) {
    const failure = unavailable(process.argv[4] === 'cleanup' ? 4 : error?.exitCode ?? 1);
    console.error(failure.message);
    process.exitCode = failure.exitCode;
  }
}
