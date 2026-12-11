import { isDeepStrictEqual } from 'node:util';
import { loadAdoptionDescriptor, loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { backupFailure } from './files.mjs';

// Pin the descriptor values, not its serialization. Re-read through the existing
// physical-path/size/schema checks; a cached layout is not current authority.
export function assertBackupContext(layout, { allowMissingStorage = false } = {}) {
  try {
    const load = allowMissingStorage ? loadAdoptionDescriptor : loadDeploymentDescriptor;
    const current = load(layout.descriptorFile);
    if (!isDeepStrictEqual(current.descriptor, layout.descriptor)) backupFailure();
  } catch { backupFailure(); }
}
