import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildInventory, cycloneDx } from '../../scripts/legal/inventory.mjs';
import { sha256 } from '../../scripts/legal/archives.mjs';
import { sourceTreeHash } from '../../scripts/legal/evidence.mjs';

test('inventory positive control and real negative policy/evidence cases use the same verifier', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-inventory-test-'));
  try {
    const text = 'Synthetic fixture notice; this is not a grant for any real dependency.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const item = { id: 'fixture:library@1', name: 'library', version: '1', declaredLicense: 'MIT',
      scope: 'runtime', direct: true, locations: ['fixture.json'], distribution: 'https://fixture.invalid/1' };
    const record = { id: item.id, declaredLicense: 'MIT', distribution: item.distribution,
      notices: [{ file: 'notice.txt', origin: 'fixture', sha256: sha256(text) }] };
    const policy = { reviews: [], exceptions: [], metadataResolutions: [] };
    const verify = (input = item, receipt = record, rules = policy) =>
      buildInventory([input], { records: [receipt] }, rules, root);
    assert.equal(verify().findings.length, 0);
    assert.equal(verify().components[0].decision, 'permitted-for-local-development');
    for (const license of ['GPL-3.0-only', 'AGPL-3.0-only', 'SSPL-1.0', 'BUSL-1.1', 'LicenseRef-Unknown', undefined, 'MPL-2.0']) {
      assert.equal(verify({ ...item, declaredLicense: license }, { ...record, declaredLicense: license }).findings.length, 1);
    }
    for (const receipt of [{ ...record, notices: [] }, { ...record, distribution: 'different' },
      { ...record, notices: [{ ...record.notices[0], sha256: '0'.repeat(64) }] }]) {
      assert.equal(verify(item, receipt).findings.length, 1);
    }
    const absent = { ...item, declaredLicense: undefined, integrity: 'bound-artifact' };
    const resolved = { ...record, declaredLicense: undefined, integrity: absent.integrity, packageLicense: 'MIT' };
    assert.equal(verify(absent, resolved).findings.length, 1);
    assert.equal(verify(absent, resolved, { ...policy, metadataResolutions: [
      { id: item.id, integrity: absent.integrity, license: 'MIT', reason: 'Explicit fixture review' },
    ] }).findings.length, 0);
    assert.throws(() => buildInventory([item], { records: [record, record] }, policy, root), /Duplicate/);
    assert.throws(() => buildInventory([], { records: [record] }, policy, root), /set mismatch/);
    const bom = cycloneDx(verify(), [{ path: 'fixture.json', sha256: 'a'.repeat(64) }]);
    assert.equal(bom.components[0]['bom-ref'], item.id);
    assert.deepEqual(bom.components[0].licenses, [{ expression: 'MIT' }]);
  } finally { rmSync(root, { recursive: true }); }
});

test('effective license resolutions are bound to the exact artifact and keep declared metadata', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-license-resolution-'));
  try {
    const text = 'Synthetic notice; this is not a license grant for a real package.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const item = { id: 'npm:fixture@1', name: 'fixture', version: '1', declaredLicense: 'MIT',
      integrity: 'sha512-bound-fixture', scope: 'tooling', locations: [] };
    const record = { id: item.id, declaredLicense: item.declaredLicense, integrity: item.integrity,
      notices: [{ file: 'notice.txt', origin: 'fixture', sha256: sha256(text) }] };
    const resolution = { id: item.id, integrity: item.integrity, license: 'MIT-0', reason: 'Reviewed exact artifact' };
    const exception = { id: item.id, scope: 'tooling', license: 'MIT-0', reason: 'Reviewed tooling grant' };
    const policy = { reviews: [], exceptions: [exception], metadataResolutions: [resolution] };
    const verify = (input = item, rules = policy) => buildInventory([input],
      { records: [{ ...record, id: input.id, integrity: input.integrity }] }, rules, root);
    const result = verify();
    assert.equal(result.findings.length, 0);
    assert.equal(result.components[0].declaredLicense, 'MIT');
    assert.equal(result.components[0].effectiveLicense, 'MIT-0');
    assert.deepEqual(result.components[0].selectedLicenses, ['MIT-0']);
    for (const change of [{ integrity: 'different' }, { id: 'npm:fixture@2' }, { reason: '' }]) {
      const other = verify(item, { ...policy, metadataResolutions: [{ ...resolution, ...change }] });
      assert.equal(other.components[0].effectiveLicense, undefined);
      assert.deepEqual(other.components[0].selectedLicenses, ['MIT']);
    }
    assert.equal(verify({ ...item, scope: 'runtime' }).findings.length, 1);
    assert.equal(verify(item, { ...policy, exceptions: [] }).findings.length, 1);
    assert.equal(verify(item, { ...policy, metadataResolutions: [{ ...resolution, license: 'LicenseRef-Unknown' }] }).findings.length, 1);
    assert.equal(verify({ ...item, integrity: undefined }, { ...policy,
      metadataResolutions: [{ ...resolution, integrity: undefined }] }).components[0].effectiveLicense, undefined);
    assert.throws(() => verify(item, { ...policy, metadataResolutions: [resolution, resolution] }), /Duplicate license resolution/);
    writeFileSync(resolve(root, 'notice.txt'), 'tampered');
    assert.equal(verify().findings.length, 1);
  } finally { rmSync(root, { recursive: true }); }
});

