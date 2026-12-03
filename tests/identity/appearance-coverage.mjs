import assert from 'node:assert/strict';

// Named real-flow checkpoints, not a synthetic component gallery. Missing a
// checkpoint fails acceptance instead of silently shrinking the visual scope.
export const appearanceCases = Object.freeze({
  'login-1440': 'login',
  denial: 'login-denial',
  'pending-login': 'login-pending',
  'pending-logout': 'logout-pending',
  authenticated: 'session',
  'mfa-required': 'mfa-required',
  'recovery-empty': 'login-recovery-method',
  'mfa-enrollment-credentials': 'mfa-enrollment-credentials',
  'mfa-challenge-1440': 'mfa-enrollment-challenge',
  'mfa-recovery-1440': 'mfa-enrollment-codes',
  'mfa-uncertain': 'mfa-enrollment-uncertain',
  'mfa-personal-credentials-1440': 'mfa-recovery-credentials',
  'mfa-personal-challenge-1440': 'mfa-recovery-challenge',
  'mfa-personal-codes-1440': 'mfa-recovery-codes',
  'mfa-personal-uncertain': 'mfa-recovery-uncertain',
  uncertain: 'session-uncertain',
  'context-loading': 'context-loading',
  'context-choose': 'context-choice',
  'context-operations-branch': 'context-branch',
  'context-revoked': 'context-revoked',
  'context-protocol-denial': 'context-protocol-denial',
  'administration-history-1440': 'administration-history',
  'administration-security-1440': 'administration-security',
  'administration-directory-1440': 'administration-directory',
  'administration-invite-empty': 'administration-invite-empty',
  'administration-edit-empty': 'administration-edit',
  'administration-profile-empty': 'administration-profile',
  'administration-invite-1440': 'administration-invite-filled',
  'administration-review': 'administration-review',
  'administration-invite-uncertain': 'administration-invite-uncertain',
  'administration-loading': 'administration-loading',
  'administration-protocol-denial': 'administration-protocol-denial',
  'administration-revoked': 'administration-revoked',
  'mfa-administration-constance-1440': 'mfa-administration-constance',
  'mfa-administration-review-1440': 'mfa-administration-review',
  'mfa-administration-receipt-1440': 'mfa-administration-receipt',
  'mfa-administration-uncertain': 'mfa-administration-uncertain',
  'mfa-administration-replay-1440': 'mfa-administration-replay',
  'support-review': 'support-administration-review',
  'support-revoked': 'support-administration-revoked',
  'support-access': 'support-access',
  'support-expired': 'support-expired',
  'password-request-form': 'password-request',
  'password-request-generic': 'password-request-accepted',
  'password-reset-1440': 'password-reset',
  'password-reset-completed': 'password-reset-completed',
  'password-reset-uncertain': 'password-reset-uncertain',
});
export const appearanceThemes = Object.freeze(['light', 'dark']);
export const appearanceWidths = Object.freeze([320, 768, 1024, 1440]);

export function appearanceCoverage() {
  const variants = new Set();
  const states = new Set(Object.values(appearanceCases));
  assert.equal(states.size, Object.keys(appearanceCases).length, 'Appearance cases must have unique keys');
  return {
    has(state) { return appearanceThemes.every(theme => appearanceWidths.every(width => variants.has(`${state}/${theme}/${width}`))); },
    record(state, theme, width) {
      assert.ok(states.has(state) && appearanceThemes.includes(theme) && appearanceWidths.includes(width), 'Unknown appearance variant');
      const key = `${state}/${theme}/${width}`;
      assert.ok(!variants.has(key), 'Duplicate appearance variant');
      variants.add(key);
    },
    complete() {
      for (const state of states) assert.ok(this.has(state), `Missing appearance coverage: ${state}`);
      return { states: [...states], themes: appearanceThemes, widths: appearanceWidths, variants: variants.size };
    },
  };
}
