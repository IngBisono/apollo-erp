import { createBackupControl } from './control.mjs';
import { activateRestoredOperator } from './operator.mjs';

if (import.meta.main) {
  try {
    const [descriptorFile, controlFile, restoreId] = process.argv.slice(2);
    if (process.argv.length !== 5) throw new Error();
    const control = createBackupControl({ descriptorFile, controlFile });
    console.log(JSON.stringify(await activateRestoredOperator({ control, restoreId })));
  } catch (error) {
    console.error(error?.name === 'OperatorBackupError' && error.code === 'backup_recovery_uncertain'
      ? 'backup_recovery_uncertain' : 'backup_unavailable');
    process.exitCode = 1;
  }
}
