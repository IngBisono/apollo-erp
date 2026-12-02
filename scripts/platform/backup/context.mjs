import { loadDeploymentDescriptor } from '../deployment-descriptor.mjs';
import { backupFailure } from './files.mjs';

// Pin the descriptor values, not its serialization. Re-read through the existing
// physical-path/size/schema checks; a cached layout is not current authority.
export function assertBackupContext(layout) {
  try {
    const current = loadDeploymentDescriptor(layout.descriptorFile);
    if (Object.keys(layout.descriptor).some(key => current.descriptor[key] !== layout.descriptor[key])) backupFailure();
  } catch { backupFailure(); }
}
