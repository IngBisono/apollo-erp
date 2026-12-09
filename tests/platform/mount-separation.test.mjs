import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertQuarantineSeparated, filesystemLocation, parseMountInfo,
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
  () => assertSeparated(quarantine, roots, { identity, mounts, mountId });
const refused = { code: 'adoption_checkpoints_uncertain' };
// Synthetic paths do not exist on the host, so they are their own canonical form.
const assertSeparated = (quarantine, roots, options) => assertQuarantineSeparated(quarantine, roots, { canonical: path => path, ...options });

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
  const check = (quarantine, roots) => () => assertSeparated(quarantine, roots, { identity, mounts: plain, mountId: idsOf({}) });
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

const row = (id, parent, point) => `${id} ${parent} 8:${id} / ${point} rw - ext4 /dev/sda rw`;
const checkTable = (rows, quarantine, roots, ids) => () => assertSeparated(quarantine, roots, {
  identity, mounts: parseMountInfo(rows.join('\n')), mountId: idsOf({ '/srv/over': '1', '/srv/runtime': '1', '/srv/quarantine': '1', ...ids }),
});

test('a namespace root attached to itself, with no mount below the roots, is accepted', () => {
  // The root mount is its own parent: no parent IDs are walked, so this is not special.
  const rows = [row(1, 1, '/')];
  assert.doesNotThrow(checkTable(rows, '/srv/quarantine', ['/srv/over']));
  // The mount point of a root itself is allowed; only what is below it is not.
  assert.doesNotThrow(checkTable([...rows, row(3, 1, '/srv/over')], '/srv/quarantine', ['/srv/over'], { '/srv/over': '3' }));
});

test('any mount below a protected root or the quarantine is refused, visible or not', () => {
  const rows = [row(1, 0, '/'), row(2, 1, '/srv/over/inner')];
  assert.throws(checkTable(rows, '/srv/quarantine', ['/srv/over']), refused);
  // Hidden under a later overmount of the root: still refused.
  assert.throws(checkTable([...rows, row(3, 1, '/srv/over')], '/srv/quarantine', ['/srv/over'], { '/srv/over': '3' }), refused);
  // Three mounts stacked on one point below a root.
  const stacked = [row(1, 0, '/'), row(2, 1, '/srv/over/x'), row(3, 2, '/srv/over/x'), row(4, 3, '/srv/over/x')];
  assert.throws(checkTable(stacked, '/srv/quarantine', ['/srv/over']), refused);
  // Below the quarantine, and a quarantine bound to a submount of a root.
  assert.throws(checkTable(rows, '/srv/over', ['/srv/runtime']), refused);
  assert.throws(checkTable([...rows, row(4, 1, '/srv/inner2')], '/srv/inner2', ['/srv/over'], { '/srv/inner2': '4' }), refused);
  // Mounts elsewhere do not matter.
  assert.doesNotThrow(checkTable(rows, '/srv/quarantine', ['/srv/runtime']));
});

test('mount tables are decoded exactly and malformed ones are refused', () => {
  assert.equal(mounts[3].mountPoint, '/mnt/data disk');
  for (const text of ['', 'junk', '1 2 x:y / / rw - ext4 a b', 'a 2 8:1 / / rw - ext4 a b']) {
    assert.throws(() => parseMountInfo(text), refused);
  }
});

test('a path that is not canonical is refused, so a symlinked ancestor cannot hide a mount', () => {
  const real = path => path.replace('/link/', '/srv/');
  const call = (quarantine, roots) => () => assertQuarantineSeparated(quarantine, roots, {
    identity, mounts, mountId, canonical: real,
  });
  assert.throws(call('/srv/quarantine', ['/link/runtime']), refused);
  assert.throws(call('/link/quarantine', ['/srv/runtime']), refused);
  assert.doesNotThrow(call('/srv/quarantine', ['/srv/runtime']));
});

test('mount points are decoded and compared by whole components', () => {
  // An escaped backslash is a backslash, not the start of another escape.
  assert.equal(parseMountInfo('1 0 8:1 / /srv/a\\134b rw - ext4 a b')[0].mountPoint, '/srv/a\\b');
  assert.equal(parseMountInfo('1 0 8:1 / /srv/a\\134040b rw - ext4 a b')[0].mountPoint, '/srv/a\\040b');
  // A mount at /srv/app2 is not below the root /srv/app, nor the other way round.
  const sibling = [row(1, 0, '/'), row(2, 1, '/srv/app2')];
  const objectsNow = { ...objects, '/srv/app': 'p', '/srv/app2': 'p2' };
  const call = (rows, roots, quarantine = '/srv/quarantine') => () => assertSeparated(quarantine, roots, {
    identity: path => ({ dev: '1', ino: objectsNow[path] }), mounts: parseMountInfo(rows.join('\n')), mountId: () => '1',
  });
  assert.doesNotThrow(call(sibling, ['/srv/app']));
  assert.throws(call([row(1, 0, '/'), row(2, 1, '/srv/app/x')], ['/srv/app']), refused);
  // A trailing slash on the root changes neither rule.
  assert.doesNotThrow(call(sibling, ['/srv/app/']));
  assert.throws(call([row(1, 0, '/'), row(2, 1, '/srv/app/x')], ['/srv/app/']), refused);
  assert.doesNotThrow(call([row(1, 0, '/'), row(2, 1, '/srv/app')], ['/srv/app/']));
});
