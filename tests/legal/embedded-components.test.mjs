import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { embeddedComponents } from '../../scripts/legal/embedded.mjs';
import { buildInventory, cycloneDx, validateEmbeddedProvenance, verifySourceArchives } from '../../scripts/legal/inventory.mjs';
import { sha256 } from '../../scripts/legal/archives.mjs';

test('Vite embedded wasm-feature-detect has versioned provenance and retained Apache notice', () => {
  const viteEntry = embeddedComponents.find(({ component }) =>
    component.id === 'embedded:wasm-feature-detect@1.10.1');
  assert.ok(viteEntry, 'the Vite embedded component is registered');
  const { component, evidence } = viteEntry;
  assert.equal(component.id, 'embedded:wasm-feature-detect@1.10.1');
  assert.equal(component.declaredLicense, 'Apache-2.0');
  assert.equal(component.sourceReference, 'v1.10.1');
  assert.equal(component.embeddedIn, 'npm:vite@8.4.1');
  assert.equal(component.distribution, evidence.distribution);
  assert.equal(component.integrity, evidence.integrity);
  assert.equal(evidence.sourceUrl,
    'https://codeload.github.com/GoogleChromeLabs/wasm-feature-detect/tar.gz/d99a11e47c8380eda3f17c789591a89dcc083656');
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
    const { component, evidence } = embeddedComponents[0];
    const lockPath = resolve(root, 'apps/backoffice/package-lock.json');
    mkdirSync(resolve(root, 'apps/backoffice'), { recursive: true });
    const noticeText = readFileSync(resolve(process.cwd(), evidence.notices[0].file), 'utf8');
    mkdirSync(resolve(root, 'docs/licensing/texts'), { recursive: true });
    writeFileSync(resolve(root, evidence.notices[0].file), noticeText);
    const host = { version: '8.4.1', resolved: component.distribution, integrity: component.integrity };
    const verify = value => {
      writeFileSync(lockPath, JSON.stringify({ packages: value ? { 'node_modules/vite': value } : {} }));
      const record = structuredClone(evidence);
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

test('every reviewed embedded field is required and must match generated evidence', () => {
  const reviewed = embeddedComponents[0];
  const check = (item = structuredClone(reviewed.component), record = structuredClone(reviewed.evidence)) =>
    validateEmbeddedProvenance(item, record, reviewed);
  assert.equal(check(), null, 'reviewed provenance is the positive control');

  const mutations = [
    ['name', item => { item.name = undefined; }, item => { item.name = 'other'; }],
    ['version', item => { item.version = undefined; }, item => { item.version = '0.0.0'; }],
    ['license', item => { item.declaredLicense = undefined; }, item => { item.declaredLicense = 'MIT'; }],
    ['host', item => { item.embeddedIn = undefined; }, item => { item.embeddedIn = 'npm:other@1.0.0'; }],
    ['location', item => { item.locations = undefined; }, item => { item.locations = ['other/package-lock.json#node_modules/vite']; }],
    ['notice URL', (_item, record) => { record.notices[0].origin = undefined; }, (_item, record) => { record.notices[0].origin = 'https://example.invalid/LICENSE'; }],
    ['notice path', (_item, record) => { record.notices[0].file = undefined; }, (_item, record) => { record.notices[0].file = 'other/license.txt'; }],
    ['notice hash', (_item, record) => { record.notices[0].sha256 = undefined; }, (_item, record) => { record.notices[0].sha256 = '0'.repeat(64); }],
    ['source URL', (_item, record) => { record.sourceUrl = undefined; }, (_item, record) => { record.sourceUrl = 'https://example.invalid/source.tar.gz'; }],
    ['source SHA-256', (_item, record) => { record.sourceSha256 = undefined; }, (_item, record) => { record.sourceSha256 = '0'.repeat(64); }],
  ];
  for (const [field, remove, alter] of mutations) {
    for (const mutate of [remove, alter]) {
      const item = structuredClone(reviewed.component);
      const record = structuredClone(reviewed.evidence);
      mutate(item, record);
      assert.match(check(item, record), /Re-review embedded component/,
        `${field} ${mutate === remove ? 'absence' : 'alteration'} must fail closed`);
    }
  }
});

test('the inventory gate blocks a missing or altered source reference even for a permissive license', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-embedded-provenance-'));
  try {
    const { component, evidence } = embeddedComponents[0];
    mkdirSync(resolve(root, 'apps/backoffice'), { recursive: true });
    writeFileSync(resolve(root, 'apps/backoffice/package-lock.json'), JSON.stringify({ packages: {
      'node_modules/vite': { version: '8.4.1', resolved: component.distribution, integrity: component.integrity },
    } }));
    mkdirSync(resolve(root, 'docs/licensing/texts'), { recursive: true });
    writeFileSync(resolve(root, evidence.notices[0].file), readFileSync(resolve(process.cwd(), evidence.notices[0].file)));
    const policy = { reviews: [], exceptions: [], metadataResolutions: [] };
    const verify = record => buildInventory([component], { records: [record] }, policy, root).components[0];
    assert.equal(verify(structuredClone(evidence)).decision, 'permitted-for-local-development');
    for (const record of [
      { ...structuredClone(evidence), sourceUrl: undefined },
      { ...structuredClone(evidence), sourceSha256: '0'.repeat(64) },
    ]) assert.equal(verify(record).decision, 'blocked');
  } finally { rmSync(root, { recursive: true }); }
});

test('legal SBOM carries the reviewed embedded notice and corresponding source fields', () => {
  const { component, evidence } = embeddedComponents[0];
  const inventory = { components: [{ ...component, decision: 'permitted-for-local-development',
    selectedLicenses: ['Apache-2.0'], notices: evidence.notices,
    correspondingSource: { url: evidence.sourceUrl, sha256: evidence.sourceSha256 } }] };
  const bom = cycloneDx(inventory, []);
  const properties = Object.fromEntries(bom.components[0].properties.map(property => [property.name, property.value]));
  assert.equal(properties['apollo:embedded-in'], component.embeddedIn);
  assert.equal(properties['apollo:lock-locations'], JSON.stringify(component.locations));
  assert.equal(properties['apollo:embedded-notices'], JSON.stringify(evidence.notices));
  assert.equal(properties['apollo:embedded-source-url'], evidence.sourceUrl);
  assert.equal(properties['apollo:embedded-source-sha256'], evidence.sourceSha256);
});

test('CycloneDX preserves blocked embedded notice findings without serializing malformed entries', () => {
  const { component, evidence } = embeddedComponents[0];
  const policy = { reviews: [], exceptions: [], metadataResolutions: [] };
  for (const notices of [{ malformed: true }, [null, evidence.notices[0]]]) {
    const inventory = buildInventory([component], { records: [{ ...evidence, notices }] }, policy, process.cwd());
    assert.equal(inventory.components[0].decision, 'blocked');
    assert.ok(inventory.findings.some(({ id }) => id === component.id));

    const bom = cycloneDx(inventory, []);
    const properties = Object.fromEntries(bom.components[0].properties.map(property => [property.name, property.value]));
    assert.equal(properties['apollo:embedded-notices'], JSON.stringify(
      Array.isArray(notices) ? [evidence.notices[0]] : []));
  }
});

test('--verify-sources rejects missing or changed embedded source references and verifies bytes', async () => {
  const record = structuredClone(embeddedComponents[0].evidence);
  const bytes = Buffer.from('reviewed source archive bytes');
  const loaded = [];
  assert.equal(await verifySourceArchives([record], async url => { loaded.push(url); return bytes; }, () => record.sourceSha256), 1);
  assert.deepEqual(loaded, [record.sourceUrl]);
  for (const changed of [
    { ...record, sourceUrl: undefined }, { ...record, sourceSha256: undefined },
    { ...record, sourceUrl: 'https://example.invalid/source.tar.gz' },
    { ...record, sourceSha256: '0'.repeat(64) },
    undefined,
  ]) {
    await assert.rejects(verifySourceArchives(changed ? [changed] : [], async () => bytes), /Re-review embedded component/);
  }
  await assert.rejects(verifySourceArchives([record], async () => Buffer.from('altered')), /Source archive changed/);
});
