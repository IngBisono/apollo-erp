import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertCheckout, assertCoreComposition, composer, core, patch, php, pin, root, run, upstream } from './core/runtime.mjs';

// Never reset an existing checkout: uncommitted upstream work belongs to its author.
if (!existsSync(core)) {
  mkdirSync(dirname(core), { recursive: true });
  run('git', ['clone', '--no-checkout', upstream, core], { cwd: root, stdio: 'inherit' });
  run('git', ['config', 'core.longpaths', 'true']);
  run('git', ['checkout', '--detach', pin], { stdio: 'inherit' });
}
assertCheckout();
const changes = run('git', ['diff', '--name-only', 'HEAD']);
if (!changes) {
  run('git', ['apply', '--check', patch]);
  run('git', ['apply', patch]);
} else {
  run('git', ['apply', '--reverse', '--check', patch]);
}
assertCoreComposition();
// Scripts are deliberately explicit; never execute install/update lifecycle hooks blindly.
composer(['install', '--no-scripts', '--no-interaction', '--prefer-dist'], { stdio: 'inherit' });
// These generated caches may still reference providers removed by the approved composition.
for (const cache of ['packages.php', 'services.php']) {
  rmSync(resolve(core, 'bootstrap/cache', cache), { force: true });
}
run(php, ['artisan', 'package:discover', '--quiet'], { stdio: 'inherit' });
console.log('Apollo core setup complete');
