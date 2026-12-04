import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { profileFailure } from '../systemd-profile.mjs';

const MOUNTINFO = '/proc/self/mountinfo';

function uncertain(condition) {
  if (!condition) throw profileFailure('adoption_checkpoints_uncertain');
}

const unescapeMount = value => value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));

// One entry per mount: its ID, the ID of the mount it is attached to, the device,
// the directory of that filesystem it exposes (`root`, which differs from "/" for
// bind mounts of a subdirectory) and where it is attached. A malformed table is
// never interpreted.
export function parseMountInfo(text) {
  const mounts = text.split('\n').filter(Boolean).map(line => {
    const field = line.split(' ');
    uncertain(field.length >= 10 && /^\d+$/.test(field[0]) && /^\d+$/.test(field[1]) && /^\d+:\d+$/.test(field[2]) &&
      field[3].startsWith('/') && field[4].startsWith('/'));
    return {
      id: field[0], parent: field[1], device: field[2],
      root: posix.normalize(unescapeMount(field[3])), mountPoint: posix.normalize(unescapeMount(field[4])),
    };
  });
  uncertain(mounts.length > 0);
  return mounts;
}

const contains = (parent, child) => {
  const path = posix.relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('../') && !posix.isAbsolute(path));
};

const inside = (parent, child) => child !== parent && contains(parent, child);

// Location of an opened directory as (device, directory inside that filesystem), so
// a bind mount and the directory it exposes resolve to the same place. The mount is
// the one the kernel reports for the open object, never a guess from the path text.
export function filesystemLocation(path, mountId, mounts) {
  const mount = mounts.find(candidate => candidate.id === mountId);
  uncertain(mount && contains(mount.mountPoint, path));
  return { device: mount.device, path: posix.join(mount.root, posix.relative(mount.mountPoint, path)) };
}

// A mount is visible when no later mount covers its mount point or a directory above
// it, and the mount it is attached to is visible. Mounts hidden under an overmount
// cannot be reached and play no part in the decision.
export function visibleMounts(mounts) {
  const byId = new Map(mounts.map(mount => [mount.id, mount]));
  const ancestor = (candidate, mount) => {
    for (let current = byId.get(mount.parent), steps = 0; current && steps <= mounts.length; current = byId.get(current.parent), ++steps) {
      if (current === candidate) return true;
    }
    return false;
  };
  // A mount stacked on its parent at the same point covers the parent, yet it is
  // attached to it: that covering does not hide the child.
  const covered = (mount, index, stackedChild) => mounts.some((other, position) => other !== mount &&
    contains(other.mountPoint, mount.mountPoint) && !ancestor(other, mount) &&
    !(other === stackedChild && other.mountPoint === mount.mountPoint) &&
    (other.mountPoint !== mount.mountPoint || ancestor(mount, other) || position > index));
  const visible = (mount, index, stackedChild, depth = 0) => {
    uncertain(depth <= mounts.length);
    const parent = byId.get(mount.parent);
    return !covered(mount, index, stackedChild) &&
      (!parent || visible(parent, mounts.indexOf(parent), mount, depth + 1));
  };  return mounts.filter((mount, index) => visible(mount, index));
}

const key = ({ dev, ino }) => `${dev}:${ino}`;

function chain(path, identity) {
  const identities = [];
  for (let current = path; ; current = posix.dirname(current)) {
    identities.push(key(identity(current)));
    if (current === posix.dirname(current)) return identities;
  }
}

// Reject a quarantine that is, contains, is contained by, or is a mount alias of any
// protected root. Identities come from the filesystem objects (device and inode of
// the path and of every ancestor); the mount of each open object is identified by
// its mount ID, and its location catches a bind mount of a subdirectory, which has
// the identity of a descendant rather than of the root. The layout itself is also
// restricted: no visible mount may be attached below the quarantine or a protected
// root, because such a submount can be aliased in ways that neither check sees.
export function assertQuarantineSeparated(quarantine, protectedRoots, { identity, mounts, mountId }) {
  const visible = visibleMounts(mounts);
  for (const path of [quarantine, ...protectedRoots]) {
    uncertain(!visible.some(mount => inside(path, mount.mountPoint)));
  }
  const quarantineChain = chain(quarantine, identity);
  const quarantineLocation = filesystemLocation(quarantine, mountId(quarantine), mounts);
  for (const root of protectedRoots) {
    const rootChain = chain(root, identity);
    // Each chain starts with the object itself, so identity, containment and
    // being contained are the two membership tests.
    uncertain(!rootChain.includes(quarantineChain[0]) && !quarantineChain.includes(rootChain[0]));
    const location = filesystemLocation(root, mountId(root), mounts);
    uncertain(location.device !== quarantineLocation.device ||
      (!contains(location.path, quarantineLocation.path) && !contains(quarantineLocation.path, location.path)));
  }
}

export const hostIdentity = path => {
  const { dev, ino } = lstatSync(path, { bigint: true });
  return { dev: String(dev), ino: String(ino) };
};

// Mount ID of the object opened right now at `path`, read from the kernel's
// description of that descriptor. `expected` is the identity the adapter opened.
export const hostMountId = (path, expected) => {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const { dev, ino } = fstatSync(fd, { bigint: true });
    uncertain(!expected || (String(dev) === expected.dev && String(ino) === expected.ino));
    const id = /^mnt_id:\s*(\d+)$/m.exec(readFileSync(`/proc/self/fdinfo/${fd}`, 'utf8'));
    uncertain(id);
    return id[1];
  } finally {
    closeSync(fd);
  }
};

export const hostMounts = () => parseMountInfo(readFileSync(MOUNTINFO, 'utf8'));