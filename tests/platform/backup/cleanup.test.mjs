import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyI21Removal } from './postgres-fixture.mjs';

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
