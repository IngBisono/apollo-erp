import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { embeddedComponents } from '../../scripts/legal/embedded.mjs';
import { sha256 } from '../../scripts/legal/archives.mjs';

test('Vite embedded wasm-feature-detect has versioned provenance and retained Apache notice', () => {
  assert.equal(embeddedComponents.length, 1);
  const { component, evidence } = embeddedComponents[0];
  assert.equal(component.id, 'embedded:wasm-feature-detect@1.10.1');
  assert.equal(component.declaredLicense, 'Apache-2.0');
  assert.equal(component.sourceReference, 'v1.10.1');
  assert.equal(component.embeddedIn, 'npm:vite@8.4.1');
  assert.equal(component.distribution, evidence.distribution);
  assert.equal(component.integrity, evidence.integrity);
  assert.equal(evidence.sourceUrl,
    'https://codeload.github.com/GoogleChromeLabs/wasm-feature-detect/tar.gz/refs/tags/v1.10.1');
  assert.match(evidence.sourceSha256, /^[a-f0-9]{64}$/);

  const notice = evidence.notices[0];
  const text = readFileSync(notice.file, 'utf8');
  assert.equal(sha256(text), notice.sha256);
  assert.match(text, /## wasm-feature-detect\nLicense: Apache-2\.0/);
  assert.match(text, /https:\/\/github\.com\/GoogleChromeLabs\/wasm-feature-detect/);
});
