import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sha256 } from '../../scripts/legal/archives.mjs';
import { buildInventory } from '../../scripts/legal/inventory.mjs';

test('a reviewed fragment requires its original source and the actual adapted bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'apollo-fragment-test-'));
  try {
    const notice = 'Synthetic fixture notice, not a license grant for a real component.';
    const source = '/* synthetic original source */', adapted = '/* synthetic adaptation */';
    for (const [name, text] of [['notice.txt', notice], ['source.txt', source], ['adapted.tsx', adapted]]) {
      writeFileSync(join(root, name), text, { flag: 'wx' });
    }
    const sourceFiles = [{ path: 'source.txt', sha256: sha256(source), origin: 'https://fixture.invalid/pinned/source' }];
    const component = { id: 'fragment:fixture@1', declaredLicense: 'MIT', scope: 'runtime', sourceFiles, locations: ['adapted.tsx'] };
    const record = { id: component.id, declaredLicense: 'MIT', sourceFiles,
      notices: [{ file: 'notice.txt', sha256: sha256(notice), origin: 'fixture' }],
      modifiedFiles: [{ path: 'adapted.tsx', sha256: sha256(adapted) }] };
    const verify = value => buildInventory([component], { records: [value] },
      { reviews: [], exceptions: [], metadataResolutions: [] }, root);
    assert.equal(verify(record).findings.length, 0);
    assert.equal(verify({ ...record, sourceFiles: undefined }).findings.length, 1);
    assert.equal(verify({ ...record, sourceFiles: [] }).findings.length, 1);
    assert.equal(verify({ ...record, modifiedFiles: undefined }).findings.length, 1);
    assert.equal(verify({ ...record, modifiedFiles: [] }).findings.length, 1);
    assert.equal(verify({ ...record, sourceFiles: [{ ...sourceFiles[0], origin: 'different' }] }).findings.length, 1);
    writeFileSync(join(root, 'source.txt'), 'changed source');
    assert.equal(verify(record).findings.length, 1);
    writeFileSync(join(root, 'source.txt'), source);
    writeFileSync(join(root, 'adapted.tsx'), 'changed adaptation');
    assert.equal(verify(record).findings.length, 1);
  } finally { rmSync(root, { recursive: true }); }
});
