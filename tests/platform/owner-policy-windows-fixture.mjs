import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const windowsPowerShell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const fixtureScript = fileURLToPath(new URL('./owner-policy-windows-fixture.ps1', import.meta.url));

export function windowsOwnerEnvironment() {
  const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP']);
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toUpperCase()))),
    PSModulePath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules' };
}

export function createWindowsOwnerFixture() {
  assert.equal(process.platform, 'win32');
  // AppData/Temp can legitimately have additional application principals. Do
  // not weaken production ancestor checks or change those existing ACLs.
  const parent = realpathSync(homedir());
  const root = mkdtempSync(join(parent, 'apollo-owner-policy-'));
  const marker = randomBytes(32).toString('hex');
  const markerFile = join(root, '.apollo-owner-fixture');
  writeFileSync(markerFile, marker, { flag: 'wx' });
  const policyFile = join(root, 'owner-policy.json');
  const deliveryDirectory = join(root, 'delivery');
  const control = (action, path) => {
    const trace = process.env.APOLLO_OWNER_FIXTURE_TRACE === '1';
    const result = spawnSync(windowsPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', fixtureScript], {
      input: JSON.stringify({ action, root, marker, path }), encoding: 'utf8', timeout: 15_000,
      env: { ...windowsOwnerEnvironment(), APOLLO_OWNER_FIXTURE_TRACE: trace ? '1' : '' },
      windowsHide: true, maxBuffer: 16 * 1024,
    });
    const stages = result.stderr.match(/^(?:entered;input;json;owned;identity;done;|entered;(?:input;)?(?:json;)?(?:owned;)?(?:identity;)?)$/);
    const finiteOutcome = result.error?.code === 'ETIMEDOUT' ? 'timeout' : `exit-${result.status}`;
    const finiteStage = stages ? result.stderr.split(';').filter(Boolean).at(-1) : 'unavailable';
    assert.ok(!result.error && result.signal === null && result.status === 0 &&
      result.stderr === (trace ? 'entered;input;json;owned;identity;done;' : ''),
      `Owned fixture control failed (${action}, ${finiteOutcome}, stage=${finiteStage})`);
    return result.stdout;
  };
  const validateTarget = path => {
    const absolute = resolve(path);
    const difference = relative(root, absolute);
    assert.equal(absolute, path);
    assert.ok(difference === '' || (difference !== '..' && !difference.startsWith(`..${sep}`) && !difference.includes(':')));
    let current = root;
    for (const segment of difference === '' ? [] : difference.split(sep)) {
      current = join(current, segment);
      assert.ok(!lstatSync(current).isSymbolicLink(), 'Fixture ACL never follows links');
    }
    assert.equal(realpathSync(absolute).toLowerCase(), absolute.toLowerCase());
  };
  const setPrivate = path => { validateTarget(path); assert.equal(control('private', path), 'OK'); };
  const allowEveryoneRead = path => { validateTarget(path); assert.equal(control('public', path), 'OK'); };
  const allowEveryoneWrite = path => { validateTarget(path); assert.equal(control('writable', path), 'OK'); };
  let closed = false;
  const close = () => {
    if (closed) return;
    assert.equal(dirname(root), parent);
    assert.match(basename(root), /^apollo-owner-policy-[a-zA-Z0-9]+$/);
    assert.ok(!lstatSync(root).isSymbolicLink());
    assert.equal(realpathSync(root).toLowerCase(), root.toLowerCase());
    assert.equal(readFileSync(markerFile, 'utf8'), marker);
    // Remove link names first. Never recurse through a junction or edit its target.
    const unlinkNames = directory => {
      for (const entry of readdirSync(directory)) {
        const path = join(directory, entry);
        const info = lstatSync(path);
        if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1)) unlinkSync(path);
        else if (info.isDirectory()) unlinkNames(path);
      }
    };
    unlinkNames(root);
    rmSync(root, { recursive: true });
    assert.equal(existsSync(root), false);
    closed = true;
  };
  try {
    const principalId = control('identity');
    assert.match(principalId, /^windows:S-1-\d+(?:-\d+)+$/);
    mkdirSync(deliveryDirectory);
    writeFileSync(policyFile, JSON.stringify({ schema_version: 1, operator_id: 'operator-owner',
      installation_id: randomUUID(), principal_id: principalId, owner_reference: 'SYNTHETIC-OWNER' }), { flag: 'wx' });
    setPrivate(root); setPrivate(policyFile); setPrivate(deliveryDirectory);
    return { root, policyFile, deliveryDirectory, principalId, setPrivate, allowEveryoneRead, allowEveryoneWrite, close };
  } catch (error) { close(); throw error; }
}
