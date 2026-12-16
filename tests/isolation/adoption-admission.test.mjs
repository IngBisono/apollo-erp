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
