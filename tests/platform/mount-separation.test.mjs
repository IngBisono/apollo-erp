import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertQuarantineSeparated, filesystemLocation, parseMountInfo, visibleMounts,
} from '../../scripts/platform/adoption/mount-separation.mjs';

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
  '/srv/over': 'o', '/srv/over/inner': 'n', '/srv/inner2': 'n',
  '/mnt': 'm', '/mnt/data disk': 'd', '/mnt/data disk/q': 'dq',
};
const identity = path => {
  assert.ok(path in objects, path);
  return { dev: '1', ino: objects[path] };
};
const mounts = parseMountInfo(TABLE);
// The kernel's answer for an open object: the mount ID, not a guess from the path.
const idsOf = table => path => table[path] ?? '22';
const mountId = idsOf({ '/srv/alias': '40', '/srv/inner': '41', '/mnt/data disk/q': '43' });
const separated = (quarantine, roots = ['/srv/runtime', '/srv/custody', '/srv/backup']) =>
  () => assertQuarantineSeparated(quarantine, roots, { identity, mounts, mountId });
const refused = { code: 'adoption_checkpoints_uncertain' };

test('an unrelated quarantine is accepted', () => {
  assert.doesNotThrow(separated('/srv/quarantine'));
  assert.doesNotThrow(separated('/mnt/data disk/q'));
});

test('a quarantine with the identity of a protected root, or of an ancestor or descendant of it, is rejected', () => {
  assert.throws(separated('/srv/alias'), refused);
  assert.throws(separated('/srv/runtime/inside'), refused);
  assert.throws(separated('/srv'), refused);
  assert.throws(separated('/srv/quarantine', ['/srv/runtime/inside', '/srv/quarantine']), refused);
});

test('the identity of the objects alone rejects an alias, whatever the mount table says', () => {
  // A table with a single mount relates paths only lexically, so only identity can see these.
  const plain = parseMountInfo('22 1 8:1 / / rw - ext4 /dev/sda1 rw');
  const check = (quarantine, roots) => () => assertQuarantineSeparated(quarantine, roots, { identity, mounts: plain, mountId: idsOf({}) });
  assert.doesNotThrow(check('/srv/quarantine', ['/srv/runtime']));
  assert.throws(check('/srv/alias', ['/srv/runtime']), refused);
  // Inside a protected root, or containing one, through the identity of an ancestor.
  assert.throws(check('/srv/alias/inside', ['/srv/runtime']), refused);
  assert.throws(check('/srv/runtime', ['/srv/alias/inside']), refused);
});

test('the mount relation rejects a bind mount of a directory inside a protected root', () => {
  // The inner mount has the inode of a descendant, so identity alone cannot see it.
  assert.deepEqual(filesystemLocation('/srv/inner', '41', mounts), { device: '8:1', path: '/srv/runtime/storage' });
  assert.deepEqual(filesystemLocation('/srv/inner/x', '41', mounts), { device: '8:1', path: '/srv/runtime/storage/x' });
  assert.throws(separated('/srv/inner'), refused);
  // The same path on another device is not related.
  assert.doesNotThrow(separated('/mnt/data disk/q', ['/srv/runtime']));
  // A mount that does not contain the path is never accepted as its mount.
  assert.throws(() => filesystemLocation('/srv/quarantine', '41', mounts), refused);
  assert.throws(() => filesystemLocation('/srv/quarantine', '999', mounts), refused);
});

const LAYERED = [
  '1 0 8:1 / / rw - ext4 /dev/sda1 rw',
  '2 1 8:5 / /srv/over/inner rw - ext4 /dev/sdc rw',
  '3 1 8:6 / /srv/over rw - ext4 /dev/sdd rw',
  '4 1 8:5 / /srv/inner2 rw - ext4 /dev/sdc rw',
];

test('a mount hidden by an overmount takes no part in the decision', () => {
  const table = parseMountInfo(LAYERED.slice(0, 3).join('\n'));
  // Mount 2 sits below the directory that mount 3 covers, so it cannot be reached.
  assert.deepEqual(visibleMounts(table).map(mount => mount.id), ['1', '3']);
  const ids = idsOf({ '/srv/over': '3', '/srv/quarantine': '1' });
  assert.doesNotThrow(() => assertQuarantineSeparated('/srv/quarantine', ['/srv/over'], { identity, mounts: table, mountId: ids }));
  // Mounts stacked on one point and mounts attached below a hidden one are hidden too.
  const stacked = parseMountInfo(['1 0 8:1 / / rw - ext4 a b', '2 1 8:5 / /srv/x rw - ext4 a b', '3 2 8:6 / /srv/x rw - ext4 a b',
    '4 2 8:7 / /srv/x/y rw - ext4 a b'].join('\n'));
  assert.deepEqual(visibleMounts(stacked).map(mount => mount.id), ['1', '3']);
});

test('a visible mount below a protected root or the quarantine is rejected, and so is a quarantine bound to it', () => {
  const table = parseMountInfo([LAYERED[0], LAYERED[1], LAYERED[3]].join('\n'));
  const ids = idsOf({ '/srv/over': '1', '/srv/over/inner': '2', '/srv/inner2': '4', '/srv/quarantine': '1', '/srv/runtime': '1' });
  const check = (quarantine, roots) => () => assertQuarantineSeparated(quarantine, roots, { identity, mounts: table, mountId: ids });
  // Neither the inode chains nor the devices of the roots relate this alias to its submount.
  assert.throws(check('/srv/inner2', ['/srv/over']), refused);
  assert.throws(check('/srv/quarantine', ['/srv/over']), refused);
  // The same layout is fine once the submount is not below the root.
  assert.doesNotThrow(check('/srv/quarantine', ['/srv/runtime']));
  // A submount below the quarantine is refused as well.
  assert.throws(check('/srv/over', ['/srv/runtime']), refused);
});

test('mount tables are decoded exactly and malformed ones are refused', () => {
  assert.equal(mounts[3].mountPoint, '/mnt/data disk');
  // A later mount of the same point shadows the earlier one.
  assert.deepEqual(visibleMounts(mounts).map(mount => mount.id), ['22', '40', '41', '43']);
  for (const text of ['', 'junk', '1 2 x:y / / rw - ext4 a b', 'a 2 8:1 / / rw - ext4 a b']) {
    assert.throws(() => parseMountInfo(text), refused);
  }
});
