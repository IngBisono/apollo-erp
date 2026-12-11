import { isProfileError } from '../systemd-profile.mjs';
import { adoptInstallation } from './adopt.mjs';
import { rollbackAdoption } from './rollback.mjs';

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

export function parseAdoptionCliArgs(argv) {
  if (argv.length < 7) return null;
  const [, , command, descriptorFile, controlFile, operationId, target, ...rest] = argv;
  if (command !== 'adopt' && command !== 'rollback') return null;
  if (target === '--new-tree') {
    if (rest.length !== 1 || !rest[0]) return null;
    return { command, descriptorFile, controlFile, operationId, mode: 'new-tree', legacyRoot: rest[0] };
  }
  if (target === '--in-place') {
    if (rest.length !== 2 || !rest[0] || !rest[1]) return null;
    return {
      command,
      descriptorFile,
      controlFile,
      operationId,
      mode: 'in-place',
      quarantine: rest[0],
      backupRoot: rest[1],
    };
  }
  if (!target || target.startsWith('--') || rest.length !== 0) return null;
  return { command, descriptorFile, controlFile, operationId, mode: 'new-tree', legacyRoot: target };
}

if (import.meta.main) {
  try {
    const parsed = parseAdoptionCliArgs(process.argv);
    if (!parsed) {
      console.error('unit_invalid');
      process.exitCode = 1;
    } else {
      const { command, ...options } = parsed;
      const receipt = await (command === 'adopt' ? adoptInstallation : rollbackAdoption)(options);
      console.log(JSON.stringify(receipt));
      process.exitCode = 0;
    }
  } catch (error) {
    console.error(safeAdoptionErrorCode(error));
    process.exitCode = 1;
  }
}
