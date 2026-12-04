import { lstatSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { profileFailure } from '../systemd-profile.mjs';

const MOUNTINFO = '/proc/self/mountinfo';

function uncertain(condition) {
  if (!condition) throw profileFailure('adoption_checkpoints_uncertain');
}

const unescapeMount = value => value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));

// One entry per mount: the device, the directory of that filesystem it exposes
// (`root`, which differs from "/" for bind mounts of a subdirectory) and where
// it is attached. A malformed table is never interpreted.
export function parseMountInfo(text) {
  const mounts = text.split('\n').filter(Boolean).map(line => {
    const field = line.split(' ');
    uncertain(field.length >= 10 && /^\d+:\d+$/.test(field[2]) && field[3].startsWith('/') && field[4].startsWith('/'));
    return { device: field[2], root: posix.normalize(unescapeMount(field[3])), mountPoint: posix.normalize(unescapeMount(field[4])) };
  });
  uncertain(mounts.length > 0);
  return mounts;
}

const contains = (parent, child) => {
  const path = posix.relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith('../') && !posix.isAbsolute(path));
};

// Location of a physical path as (device, directory inside that filesystem), so a
// bind mount and the directory it exposes resolve to the same place. The deepest
// mount point wins and a later mount of the same point shadows an earlier one.
export function filesystemLocation(path, mounts) {
  let best;
  for (const mount of mounts) {
    if (contains(mount.mountPoint, path) && (!best || mount.mountPoint.length >= best.mountPoint.length)) best = mount;
  }
  uncertain(best);
  return { device: best.device, path: posix.join(best.root, posix.relative(best.mountPoint, path)) };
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
// the path and of every ancestor); mount relations catch a bind mount of a
// subdirectory, which has the identity of a descendant rather than of the root.
export function assertQuarantineSeparated(quarantine, protectedRoots, { identity, mounts }) {
  const quarantineChain = chain(quarantine, identity);
  const quarantineLocation = filesystemLocation(quarantine, mounts);
  for (const root of protectedRoots) {
    const rootChain = chain(root, identity);
    // Each chain starts with the object itself, so identity, containment and
    // being contained are the two membership tests.
    uncertain(!rootChain.includes(quarantineChain[0]) && !quarantineChain.includes(rootChain[0]));
    const location = filesystemLocation(root, mounts);
    uncertain(location.device !== quarantineLocation.device ||
      (!contains(location.path, quarantineLocation.path) && !contains(quarantineLocation.path, location.path)));
  }
}

export const hostIdentity = path => {
  const { dev, ino } = lstatSync(path, { bigint: true });
  return { dev: String(dev), ino: String(ino) };
};

export const hostMounts = () => parseMountInfo(readFileSync(MOUNTINFO, 'utf8'));