test('copyleft fingerprints and modified sources must agree with the reviewed files', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-copyleft-test-'));
  try {
    const directory = resolve(root, 'vendor/library');
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'library.php'), '<?php /* fixture */');
    const text = 'Synthetic retained notice, not a license for an actual package.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const notice = { file: 'notice.txt', origin: 'fixture', sha256: sha256(text) };
    const sourceUrl = `https://codeload.github.com/example/library/tar.gz/${'a'.repeat(40)}`;
    const item = { id: 'composer:fixture@1', declaredLicense: 'LGPL-2.1-only', directory, locations: [] };
    const record = { id: item.id, declaredLicense: item.declaredLicense, notices: [notice], sourceNotices: [notice],
      sourceUrl, sourceSha256: 'b'.repeat(64), installedTreeSha256: sourceTreeHash(directory) };
    const review = { id: item.id, license: item.declaredLicense, sourceUrl, sourceSha256: record.sourceSha256,
      linkage: 'replaceable PHP', reason: 'fixture review', modification: 'unmodified' };
    const verify = (receipt = record, rule = review) => buildInventory([item], { records: [receipt] },
      { reviews: [rule], exceptions: [], metadataResolutions: [] }, root);
    assert.equal(verify().findings.length, 0);
    assert.equal(verify({ ...record, sourceNotices: [] }).findings.length, 1);
    assert.equal(verify({ ...record, sourceSha256: 'c'.repeat(64) }).findings.length, 1);
    writeFileSync(resolve(directory, 'library.php'), '<?php /* changed */');
    assert.equal(verify().findings.length, 1);
    const modified = { path: 'vendor/library/library.php', sha256: sha256('<?php /* changed */') };
    assert.equal(verify(record, { ...review, modification: 'modified', modifiedSource: [modified],
      changeNotice: 'Fixture modification only' }).findings.length, 0);
    assert.equal(verify(record, { ...review, modification: 'modified', modifiedSource: [{ ...modified, sha256: '0'.repeat(64) }],
      changeNotice: 'Fixture modification only' }).findings.length, 1);
  } finally { rmSync(root, { recursive: true }); }
});

test('MPL distribution fingerprints detect installed modifications and missing evidence', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-mpl-test-'));
  try {
    const directory = resolve(root, 'apps/ui/node_modules/library');
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'index.js'), '/* original fixture */');
    const text = 'Synthetic notice, not an actual license grant.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const notice = { file: 'notice.txt', origin: 'fixture', sha256: sha256(text) };
    const sourceUrl = `https://codeload.github.com/example/library/tar.gz/${'a'.repeat(40)}`;
    const item = { id: 'npm:fixture@1', declaredLicense: 'MPL-2.0',
      locations: ['apps/ui/package-lock.json#node_modules/library'] };
    const record = { id: item.id, declaredLicense: item.declaredLicense, notices: [notice], sourceNotices: [notice],
      sourceUrl, sourceSha256: 'b'.repeat(64), distributionTreeSha256: sourceTreeHash(directory) };
    const review = { id: item.id, license: item.declaredLicense, sourceUrl, sourceSha256: record.sourceSha256,
      linkage: 'separate replaceable file', reason: 'fixture review', modification: 'unmodified' };
    const verify = receipt => buildInventory([item], { records: [receipt] },
      { reviews: [review], exceptions: [], metadataResolutions: [] }, root);
    assert.equal(verify(record).findings.length, 0);
    assert.equal(verify({ ...record, distributionTreeSha256: undefined }).findings.length, 1);
    writeFileSync(resolve(directory, 'index.js'), '/* modified fixture */');
    assert.equal(verify(record).findings.length, 1);
  } finally { rmSync(root, { recursive: true }); }
});

test('LGPL-3 requires retained GPL-3 supplemental text with a valid digest', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'apollo-lgpl3-test-'));
  try {
    const directory = resolve(root, 'vendor/library');
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'library.php'), '<?php /* original fixture */');
    const text = 'Synthetic fixture notice, not an actual license grant.';
    writeFileSync(resolve(root, 'notice.txt'), text);
    const supplement = 'GNU GENERAL PUBLIC LICENSE\nVersion 3';
    writeFileSync(resolve(root, 'supplement.txt'), supplement);
    const notice = { file: 'notice.txt', origin: 'fixture', sha256: sha256(text) };
    const sourceUrl = `https://codeload.github.com/example/library/tar.gz/${'a'.repeat(40)}`;
    const item = { id: 'composer:fixture@1', declaredLicense: 'LGPL-3.0-only', directory, locations: [] };
    const record = { id: item.id, declaredLicense: item.declaredLicense, notices: [notice], sourceNotices: [notice],
      sourceUrl, sourceSha256: 'b'.repeat(64), installedTreeSha256: sourceTreeHash(directory) };
    const review = { id: item.id, license: item.declaredLicense, sourceUrl, sourceSha256: record.sourceSha256,
      linkage: 'replaceable PHP', reason: 'fixture review', modification: 'unmodified' };
    const verify = gpl3Supplement => buildInventory([item], { records: [record] },
      { reviews: [review], exceptions: [], metadataResolutions: [], gpl3Supplement }, root);
    const file = { path: 'supplement.txt', sha256: sha256(supplement) };
    assert.equal(verify(file).findings.length, 0);
    assert.equal(verify(undefined).findings.length, 1);
    assert.equal(verify({ ...file, sha256: '0'.repeat(64) }).findings.length, 1);
    writeFileSync(resolve(root, file.path), text);
    assert.equal(verify({ ...file, sha256: sha256(text) }).findings.length, 1);
  } finally { rmSync(root, { recursive: true }); }
});
