import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertApprovedDiff, assertCheckout, composer, core, patch, php, pin, root, run, upstream } from './core/runtime.mjs';

// SHA-256 of the 2fcef9a composition diff after removing Git's index lines
// and normalizing line endings, as in assertApprovedDiff.
const previousComposition = 'fb1eb18f80a3bea9b4425abf055f1e894bce431bec1dff6a9d266236434afb25';

export function prepareCoreComposition(directory = core) {
  assertCheckout(directory);
  const git = (args, options) => run('git', args, { cwd: directory, ...options });
  if (git(['diff', '--cached', '--name-only', 'HEAD'])) {
    throw new Error('Upstream core contains staged changes');
  }
  if (/(^|\0)[a-zS] /.test(git(['ls-files', '-v', '-z']))) {
    throw new Error('Upstream core contains files hidden from Git change detection');
  }

  const readDiff = () => git(['diff', '--no-ext-diff', '--no-textconv', 'HEAD']);
  const apply = (args, options) => git(['apply', '--whitespace=nowarn', ...args], options);
  const expected = readFileSync(patch, 'utf8');
  const changes = readDiff();
  const normalized = changes.replace(/\r\n/g, '\n').replace(/^index [^\n]+\n/gm, '').trim();
  if (!changes) {
    apply(['--check', patch]);
    apply([patch]);
  } else if (createHash('sha256').update(normalized).digest('hex') === previousComposition) {
    const previous = { input: `${changes}\n` };
    apply(['--reverse', '--check', '-'], previous);
    apply(['--reverse', '-'], previous);
    try {
      apply([patch]);
    } catch (error) {
      apply(['-'], previous);
      throw error;
    }
    console.log('Upgraded approved Apollo core composition from 2fcef9a');
  } else {
    assertApprovedDiff(changes, expected);
    apply(['--reverse', '--check', patch]);
    return;
  }
  assertApprovedDiff(readDiff(), expected);
}

if (import.meta.main) {
  // Never reset an existing checkout: uncommitted upstream work belongs to its author.
  if (!existsSync(core)) {
    mkdirSync(dirname(core), { recursive: true });
    run('git', ['clone', '--no-checkout', upstream, core], { cwd: root, stdio: 'inherit' });
    run('git', ['config', 'core.longpaths', 'true']);
    run('git', ['checkout', '--detach', pin], { stdio: 'inherit' });
  }
  prepareCoreComposition();
  // Scripts are deliberately explicit; never execute install/update lifecycle hooks blindly.
  composer(['install', '--no-scripts', '--no-interaction', '--prefer-dist'], { stdio: 'inherit' });
  // These generated caches may still reference providers removed by the approved composition.
  for (const cache of ['packages.php', 'services.php']) {
    rmSync(resolve(core, 'bootstrap/cache', cache), { force: true });
  }
  run(php, ['artisan', 'package:discover', '--quiet'], { stdio: 'inherit' });
  console.log('Apollo core setup complete');
}
