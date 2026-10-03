import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} falló\n${result.stdout || ''}${result.stderr || ''}`,
    );
  }
}

run('git', ['diff', '--check']);
for (const script of [
  'scripts/verify-planning-baseline.mjs',
  'scripts/verify-documentation-coherence.mjs',
  'scripts/test-github-tracker-remote.mjs',
]) {
  run(process.execPath, [script]);
}
run(process.execPath, ['scripts/verify-github-tracker.mjs', '--require-published']);

const workflow = await readFile(resolve(repositoryRoot, '.github/workflows/baseline.yml'), 'utf8');
for (const requiredText of [
  'issues: read',
  'node scripts/test-github-tracker-remote.mjs',
  'node scripts/verify-github-tracker.mjs --verify-remote',
  'GITHUB_TOKEN: ${{ github.token }}',
  'GITHUB_API_URL: ${{ github.api_url }}',
]) {
  if (!workflow.includes(requiredText)) {
    throw new Error(`baseline.yml no contiene el control requerido: ${requiredText}`);
  }
}

console.log('Apollo PR 65 blocker resolution verified');
