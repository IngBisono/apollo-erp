import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = fileURLToPath(new URL('../apps/backoffice/', import.meta.url));
const mode = process.argv[2];
assert.ok(['quality', 'browser', 'legal'].includes(mode), 'Use verify-design-catalog.mjs quality|browser|legal');
const node = (file, args = [], cwd = root) => execFileSync(process.execPath, [file, ...args], {
  cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 4 * 1024 * 1024,
});
const npm = (args, cwd = app) => execFileSync(process.platform === 'win32' ? 'cmd.exe' : 'npm',
  process.platform === 'win32' ? ['/d', '/s', '/c', 'npm', ...args] : args,
  { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 4 * 1024 * 1024 });
if (mode === 'quality') {
  npm(['run', 'check'], fileURLToPath(new URL('../tools/api-contracts/', import.meta.url)));
  npm(['run', 'verify']);
  node('scripts/storybook.mjs', ['build']);
} else if (mode === 'browser') {
  node('node_modules/@playwright/test/cli.js', ['test', '--config', '.storybook/playwright.config.ts'], app);
  npm(['run', 'test:e2e']);
} else {
  node('scripts/legal-inventory.mjs', ['--check']);
  node('scripts/frontend-sbom.mjs', ['--check']);
  node('--test', ['tests/legal/*.test.mjs']);
  npm(['audit']);
}
console.log(`Apollo design catalog ${mode} verified`);
