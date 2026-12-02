import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
if (!['build', 'dev'].includes(mode) || process.argv.length !== 3) throw new Error('Use storybook.mjs build|dev');
const cwd = fileURLToPath(new URL('../apps/backoffice/', import.meta.url));
const cli = fileURLToPath(new URL('../apps/backoffice/node_modules/storybook/dist/bin/dispatcher.js', import.meta.url));
// Config alone does not disable Storybook's early boot telemetry event.
const environment = { ...process.env, STORYBOOK_DISABLE_TELEMETRY: '1' };
delete environment.STORYBOOK_ENABLE_CRASH_REPORTS;
const child = spawn(process.execPath, [cli, mode, '--disable-telemetry',
  ...(mode === 'build' ? ['--output-dir', '.storybook-static'] : ['--host', '127.0.0.1', '--port', '6006', '--ci', '--no-open'])], {
  cwd, windowsHide: true, stdio: 'inherit',
  env: environment,
});
child.once('error', () => { console.error('Storybook could not start.'); process.exitCode = 1; });
child.once('exit', (code, signal) => { process.exitCode = signal ? 1 : (code ?? 1); });
