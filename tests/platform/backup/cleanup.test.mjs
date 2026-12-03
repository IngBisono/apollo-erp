import assert from 'node:assert/strict';
import test from 'node:test';
import { removeI21Container, verifyI21Removal } from './postgres-fixture.mjs';

test('cleanup waits for container and anonymous volume removal instead of trusting stop completion', async () => {
  let cycle = 0;
  const execute = (_command, args) => {
    if (args[0] === 'info') return '28.4.0';
    if (args[0] === 'ps') return cycle === 0 ? 'owned-container' : '';
    return cycle < 2 ? 'owned-volume' : '';
  };
  await verifyI21Removal('apollo-i21-owned', ['owned-volume'], { execute, pause: async () => { cycle++; }, attempts: 3 });
  assert.equal(cycle, 2);
});

test('a surviving container or volume blocks cleanup after a bounded number of attempts', async () => {
  for (const survivor of ['container', 'volume']) {
    let pauses = 0;
    const execute = (_command, args) => args[0] === 'info' ? '28.4.0' :
      ((args[0] === 'ps') === (survivor === 'container') ? 'remaining-owned-resource' : '');
    await assert.rejects(verifyI21Removal('apollo-i21-owned', ['owned-volume'], {
      execute, pause: async () => { pauses++; }, attempts: 3,
    }), /resources remain/);
    assert.equal(pauses, 2);
  }
});

test('an unavailable daemon never counts as proof of absence', async () => {
  await assert.rejects(verifyI21Removal('apollo-i21-owned', [], {
    execute: () => { throw new Error('daemon unavailable'); }, pause: async () => {},
  }), /daemon unavailable/);
});

function removal({ stop, present = () => '' }) {
  const calls = [];
  const execute = (_command, args) => {
    calls.push(args[0]);
    if (args[0] === 'info') return '28.4.0';
    if (args[0] === 'inspect') return args[1].includes('Labels') ? '{"app":"apollo-i21-test"}' : '[{"Type":"volume","Name":"v"}]';
    if (args[0] === 'stop') return stop(calls.filter(call => call === 'stop').length);
    return args[0] === 'ps' ? present() : '';
  };
  return { execute, calls };
}

test('container removal retries a transient stop failure and proves absence', async () => {
  const f = removal({ stop: n => { if (n < 3) throw new Error('Error response from daemon: transient'); return 'c'; } });
  await removeI21Container('apollo-i21-owned', { execute: f.execute, pause: async () => {} });
  assert.equal(f.calls.filter(call => call === 'stop').length, 3);
});

test('a container already removed by --rm is not a cleanup failure', async () => {
  const f = removal({ stop: () => { throw Object.assign(new Error('x'), { stderr: 'Error response from daemon: No such container: apollo-i21-owned' }); } });
  await removeI21Container('apollo-i21-owned', { execute: f.execute, pause: async () => {} });
});

test('a container that cannot be removed fails with the redacted cause', async () => {
  const f = removal({ stop: () => { throw new Error('Error response from daemon: cannot stop container'); }, present: () => 'apollo-i21-owned' });
  await assert.rejects(removeI21Container('apollo-i21-owned', { execute: f.execute, pause: async () => {}, attempts: 2,
    verify: (c, v, o) => verifyI21Removal(c, v, { ...o, attempts: 2 }) }),
  /resources remain.*Last stop error: .*cannot stop container/);
});

test('a volume recorded at startup must be gone even when the container was already removed', async () => {
  const execute = (_command, args) => {
    if (args[0] === 'info') return '28.4.0';
    if (args[0] === 'inspect' || args[0] === 'stop') throw Object.assign(new Error('x'), { stderr: 'Error: No such container: apollo-i21-owned' });
    if (args[0] === 'ps') return '';
    return args[4]?.includes('startup-volume') ? 'startup-volume' : '';
  };
  await assert.rejects(removeI21Container('apollo-i21-owned', { execute, pause: async () => {}, knownVolumes: ['startup-volume'],
    verify: (c, v, o) => verifyI21Removal(c, v, { ...o, attempts: 2 }) }), /resources remain/);
  await removeI21Container('apollo-i21-owned', { execute, pause: async () => {}, knownVolumes: [] });
});
