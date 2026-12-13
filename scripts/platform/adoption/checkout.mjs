import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertCheckout, assertCoreComposition, root as checkoutRoot } from '../../core/runtime.mjs';
import { assertPhysicalPath } from '../deployment-descriptor.mjs';
import { auditPaths } from '../installation-principals.mjs';
import { verifyRelease } from '../lifecycle/release.mjs';
import { ADMISSION_PARENT, isProfileError, profileFailure } from '../systemd-profile.mjs';

export function verifyLiveRelease(d, errorCode = 'adoption_cache_uncertain') {
  let release;
  try {
    release = verifyRelease(d.release_sha);
    assertCheckout();
    assertCoreComposition();
  } catch (error) {
    if (isProfileError(error)) throw error;
    throw profileFailure(errorCode);
  }
  return release.fingerprint;
}

function assertAncestorsTraversableByRuntime(targetPath, { runtime }) {
  for (let parent = dirname(targetPath); ; parent = dirname(parent)) {
    const info = lstatSync(parent);
    const traversable = (info.mode & 0o001) !== 0 ||
      (info.gid === runtime.gid && (info.mode & 0o010) !== 0) ||
      (info.uid === runtime.uid && (info.mode & 0o100) !== 0);
    if (!traversable) {
      const error = new Error('Installation principal policy rejected the layout.');
      error.code = 'principal_ancestor';
      throw error;
    }
    if (parent === dirname(parent)) break;
  }
}

export function verifyCheckoutAndAdmission(descriptor) {
  const { control, runtime } = descriptor.principals;
  const { ancestors, metadata, tree, verifyAcls } = auditPaths(control);
  const admission = join(ADMISSION_PARENT, descriptor.units.slice.slice('apollo-'.length, -'.slice'.length));
  for (const path of [descriptor.runtime_root, checkoutRoot, admission]) {
    assertPhysicalPath(path, 'directory');
    ancestors(path);
  }
  assertAncestorsTraversableByRuntime(descriptor.runtime_root, { runtime });
  assertAncestorsTraversableByRuntime(checkoutRoot, { runtime });
  metadata(ADMISSION_PARENT, { users: [0], group: 0, directory: 0o755 }, 'directory');
  metadata(admission, { users: [control.uid], group: control.gid, directory: 0o750 }, 'directory');
  const checkoutPolicy = { users: [control.uid], group: control.gid, directory: 0o755, file: 0o644, executable: 0o755 };
  const gitPolicy = { ...checkoutPolicy, readOnlyFile: 0o444 };
  tree(checkoutRoot, checkoutPolicy, new Map([
    [join(checkoutRoot, '.git'), gitPolicy],
    [join(checkoutRoot, 'apps/core/.git'), gitPolicy],
  ]));
  verifyAcls();
}
