import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { validateDeploymentDescriptor } from './deployment-descriptor.mjs';
import { HOST_PARENT, checkedDescriptor, profileFailure, validateHost } from './systemd-profile.mjs';

const MAX_BYTES = 16 * 1024;
const IDENTITIES = posix.join(HOST_PARENT, '.identities');

function trusted(info, directory) {
  if (!(directory ? info.isDirectory() : info.isFile()) || info.uid !== 0 || (info.mode & 0o022)) {
    throw profileFailure('unit_authority');
  }
  return info;
}

function trustedDirectories(path) {
  trusted(lstatSync('/'), true);
  let current = '/';
  for (const name of path.split('/').filter(Boolean)) {
    current = posix.join(current, name);
    trusted(lstatSync(current), true);
  }
}

function readJson(file) {
  if (!file.startsWith('/') || file !== posix.normalize(file) || file.endsWith('/')) throw profileFailure('unit_authority');
  trustedDirectories(posix.dirname(file));
  const expected = trusted(lstatSync(file), false);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = trusted(fstatSync(fd), false);
    if (actual.dev !== expected.dev || actual.ino !== expected.ino || actual.size > MAX_BYTES) throw profileFailure('unit_authority');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

export function loadJson(descriptorFile, hostFile) {
  const descriptor = validateDeploymentDescriptor(readJson(descriptorFile));
  checkedDescriptor(descriptor);
  return { descriptor, host: validateHost(readJson(hostFile)) };
}

// The provisioner holds a host-wide lock from this check through publication.
// Keep the role order in the binding so exchanging ctl and rt is a collision.
export function installationBinding(d, token) {
  const { control, runtime } = d.principals;
  const binding = {
    installation_id: d.installation_id,
    users: [control, runtime].map(({ user, uid }) => [user, uid]),
    groups: [control, runtime].map(({ group, gid }) => [group, gid]),
  };
  let entries;
  try {
    trustedDirectories(IDENTITIES);
    entries = readdirSync(IDENTITIES);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { binding, alreadyBound: false };
  }
  let alreadyBound = false;
  const collision = () => { throw profileFailure('installation_collision'); };
  for (const entry of entries) {
    // A root-only staged write may remain after an interrupted provision.
    if (/^[a-z0-9]+\.json\.new$/.test(entry)) continue;
    const registered = /^([a-z0-9]+)\.json$/.exec(entry)?.[1];
    if (!registered) collision();
    const existing = readJson(posix.join(IDENTITIES, entry));
    if (registered === token) {
      if (JSON.stringify(existing) !== JSON.stringify(binding)) collision();
      alreadyBound = true;
    } else if (existing.installation_id === binding.installation_id ||
      ['users', 'groups'].some(key => existing[key].some(([name, id]) =>
        binding[key].some(([candidate, number]) => candidate === name || number === id)))) {
      collision();
    }
  }
  return { binding, alreadyBound };
}
