import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { createWindowsOwnerFixture } from './owner-policy-windows-fixture.mjs';

export function createOwnerCompositionHost() {
  if (process.platform === 'win32') return createWindowsOwnerFixture();
  assert.ok(process.platform === 'linux' && process.getuid() !== 0, 'Actual unprivileged Linux required');
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'apollo-owner-composition-'));
  const marker = randomUUID(), markerFile = join(root, '.fixture-owner');
  chmodSync(root, 0o700); writeFileSync(markerFile, marker, { flag: 'wx', mode: 0o600 });
  let closed = false;
  const setPrivate = path => {
    const difference = relative(root, path);
    assert.ok(isAbsolute(path) && difference !== '..' && !difference.startsWith(`..${sep}`) && !isAbsolute(difference));
    let current = root;
    for (const part of difference ? difference.split(sep) : []) {
      current = join(current, part); assert.ok(!lstatSync(current).isSymbolicLink());
    }
    assert.equal(realpathSync(path), path); chmodSync(path, lstatSync(path).isDirectory() ? 0o700 : 0o600);
  };
  const close = () => {
    if (closed) return;
    assert.equal(dirname(root), parent); assert.equal(realpathSync(root), root); assert.ok(!lstatSync(root).isSymbolicLink());
    assert.equal(readFileSync(markerFile, 'utf8'), marker);
    const unlinkNames = directory => {
      for (const name of readdirSync(directory)) {
        const path = join(directory, name), info = lstatSync(path);
        if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1)) unlinkSync(path);
        else if (info.isDirectory()) unlinkNames(path);
      }
    };
    unlinkNames(root); rmSync(root, { recursive: true }); assert.equal(existsSync(root), false); closed = true;
  };
  try {
    const deliveryDirectory = join(root, 'delivery'), policyFile = join(root, 'owner-policy.json');
    mkdirSync(deliveryDirectory, { mode: 0o700 });
    const principalId = `unix:${process.getuid()}`;
    writeFileSync(policyFile, JSON.stringify({ schema_version: 1, operator_id: 'operator-owner', installation_id: randomUUID(),
      principal_id: principalId, owner_reference: 'SYNTHETIC-OWNER' }), { mode: 0o600, flag: 'wx' });
    return { root, policyFile, deliveryDirectory, principalId, setPrivate, close };
  } catch (error) { close(); throw error; }
}
