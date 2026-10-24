import { fileURLToPath } from 'node:url';
import { supervise } from '../../scripts/platform/owner-supervision.mjs';
import { windowsOwnerEnvironment } from './owner-policy-windows-fixture.mjs';

// The test owns the ChildProcess handle for this caller and terminates it only
// after a separate observer holds both synthetic descendant process handles.
await supervise(process.execPath, [fileURLToPath(new URL('./owner-recovery-supervision-child.mjs', import.meta.url)),
  'tree', process.argv[2]], '', windowsOwnerEnvironment(), 12000).catch(() => {});
