import { spawnSync } from 'node:child_process';
import { lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { assertCheckout, assertCoreComposition, php, root } from '../core/runtime.mjs';
import { EXECUTABLE_CACHES, verifyInstallationPrincipals } from './installation-principals.mjs';
import { parseObservationReport } from './lifecycle/observation-report.mjs';

const SYSTEM_KEYS = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR',
  'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']);
const COMMANDS = new Set(['apollo:about', 'config:cache', 'config:clear', 'apollo:observe', 'apollo:observe --evaluate']);

// ADR-0027: increment 3 completed handle-based writer/checkpoint retirement,
// custody checkpoint regeneration, protected executable cache publication,
// offline adoption/rollback, and verified Linux two-account first start.
// Legacy single-account prepareDeployment() stays closed for custody descriptors
// regardless of this gate; see prepareDeployment() below.
export function twoAccountProfileEnabled() {
  return true;
}

function fail(code) {
  const error = new Error(code === 'runtime_invalid'
    ? 'Deployment runtime is invalid.' : 'Deployment command failed.');
  error.name = 'DeploymentRuntimeError';
  error.code = code;
  error.stack = undefined;
  throw Object.freeze(error);
}

export function prepareDeployment(absoluteDescriptor, systemEnvironment = process.env) {
  try {
    const layout = verifyInstallationPrincipals(absoluteDescriptor);
    // The single-account legacy launcher must never accept a two-account
    // custody descriptor, regardless of twoAccountProfileEnabled(). Custody-aware
    // callers use prepareCustodyControl() or systemd roleEnvironment().
    if (layout.descriptor.custody_root) fail('runtime_invalid');
    const environment = {};
    // A host APP_KEY/DB_URL/cache override must never enter another deployment.
    // Copy only ordinary OS/toolchain data properties, not application settings.
    for (const [key, property] of Object.entries(Object.getOwnPropertyDescriptors(systemEnvironment))) {
      const name = key.toUpperCase();
      if (!SYSTEM_KEYS.has(name)) continue;
      if (!Object.hasOwn(property, 'value') || typeof property.value !== 'string' || property.value.includes('\0') ||
        Object.hasOwn(environment, name)) fail('runtime_invalid');
      environment[name] = property.value;
    }
    const { principals: _principals, ...d } = layout.descriptor;
    Object.assign(environment, {
      APOLLO_RUNTIME_CONTEXT: JSON.stringify(d),
      APP_NAME: 'Apollo', APP_ENV: d.environment, APP_DEBUG: 'false', APP_URL: d.trusted_origin,
      APOLLO_OPERATOR_ID: d.operator_id, APOLLO_FRONTEND_ORIGIN: d.trusted_origin,
      APOLLO_IDENTITY_BOOTSTRAP: 'false', DB_CONNECTION: 'pgsql', DB_DATABASE: d.database_name,
      SESSION_COOKIE: d.cookie_name, SESSION_DOMAIN: '', SESSION_SECURE_COOKIE: String(d.trusted_origin.startsWith('https:')),
      SESSION_HTTP_ONLY: 'true', SESSION_SAME_SITE: 'lax', SESSION_DRIVER: 'database',
      CACHE_STORE: 'database', QUEUE_CONNECTION: 'database', MAIL_MAILER: 'log', LOG_CHANNEL: 'stderr',
      LOG_STDERR_FORMATTER: 'Monolog\\Formatter\\JsonFormatter',
      LARAVEL_STORAGE_PATH: layout.storageRoot,
      ...Object.fromEntries(Object.entries(EXECUTABLE_CACHES).map(([key, name]) => [key, join(layout.cacheRoot, name)])),
    });
    return Object.freeze({ layout, environment: Object.freeze(environment) });
  } catch { fail('runtime_invalid'); }
}

export function runDeploymentCommand(absoluteDescriptor, command, systemEnvironment = process.env) {
  if (!COMMANDS.has(command)) fail('runtime_invalid');
  try {
    if (command === 'config:clear') {
      const { descriptor, cacheRoot } = verifyInstallationPrincipals(absoluteDescriptor);
      assertCheckout();
      assertCoreComposition();
      // Fixed generated-file target only. Do not bootstrap a stale foreign cache
      // merely to clear it. Trusted hierarchy/OS ownership is still required.
      const file = join(descriptor.custody_root ? join(descriptor.runtime_root, 'bootstrap-cache') : cacheRoot,
        EXECUTABLE_CACHES.APP_CONFIG_CACHE);
      let info;
      try { info = lstatSync(file); }
      catch (error) { if (error?.code !== 'ENOENT') throw error; }
      if (info) {
        if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail('runtime_command_failed');
        unlinkSync(file);
      }
      return;
    }
    const { environment } = prepareDeployment(absoluteDescriptor, systemEnvironment);
    assertCheckout();
    assertCoreComposition();
    const observe = command === 'apollo:observe' || command === 'apollo:observe --evaluate';
    const child = spawnSync(php, ['-d', 'display_errors=0', '-d', 'log_errors=0',
      join(root, 'apps/apollo/deployment-console.php'), ...command.split(' ')], {
      cwd: root, env: environment, encoding: 'utf8', timeout: 60_000,
      windowsHide: true, maxBuffer: observe ? 300000 : 64 * 1024,
    });
    // Framework/Dotenv errors can contain file values; never forward raw output.
    if (child.error || child.signal || child.stderr !== '') fail('runtime_command_failed');
    if (observe) return parseObservationReport(child.stdout, child.status);
    if (child.status !== 0) fail('runtime_command_failed');
  } catch (error) {
    if (error?.name === 'DeploymentRuntimeError' && error.code === 'runtime_invalid') throw error;
    fail('runtime_command_failed');
  }
}
