import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Only synthetic test processes. They self-retire even if the tested supervisor
// is broken; tests never kill a process identified only by a recorded PID.
const [mode, directory] = process.argv.slice(2);
const watchdog = setTimeout(() => process.exit(93), 15000);
if (mode === 'descendant') {
  writeFileSync(join(directory, 'descendant-ready'), String(process.pid), { flag: 'wx' });
} else if (mode === 'tree') {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'descendant', directory], {
    stdio: 'ignore', windowsHide: true, detached: process.platform === 'win32',
  });
  child.on('error', () => process.exit(94));
  const interval = setInterval(() => {
    if (existsSync(join(directory, 'descendant-ready')) && !existsSync(join(directory, 'tree-ready'))) {
      writeFileSync(join(directory, 'tree-ready'), JSON.stringify([process.pid, child.pid]), { flag: 'wx' });
    }
    if (existsSync(join(directory, 'release'))) { clearInterval(interval); process.exit(0); }
  }, 20);
} else if (mode === 'blocked') {
  // Deliberately never read the pipe, including a full 16 KiB request.
} else { clearTimeout(watchdog); process.exit(95); }
