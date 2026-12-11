import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { embeddedComponents } from '../../scripts/legal/embedded.mjs';
import { buildInventory } from '../../scripts/legal/inventory.mjs';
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

test('embedded component is blocked when its locked host is absent or differs', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-embedded-host-'));
  try {
    const { component } = embeddedComponents[0];
    const lockPath = resolve(root, 'apps/backoffice/package-lock.json');
    mkdirSync(resolve(root, 'apps/backoffice'), { recursive: true });
    const noticeText = 'Synthetic retained notice for this test fixture.';
    writeFileSync(resolve(root, 'notice.txt'), noticeText);
    const host = { version: '8.4.1', resolved: component.distribution, integrity: component.integrity };
    const verify = value => {
      writeFileSync(lockPath, JSON.stringify({ packages: value ? { 'node_modules/vite': value } : {} }));
      const record = { id: component.id, declaredLicense: component.declaredLicense,
        distribution: component.distribution, integrity: component.integrity,
        notices: [{ file: 'notice.txt', origin: 'fixture', sha256: sha256(noticeText) }] };
      return buildInventory([component], { records: [record] },
        { reviews: [], exceptions: [], metadataResolutions: [] }, root).components[0];
    };

    assert.equal(verify(host).decision, 'permitted-for-local-development', 'current locked host is accepted');
    for (const changedHost of [
      undefined,
      { ...host, version: '8.4.2' },
      { ...host, resolved: 'https://registry.npmjs.org/vite/-/vite-8.4.2.tgz' },
      { ...host, integrity: 'sha512-different' },
    ]) {
      const result = verify(changedHost);
      assert.equal(result.decision, 'blocked');
      assert.match(result.errors.join(' '), /Re-review embedded component against locked host/);
    }
  } finally { rmSync(root, { recursive: true }); }
});
