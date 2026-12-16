import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chownSync, chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

test('an interrupted adoption marker write leaves the empty admission recoverable',
  { skip: process.platform !== 'linux' || process.getuid() !== 0 }, t => {
    const id = randomUUID();
    const token = id.slice(0, 8);
    const admission = `/var/lib/apollo/${token}`;
    const custody = mkdtempSync('/var/tmp/apollo-admission-test-');
    t.after(() => rmSync(custody, { recursive: true }));
    const support = mkdtempSync('/var/tmp/apollo-admission-scripts-');
    t.after(() => rmSync(support, { recursive: true }));
    chmodSync(support, 0o755);
    cpSync(new URL('../../scripts', import.meta.url), join(support, 'scripts'), { recursive: true });
    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    mkdirSync(admission, { mode: 0o750 });
    t.after(() => rmSync(admission, { recursive: true }));
    const uid = 65534;
    chownSync(admission, uid, uid);
    chmodSync(admission, 0o750);
    chownSync(custody, uid, uid);
    const d = {
      schema_version: 1, operator_id: token, installation_id: id, environment: 'local',
      release_sha: 'a'.repeat(40), core_revision: 'b'.repeat(40), database_name: 'apollo_test',
      runtime_root: '/var/tmp/apollo-test/runtime', custody_root: custody,
      trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_test',
      key_reference: `keyref:${token}/app-v1`,
      principals: { control: { user: 'nobody', uid, group: 'nogroup', gid: uid },
        runtime: { user: 'apollo_rt', uid: 1002, group: 'apollo_shared', gid: 1002 }, shared_group: 'apollo_shared' },
      units: { http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`,
        about_pre: `apollo-${token}-about-pre.service`, about_rollback: `apollo-${token}-about-rollback.service`,
        observe: `apollo-${token}-observe-report.service`, observe_evaluate: `apollo-${token}-observe-evaluate.service`,
        slice: `apollo-${token}.slice` },
    };
    const source = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import * as admission from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/admission.mjs')).href)};
      import { acquireCustodyLock } from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/custody-lock.mjs')).href)};
      const d = ${JSON.stringify(d)};
      const id = d.installation_id;
      const digest = 'a'.repeat(64);
      const dir = ${JSON.stringify(admission)};
      const marker = dir + '/admission-closed';
      const underLock = fn => {
        const lock = acquireCustodyLock(d);
        try { return fn(lock); } finally { lock.release(); }
      };
      const write = fs.writeSync;
      const retain = lock => admission.retainAdoptionAdmission(d, lock, id, digest);
      underLock(lock => {
        admission.closeAdmission(d, lock);
        fs.writeSync = (fd, bytes, start, length, position) => write(fd, bytes, start, 1, position);
        syncBuiltinESMExports();
        try { assert.throws(() => retain(lock), { code: 'admission_invalid' }); }
        finally { fs.writeSync = write; syncBuiltinESMExports(); }
      });
      assert.equal(fs.readFileSync(marker, 'utf8'), '', 'a short write published a partial admission marker');
      underLock(lock => {
        assert.equal(admission.adoptionAdmission(d, lock), null);
        retain(lock);
        assert.deepEqual(admission.adoptionAdmission(d, lock), { operationId: id, status: undefined, contextDigest: digest });
        assert.deepEqual(fs.readdirSync(dir), ['admission-closed']);
        const rename = fs.renameSync;
        fs.renameSync = () => { throw new Error('cut after syncing the temporary'); };
        syncBuiltinESMExports();
        try {
          assert.throws(() => admission.recordAdoptionOutcome(d, lock, id, 'rolled-back-offline', digest),
            { code: 'admission_invalid' });
        } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
        assert.equal(admission.adoptionAdmission(d, lock).status, undefined);
        admission.recordAdoptionOutcome(d, lock, id, 'rolled-back-offline', digest);
        assert.equal(admission.adoptionAdmission(d, lock).status, 'rolled-back-offline');
        admission.openAdmission(d, lock);
        assert.deepEqual(fs.readdirSync(dir), []);
      });
      underLock(lock => {
        admission.closeAdmission(d, lock);
        fs.writeFileSync(marker, 'A');
        assert.throws(() => retain(lock), { code: 'admission_invalid' });
        assert.equal(fs.readFileSync(marker, 'utf8'), 'A');
      });
      assert.throws(() => admission.reconcileAdmission(d, { journalPending: false }), { code: 'admission_closed' });
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', source],
      { uid, gid: uid, cwd: custody, encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });

test('a canonical or existing admission marker is fsynced under the lock before any retry stage runs',
  { skip: process.platform !== 'linux' || process.getuid() !== 0 }, t => {
    const id = randomUUID();
    const token = id.slice(0, 8);
    const admission = `/var/lib/apollo/${token}`;
    const custody = mkdtempSync('/var/tmp/apollo-admission-test-');
    t.after(() => rmSync(custody, { recursive: true }));
    const support = mkdtempSync('/var/tmp/apollo-admission-scripts-');
    t.after(() => rmSync(support, { recursive: true }));
    chmodSync(support, 0o755);
    cpSync(new URL('../../scripts', import.meta.url), join(support, 'scripts'), { recursive: true });
    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    mkdirSync(admission, { mode: 0o750 });
    t.after(() => rmSync(admission, { recursive: true }));
    const uid = 65534;
    chownSync(admission, uid, uid);
    chmodSync(admission, 0o750);
    chownSync(custody, uid, uid);
    const d = {
      schema_version: 1, operator_id: token, installation_id: id, environment: 'local',
      release_sha: 'a'.repeat(40), core_revision: 'b'.repeat(40), database_name: 'apollo_test',
      runtime_root: '/var/tmp/apollo-test/runtime', custody_root: custody,
      trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_test',
      key_reference: `keyref:${token}/app-v1`,
      principals: { control: { user: 'nobody', uid, group: 'nogroup', gid: uid },
        runtime: { user: 'apollo_rt', uid: 1002, group: 'apollo_shared', gid: 1002 }, shared_group: 'apollo_shared' },
      units: { http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`,
        about_pre: `apollo-${token}-about-pre.service`, about_rollback: `apollo-${token}-about-rollback.service`,
        observe: `apollo-${token}-observe-report.service`, observe_evaluate: `apollo-${token}-observe-evaluate.service`,
        slice: `apollo-${token}.slice` },
    };
    const source = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import * as admission from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/admission.mjs')).href)};
      import { acquireCustodyLock } from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/custody-lock.mjs')).href)};
      import { runUnderExclusion } from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/systemd-client.mjs')).href)};
      const d = ${JSON.stringify(d)};
      const id = d.installation_id;
      const digest = 'a'.repeat(64);
      const dir = ${JSON.stringify(admission)};

      const origOpen = fs.openSync;
      const origClose = fs.closeSync;
      const origFsync = fs.fsyncSync;
      const origRename = fs.renameSync;
      const dirFds = new Set();
      let dirFsyncCount = 0;
      let failDirFsync = false;
      const events = [];

      fs.openSync = (path, flags, mode) => {
        const fd = origOpen(path, flags, mode);
        if (path === dir) dirFds.add(fd);
        return fd;
      };
      fs.closeSync = fd => {
        dirFds.delete(fd);
        return origClose(fd);
      };
      fs.fsyncSync = fd => {
        if (dirFds.has(fd)) {
          dirFsyncCount += 1;
          events.push('dir-fsync');
          if (failDirFsync) throw new Error('simulated EIO during dir fsync');
        }
        return origFsync(fd);
      };
      syncBuiltinESMExports();

      const fakeStoppedOps = {
        now: () => 0,
        sleep: async () => {},
        readdir: () => [],
        readText: path => {
          if (path === '/proc/self/mountinfo') return '1 1 0:1 / / rw - proc proc rw\\n';
          if (path === '/proc/1/status') return 'Uid:\\t0\\t0\\t0\\t0\\n';
          return '';
        },
        run: (file, args) => {
          if (file === '/usr/bin/systemctl' && args[0] === 'show') {
            return { status: 0, stdout: 'ActiveState=inactive\\nSubState=dead\\nUnitFileState=enabled\\nMainPID=0\\nControlGroup=\\n' };
          }
          return { status: 0, stdout: '' };
        },
      };

      const lock = acquireCustodyLock(d);
      let renamed = false;
      try {
        admission.closeAdmission(d, lock);
        failDirFsync = true;
        fs.renameSync = (from, to) => {
          renamed = true;
          return origRename(from, to);
        };
        syncBuiltinESMExports();
        assert.throws(() => admission.retainAdoptionAdmission(d, lock, id, digest), { code: 'admission_invalid' });
        assert.equal(renamed, true);
      } finally {
        fs.renameSync = origRename;
        failDirFsync = false;
        syncBuiltinESMExports();
        lock.release();
      }

      // 1. Failing directory fsync during retry must reject under the lock without running preflight or any stage.
      failDirFsync = true;
      let preflightCalls = 0;
      let stageCalls = 0;
      await assert.rejects(() => runUnderExclusion(d, async () => {
        stageCalls += 1;
        return 'should-not-run';
      }, {
        adoptionPreflight: async () => {
          preflightCalls += 1;
          return { fence: async () => {}, contextDigest: digest };
        },
        adoptionOperationId: id,
        ops: fakeStoppedOps,
      }), { code: 'admission_invalid' });
      assert.equal(preflightCalls, 0);
      assert.equal(stageCalls, 0);

      // 2. Working directory fsync during retry must fsync the admission directory before the first stage runs.
      failDirFsync = false;
      events.length = 0;
      dirFsyncCount = 0;
      const result = await runUnderExclusion(d, async () => {
        events.push('first-stage');
        stageCalls += 1;
        return 'completed';
      }, {
        adoptionPreflight: async () => {
          events.push('preflight');
          preflightCalls += 1;
          return { fence: async () => {}, contextDigest: digest };
        },
        adoptionOperationId: id,
        ops: fakeStoppedOps,
      });
      assert.equal(result, 'completed');
      assert.equal(preflightCalls, 1);
      assert.equal(stageCalls, 1);
      const firstFsyncIndex = events.indexOf('dir-fsync');
      const firstStageIndex = events.indexOf('first-stage');
      assert.ok(firstFsyncIndex !== -1 && firstFsyncIndex < firstStageIndex && firstFsyncIndex < events.indexOf('preflight'));
      assert.ok(dirFsyncCount >= 1);

      // 3. Existing marker paths for closeAdmission and retainOfflineAdmission also fsync and reject on failure.
      const lock3 = acquireCustodyLock(d);
      try {
        admission.closeAdmission(d, lock3);
        dirFsyncCount = 0;
        assert.equal(admission.closeAdmission(d, lock3), false);
        assert.ok(dirFsyncCount >= 1);

        failDirFsync = true;
        assert.throws(() => admission.closeAdmission(d, lock3), { code: 'admission_invalid' });
        failDirFsync = false;

        admission.retainOfflineAdmission(d, lock3);
        dirFsyncCount = 0;
        admission.retainOfflineAdmission(d, lock3);
        assert.ok(dirFsyncCount >= 1);

        failDirFsync = true;
        assert.throws(() => admission.retainOfflineAdmission(d, lock3), { code: 'admission_invalid' });
        failDirFsync = false;
      } finally {
        lock3.release();
      }
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', source],
      { uid, gid: uid, cwd: custody, encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });

test('reconcileAdoptionMarkerStage removes only an exact valid stage bound to a canonical marker',
  { skip: process.platform !== 'linux' || process.getuid() !== 0 }, t => {
    const id = randomUUID();
    const token = id.slice(0, 8);
    const admission = `/var/lib/apollo/${token}`;
    const custody = mkdtempSync('/var/tmp/apollo-admission-test-');
    t.after(() => rmSync(custody, { recursive: true }));
    const support = mkdtempSync('/var/tmp/apollo-admission-scripts-');
    t.after(() => rmSync(support, { recursive: true }));
    chmodSync(support, 0o755);
    cpSync(new URL('../../scripts', import.meta.url), join(support, 'scripts'), { recursive: true });
    mkdirSync('/var/lib/apollo', { recursive: true, mode: 0o755 });
    mkdirSync(admission, { mode: 0o750 });
    t.after(() => rmSync(admission, { recursive: true }));
    const uid = 65534;
    chownSync(admission, uid, uid);
    chmodSync(admission, 0o750);
    chownSync(custody, uid, uid);
    const d = {
      schema_version: 1, operator_id: token, installation_id: id, environment: 'local',
      release_sha: 'a'.repeat(40), core_revision: 'b'.repeat(40), database_name: 'apollo_test',
      runtime_root: '/var/tmp/apollo-test/runtime', custody_root: custody,
      trusted_origin: 'http://127.0.0.1:8080', cookie_name: 'apollo_test',
      key_reference: `keyref:${token}/app-v1`,
      principals: { control: { user: 'nobody', uid, group: 'nogroup', gid: uid },
        runtime: { user: 'apollo_rt', uid: 1002, group: 'apollo_shared', gid: 1002 }, shared_group: 'apollo_shared' },
      units: { http: `apollo-${token}-http.service`, worker: `apollo-${token}-worker.service`,
        about_pre: `apollo-${token}-about-pre.service`, about_rollback: `apollo-${token}-about-rollback.service`,
        observe: `apollo-${token}-observe-report.service`, observe_evaluate: `apollo-${token}-observe-evaluate.service`,
        slice: `apollo-${token}.slice` },
    };
    const source = `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import * as admission from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/admission.mjs')).href)};
      import { acquireCustodyLock } from ${JSON.stringify(pathToFileURL(join(support, 'scripts/platform/custody-lock.mjs')).href)};
      const d = ${JSON.stringify(d)};
      const id = d.installation_id;
      const digest = 'a'.repeat(64);
      const dir = ${JSON.stringify(admission)};
      const marker = dir + '/admission-closed';

      const lock = acquireCustodyLock(d);
      try {
        // Non-canonical empty or restore-offline markers reject without removing anything.
        admission.closeAdmission(d, lock);
        assert.throws(() => admission.reconcileAdoptionMarkerStage(d, lock), { code: 'admission_invalid' });
        admission.retainAdoptionAdmission(d, lock, id, digest);

        const st = fs.statSync(marker);
        const exactStage = marker + '.staged-' + st.dev + '-' + st.ino;
        const foreignStage = marker + '.staged-0-0';

        // Unlinked/foreign stage names are ignored and preserved.
        fs.writeFileSync(foreignStage, 'foreign', { mode: 0o600 });
        assert.equal(admission.reconcileAdoptionMarkerStage(d, lock), false);
        assert.equal(fs.existsSync(foreignStage), true);
        fs.unlinkSync(foreignStage);

        // Exact stage with invalid mode or oversized length is preserved and rejected.
        fs.writeFileSync(exactStage, 'partial', { mode: 0o644 });
        assert.throws(() => admission.reconcileAdoptionMarkerStage(d, lock), { code: 'admission_invalid' });
        assert.equal(fs.existsSync(exactStage), true);

        fs.chmodSync(exactStage, 0o600);
        fs.writeFileSync(exactStage, 'x'.repeat(200), { mode: 0o600 });
        assert.throws(() => admission.reconcileAdoptionMarkerStage(d, lock), { code: 'admission_invalid' });
        assert.equal(fs.existsSync(exactStage), true);
        fs.unlinkSync(exactStage);

        // Simulate a real cut before terminal renameSync; exact valid stage is removed and directory synced.
        const origRename = fs.renameSync;
        fs.renameSync = () => { throw new Error('cut before terminal rename'); };
        syncBuiltinESMExports();
        try {
          assert.throws(() => admission.recordAdoptionOutcome(d, lock, id, 'adopted-offline', digest),
            { code: 'admission_invalid' });
        } finally { fs.renameSync = origRename; syncBuiltinESMExports(); }
        assert.equal(fs.existsSync(exactStage), true);
        assert.equal(admission.reconcileAdoptionMarkerStage(d, lock), true);
        assert.deepEqual(fs.readdirSync(dir), ['admission-closed']);
      } finally {
        lock.release();
      }
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', source],
      { uid, gid: uid, cwd: custody, encoding: 'utf8', timeout: 10_000 });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });
