import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertCheckout, assertSecurityPatch, composer, core, patch, php, pin, root, run, upstream } from './core/runtime.mjs';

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
assertSecurityPatch();
// Scripts are deliberately explicit; never execute install/update lifecycle hooks blindly.
composer(['install', '--no-scripts', '--no-interaction', '--prefer-dist'], { stdio: 'inherit' });
run(php, ['artisan', 'package:discover', '--quiet'], { stdio: 'inherit' });
console.log('Apollo core setup complete');
