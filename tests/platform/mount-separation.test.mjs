import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertQuarantineSeparated, filesystemLocation, parseMountInfo } from '../../scripts/platform/adoption/mount-separation.mjs';

const TABLE = [
  '22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw',
  '40 22 8:1 /srv/runtime /srv/alias rw,relatime shared:1 - ext4 /dev/sda1 rw',
  '41 22 8:1 /srv/runtime/storage /srv/inner rw,relatime shared:1 - ext4 /dev/sda1 rw',
  '42 22 8:2 / /mnt/data\\040disk rw,relatime - xfs /dev/sdb1 rw',
  '43 22 8:2 / /mnt/data\\040disk rw,relatime master:3 - xfs /dev/sdb1 rw',
].join('\n');

// Distinct objects by path; an alias shares the identity of what it exposes.
const objects = {
  '/': 'a', '/srv': 'b', '/srv/runtime': 'r', '/srv/runtime/storage': 's', '/srv/alias': 'r', '/srv/inner': 's',
  '/srv/alias/inside': 'i', '/srv/custody': 'c', '/srv/backup': 'k', '/srv/quarantine': 'q', '/srv/runtime/inside': 'i',
  '/mnt': 'm', '/mnt/data disk': 'd', '/mnt/data disk/q': 'dq',
};
const identity = path => {
  assert.ok(path in objects, path);
  return { dev: '1', ino: objects[path] };
};
const mounts = parseMountInfo(TABLE);
const separated = (quarantine, roots = ['/srv/runtime', '/srv/custody', '/srv/backup']) =>
  () => assertQuarantineSeparated(quarantine, roots, { identity, mounts });

test('an unrelated quarantine is accepted', () => {
  assert.doesNotThrow(separated('/srv/quarantine'));
  assert.doesNotThrow(separated('/mnt/data disk/q'));
});

test('a quarantine with the identity of a protected root, or of an ancestor or descendant of it, is rejected', () => {
  assert.throws(separated('/srv/alias'), { code: 'adoption_checkpoints_uncertain' });
  assert.throws(separated('/srv/runtime/inside'), { code: 'adoption_checkpoints_uncertain' });
  assert.throws(separated('/srv'), { code: 'adoption_checkpoints_uncertain' });
  assert.throws(separated('/srv/quarantine', ['/srv/runtime/inside', '/srv/quarantine']), { code: 'adoption_checkpoints_uncertain' });
});

test('the identity of the objects alone rejects an alias, whatever the mount table says', () => {
  // A table with a single mount relates paths only lexically, so only identity can see these.
  const plain = parseMountInfo('22 1 8:1 / / rw - ext4 /dev/sda1 rw');
  const check = (quarantine, roots) => () => assertQuarantineSeparated(quarantine, roots, { identity, mounts: plain });
  assert.doesNotThrow(check('/srv/quarantine', ['/srv/runtime']));
  assert.throws(check('/srv/alias', ['/srv/runtime']), { code: 'adoption_checkpoints_uncertain' });
  // Inside a protected root, or containing one, through the identity of an ancestor.
  assert.throws(check('/srv/alias/inside', ['/srv/runtime']), { code: 'adoption_checkpoints_uncertain' });
  assert.throws(check('/srv/runtime', ['/srv/alias/inside']), { code: 'adoption_checkpoints_uncertain' });
});

test('the mount relation rejects a bind mount of a directory inside a protected root', () => {
  // The inner mount has the inode of a descendant, so identity alone cannot see it.
  assert.deepEqual(filesystemLocation('/srv/inner', mounts), { device: '8:1', path: '/srv/runtime/storage' });
  assert.deepEqual(filesystemLocation('/srv/inner/x', mounts), { device: '8:1', path: '/srv/runtime/storage/x' });
  assert.throws(separated('/srv/inner'), { code: 'adoption_checkpoints_uncertain' });
  // The same path on another device is not related.
  assert.doesNotThrow(separated('/mnt/data disk/q', ['/srv/runtime']));
});

test('mount tables are decoded exactly and malformed ones are refused', () => {
  assert.equal(mounts[3].mountPoint, '/mnt/data disk');
  // A later mount of the same point shadows the earlier one.
  assert.equal(filesystemLocation('/mnt/data disk/q', mounts).path, '/q');
  for (const text of ['', 'junk', '1 2 x:y / / rw - ext4 a b']) {
    assert.throws(() => parseMountInfo(text), { code: 'adoption_checkpoints_uncertain' });
  }
});
