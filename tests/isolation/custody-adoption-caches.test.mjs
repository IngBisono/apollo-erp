import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, chownSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../../scripts/core/runtime.mjs';
import { EXECUTABLE_CACHES } from '../../scripts/platform/installation-principals.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('the custody adapter publishes a complete verified cache generation without replacement', { timeout: 60_000 }, t => {
  assert.equal(process.getuid?.(), 0);
  const binary = process.env.APOLLO_CUSTODY_BINARY;
  assert.ok(binary);
  const directory = mkdtempSync('/var/lib/apollo-cache-');
  const token = 'cache' + directory.slice(-6).toLowerCase();
  const [ctl, rt] = [token + 'ctl', token + 'rt'];
  const admin = (file, ...args) => execFileSync(file, args, { encoding: 'utf8' }).trim();
  const run = (user, ...args) => spawnSync('/usr/sbin/runuser', ['-u', user, '--', ...args], {
    encoding: 'utf8', timeout: 15_000,
  });
  const admission = join('/var/lib/apollo', token);
  const users = [];
  t.after(() => {
    for (const user of users) admin('/usr/sbin/userdel', user);
    rmSync(admission, { recursive: true, force: true });
    rmSync(directory, { recursive: true });
  });
  chmodSync(directory, 0o755);
  for (const user of [ctl, rt]) {
    admin('/usr/sbin/useradd', '-M', '-U', '-s', '/usr/sbin/nologin', user);
    users.push(user);
  }
  admin('/usr/sbin/usermod', '-aG', rt, ctl);
  const makePrincipal = user => ({
    user, group: user, uid: Number(admin('/usr/bin/id', '-u', user)), gid: Number(admin('/usr/bin/id', '-g', user)),
  });
  const control = makePrincipal(ctl);
  const runtime = makePrincipal(rt);
  function makeDirectory(path, mode, gid = control.gid) {
    mkdirSync(path);
    chownSync(path, control.uid, gid);
    chmodSync(path, mode);
    return path;
  }
  const runtimeRoot = makeDirectory(join(directory, 'runtime'), 0o750, runtime.gid);
  const custody = makeDirectory(join(directory, 'custody'), 0o700);
  const build = makeDirectory(join(custody, 'build'), 0o700);
  const source = makeDirectory(join(build, 'bootstrap-cache'), 0o700);
  const destination = join(runtimeRoot, 'bootstrap-cache');
  mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
  makeDirectory(admission, 0o750);

  const adapter = join(directory, 'adapter');
  cpSync(binary, adapter);
  chownSync(adapter, 0, 0);
  chmodSync(adapter, 0o755);
  const node = join(directory, 'node');
  cpSync(process.execPath, node);
  chmodSync(node, 0o755);
  cpSync(join(root, 'scripts'), join(directory, 'scripts'), { recursive: true });
  const script = (...parts) => join(directory, 'scripts/platform', ...parts);
  const module = script('adoption', 'publish-caches.mjs');
  const operationId = '2b71c792-ccf6-4cee-88b7-0309821628aa';
  const candidate = join(custody, 'adoption-cache-' + operationId);
  const descriptor = {
    schema_version: 1, operator_id: 'cachefixture', installation_id: '12345678-0000-4000-8000-000000000000',
    environment: 'local', database_name: 'cachefixture', trusted_origin: 'http://127.0.0.1', cookie_name: 'cachefixture',
    runtime_root: runtimeRoot, custody_root: custody, principals: { control, runtime, shared_group: rt },
    units: Object.fromEntries(Object.entries({
      slice: '.slice', http: '-http.service', worker: '-worker.service', about_pre: '-about-pre.service',
      about_rollback: '-about-rollback.service', observe: '-observe-report.service', observe_evaluate: '-observe-evaluate.service',
    }).map(([key, suffix]) => [key, 'apollo-' + token + suffix])),
  };
  const files = Object.values(EXECUTABLE_CACHES);
  const expected = {};
  const setSource = (name, bytes) => {
    const file = join(source, name);
    writeFileSync(file, bytes, { mode: 0o600 });
    chownSync(file, control.uid, control.gid);
  };
  for (const name of files) {
    const bytes = '<?php return ' + JSON.stringify(name) + ';';
    setSource(name, bytes);
    expected[name] = hash(bytes);
  }
  const invoke = (close = true, injection = '') => run(ctl, '/usr/bin/env',
    'APOLLO_CUSTODY_INJECT=' + injection, node, '--input-type=module', '-e', `
    import { publishAdoptionCaches } from ${JSON.stringify(module)};
    import { withCustodyLock } from ${JSON.stringify(script('custody-lock.mjs'))};
    import { closeAdmission, retainOfflineAdmission } from ${JSON.stringify(script('admission.mjs'))};
    const descriptor = ${JSON.stringify(descriptor)};
    try {
      await withCustodyLock(descriptor, lock => {
        if (${close}) {
          closeAdmission(descriptor, lock);
          retainOfflineAdmission(descriptor, lock);
        }
        return publishAdoptionCaches({ ...${JSON.stringify({ binary: adapter, operationId, expected })}, descriptor }, lock);
      });
    } catch (error) {
      console.error(error.code);
      process.exitCode = 7;
    }
  `);
  const rejected = (result = invoke()) => {
    assert.equal(result.status, 7, result.error?.message ?? result.stderr);
    assert.equal(result.stderr.trim(), 'adoption_cache_uncertain');
  };
  const accepted = () => {
    const result = invoke();
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  };
  const sourceConfig = join(source, 'config.php');
  const originalBytes = readFileSync(sourceConfig);
  const implementation = readFileSync(module, 'utf8');
  const mutate = (from, to, check) => {
    const mutation = implementation.replace(from, to);
    assert.notEqual(mutation, implementation);
    try {
      writeFileSync(module, mutation);
      check();
    } finally {
      writeFileSync(module, implementation);
    }
  };

  rejected(invoke(false));
  assert.equal(existsSync(candidate), false);
  assert.equal(existsSync(destination), false);
  rmSync(sourceConfig);
  rejected();
  assert.equal(existsSync(candidate), false);
  setSource('config.php', 'manipulated');
  rejected();
  assert.equal(existsSync(candidate), false);
  mutate('  requireCache(digest(bytes) === expected);', '', () => {
    accepted();
    assert.equal(readFileSync(join(destination, 'config.php'), 'utf8'), 'manipulated');
  });
  renameSync(destination, join(custody, 'mutation-result'));
  rmSync(join(custody, `adoption-cache-${operationId}.published`), { force: true });
  setSource('config.php', originalBytes);

  makeDirectory(destination, 0o750, runtime.gid);
  const occupied = statSync(destination).ino;
  rejected();
  assert.equal(statSync(destination).ino, occupied);
  assert.deepEqual(readdirSync(destination), []);
  rmSync(destination, { recursive: true });

  makeDirectory(candidate, 0o700);
  const unexpected = join(candidate, 'unexpected');
  writeFileSync(unexpected, 'preserve me');
  const occupiedCandidate = statSync(candidate).ino;
  rejected();
  assert.equal(statSync(candidate).ino, occupiedCandidate);
  assert.equal(readFileSync(unexpected, 'utf8'), 'preserve me');
  rmSync(unexpected);
  chownSync(candidate, control.uid, 0);
  rejected();
  assert.equal(statSync(candidate).ino, occupiedCandidate);
  rmSync(candidate, { recursive: true });

  if (process.env.APOLLO_CUSTODY_INJECTION === '1') {
    assert.ok(readFileSync(adapter).includes('APOLLO_CUSTODY_INJECT'));
    const session = script('backup', 'custody-session.mjs');
    const originalSession = readFileSync(session, 'utf8');
    const injectedSession = originalSession.replace("env: { LC_ALL: 'C' }",
      "env: { LC_ALL: 'C', APOLLO_CUSTODY_INJECT: process.env.APOLLO_CUSTODY_INJECT }");
    assert.notEqual(originalSession, injectedSession);
    try {
      // Forward the hook only in this fixture's private copy of the client.
      writeFileSync(session, injectedSession);
      for (const [point, gid] of [['directory-created', control.gid], ['directory-group-applied', runtime.gid]]) {
        rejected(invoke(true, point + ':!'));
        const interrupted = statSync(candidate);
        assert.equal(interrupted.mode & 0o7777, 0o700);
        assert.equal(interrupted.uid, control.uid);
        assert.equal(interrupted.gid, gid);
        assert.deepEqual(readdirSync(candidate), []);
        assert.equal(existsSync(destination), false);
        accepted();
        assert.equal(existsSync(candidate), false);
        assert.equal(hash(readFileSync(join(destination, 'config.php'))), expected['config.php']);
        rmSync(destination, { recursive: true });
        rmSync(join(custody, `adoption-cache-${operationId}.published`), { force: true });
      }
    } finally {
      writeFileSync(session, originalSession);
    }
  }

  const line = '          const file = await session.write(target.id, INCOMPLETE, runtime.gid, 0o640, bytes.length, [bytes]);';
  mutate(line, line + '\n        process.exit(31);', () => {
    assert.equal(invoke().status, 31);
    assert.equal(existsSync(destination), false);
    assert.deepEqual(readdirSync(candidate), ['.writing']);
    assert.equal(run(rt, '/usr/bin/test', '-r', join(candidate, '.writing')).status, 1);
    writeFileSync(join(candidate, '.writing'), 'truncated');
  });
  const publish = '      await session.rename(custody.id, candidate, target.ino, root.id, TARGET);';
  mutate(publish, publish + '\n      process.exit(32);', () => assert.equal(invoke().status, 32));
  assert.equal(existsSync(candidate), false);
  const installed = statSync(destination).ino;
  accepted();
  assert.equal(statSync(destination).ino, installed);
  assert.deepEqual(readdirSync(destination).sort(), [...files].sort());
  for (const name of files) {
    const installedPath = join(destination, name);
    const info = statSync(installedPath);
    assert.equal(info.mode & 0o777, 0o640);
    assert.equal(info.uid, control.uid);
    assert.equal(info.gid, runtime.gid);
    assert.equal(hash(readFileSync(installedPath)), expected[name]);
    assert.equal(run(rt, '/usr/bin/test', '-r', installedPath).status, 0);
    assert.equal(run(rt, '/usr/bin/test', '-w', installedPath).status, 1);
  }
  assert.equal(run(rt, '/usr/bin/test', '-r', sourceConfig).status, 1);
  const publishedConfig = join(destination, 'config.php');
  writeFileSync(publishedConfig, 'changed after publication');
  rejected();
  assert.equal(readFileSync(publishedConfig, 'utf8'), 'changed after publication');
  writeFileSync(publishedConfig, originalBytes);
  accepted();
});
