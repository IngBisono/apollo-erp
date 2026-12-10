import { isProfileError } from '../systemd-profile.mjs';
import { adoptInstallation } from './adopt.mjs';

const SAFE_ERROR_NAMES = new Set([
  'DeploymentDescriptorError',
  'DeploymentLifecycleError',
  'DeploymentRuntimeError',
  'OperatorBackupError',
  'SystemdProfileError',
]);
const SAFE_PRINCIPAL_CODES = /^principal_[a-z_]+$/;

export function safeAdoptionErrorCode(error) {
  if (isProfileError(error) || SAFE_ERROR_NAMES.has(error?.name) || SAFE_PRINCIPAL_CODES.test(error?.code ?? '')) {
    return error.code;
  }
  return 'adoption_unavailable';
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 7 || process.argv[2] !== 'adopt') {
      console.error('unit_invalid');
      process.exitCode = 1;
    } else {
      const [, , , descriptorFile, controlFile, operationId, legacyRoot] = process.argv;
      const receipt = await adoptInstallation({ descriptorFile, controlFile, operationId, legacyRoot });
      console.log(JSON.stringify(receipt));
      process.exitCode = 0;
    }
  } catch (error) {
    console.error(safeAdoptionErrorCode(error));
    process.exitCode = 1;
  }
}
