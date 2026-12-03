import assert from 'node:assert/strict';
import test from 'node:test';
import { appearanceCases, appearanceCoverage, appearanceThemes, appearanceWidths } from './appearance-coverage.mjs';

test('coverage cannot certify an empty, partial, duplicate or unknown appearance matrix', () => {
  const coverage = appearanceCoverage();
  assert.throws(() => coverage.complete(), /Missing appearance/);
  const states = Object.values(appearanceCases);
  const missing = [states.at(-1), appearanceThemes.at(-1), appearanceWidths.at(-1)];
  for (const state of states) for (const theme of appearanceThemes) for (const width of appearanceWidths) {
    if (state === missing[0] && theme === missing[1] && width === missing[2]) continue;
    coverage.record(state, theme, width);
  }
  assert.throws(() => coverage.complete(), /Missing appearance/);
  coverage.record(...missing);
  assert.equal(coverage.complete().variants, states.length * appearanceThemes.length * appearanceWidths.length);
  assert.throws(() => coverage.record(...missing), /Duplicate/);
  assert.throws(() => coverage.record('not-a-screen', 'light', 320), /Unknown/);
  assert.throws(() => coverage.record(states[0], 'light', 1), /Unknown/);
});

test('coverage requires the five administrative MFA checkpoints in both themes at all widths', () => {
  assert.deepEqual(Object.entries(appearanceCases).filter(([name]) => name.startsWith('mfa-administration-')), [
    ['mfa-administration-constance-1440', 'mfa-administration-constance'],
    ['mfa-administration-review-1440', 'mfa-administration-review'],
    ['mfa-administration-receipt-1440', 'mfa-administration-receipt'],
    ['mfa-administration-uncertain', 'mfa-administration-uncertain'],
    ['mfa-administration-replay-1440', 'mfa-administration-replay'],
  ]);
  assert.equal(Object.keys(appearanceCases).length * appearanceThemes.length * appearanceWidths.length, 376);
});

test('coverage requires the temporary support administration and technical access checkpoints', () => {
  assert.deepEqual(Object.entries(appearanceCases).filter(([name]) => name.startsWith('support-')), [
    ['support-review', 'support-administration-review'],
    ['support-revoked', 'support-administration-revoked'],
    ['support-access', 'support-access'],
    ['support-expired', 'support-expired'],
  ]);
});
