import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { waitForPostgres } from '../../scripts/core/postgres.mjs';

test('waits for a successful TCP query on the exact database, not temporary socket readiness', async () => {
  let calls = 0;
  let pauses = 0;
  await waitForPostgres((command, args, options) => {
    assert.equal(command, 'docker');
    assert.deepEqual(args, ['exec', 'isolated-container', 'psql', '-h', '127.0.0.1',
      '-U', 'postgres', '-d', 'isolated_database', '-Atc', 'SELECT 1']);
    assert.equal(options.timeout, 5000);
    calls++;
    if (calls === 1) throw new Error('Database does not exist yet');
    if (calls === 2) return ''; // Exit zero alone does not certify readiness.
    return '1\n';
  }, 'isolated-container', 'isolated_database', { attempts: 4, pause: async () => { pauses++; } });
  assert.equal(calls, 3);
  assert.equal(pauses, 2);
});

test('fails after bounded attempts without exposing connection error details', async () => {
  let calls = 0;
  let pauses = 0;
  await assert.rejects(waitForPostgres(() => {
    calls++;
    throw new Error('Connection failed: confidential-password');
  }, 'isolated-container', 'isolated_database', {
    attempts: 3, pause: async () => { pauses++; },
  }), error => {
    assert.equal(error.message, 'Disposable PostgreSQL did not accept a TCP query after 3 attempts');
    assert.doesNotMatch(error.message, /confidential/);
    return true;
  });
  assert.equal(calls, 3);
  assert.equal(pauses, 2);
});

test('rejects unexpected query output and invalid retry limits', async () => {
  await assert.rejects(waitForPostgres(() => '0', 'test', 'test', { attempts: 1 }), /after 1 attempts/);
  for (const attempts of [0, -1, 1.5, NaN]) {
    await assert.rejects(waitForPostgres(() => { assert.fail('Must not execute'); }, 'test', 'test',
      { attempts }), /positive integer/);
  }
});

test('both isolated integration runners use the tested readiness helper', () => {
  for (const name of ['verify-core', 'verify-lab']) {
    const source = readFileSync(new URL(`../../scripts/${name}.mjs`, import.meta.url), 'utf8');
    assert.match(source, /import \{ waitForPostgres \} from '\.\/core\/postgres\.mjs'/);
    assert.match(source, /await waitForPostgres\(run, name, 'apollo_(?:lab_)?test'\)/);
    assert.doesNotMatch(source, /pg_isready/);
  }
});
