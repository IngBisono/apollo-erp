import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  assertApprovedComposition, assertCheckout, composer, compositionGit,
  core, php, pin, readCoreComposition, root, run, upstream,
} from './core/runtime.mjs';

// Exact Git trees of the AureusERP pin with earlier approved Apollo compositions.
const previousCompositions = new Map([
  ['f80f0fc8bc845e45d545bd945f3a70b154e8db3b', '2fcef9a'],
  ['759de7c8b449e37a0941745a7c011e8bbdfc3724', 'f084ad7'],
  ['da53720587a0d97d44bbdd4e65b67fdc236d3496', '5f4eece'],
  ['b80d3e43e896dfa2c906fb0c6b5c45693beb7aac', 'c30250f'],
  ['140b6907c5ff88cd5f4fe20f2c7361b8a54f104d', '6ac9ee3'],
  ['3f5f85422a8f0778f70b19608226834234ed9bf3', '4c1b526'],
  ['1002257d94099608f55a7b58c1f78c1ade949788', 'd39a61e'],
  ['7a568c913743b4bc2693e3ac2942d2ebc3c796cc', '904b3a4'],
  ['86e7178c9e144f6ad843cf67025afc26f89cd1ae', '7f45b2c'],
  ['15dd346d0c48625876d27b39d0f2a0a317c1e5e7', 'a9983e2'],
  ['606fc5b0515cd8194750d1232e08eab9d7fb3bcb', 'bafaf44'],
  ['4589a1c4b01ea34300673c41f0c03d8168c22034', '1c2b9fa'],
  ['c0356eb1498ff8eee22db6a56edb85ce13b03c0e', '3687873'],
  ['2e9378fcebda6b2a6a53ccfad0347b0886f2490d', 'e17114d'],
  ['62862108fc2203ad642c16bbcfe67489044486ec', '6002cc3'],
]);

export function prepareCoreComposition(directory = core) {
  assertCheckout(directory);
  const git = compositionGit(directory);
  if (git(['diff', '--cached', '--name-only', '--no-relative', '-O/dev/null', 'HEAD'])) {
    throw new Error('Upstream core contains staged changes');
  }
  const apply = (args, input) => git(['apply', '--whitespace=nowarn', ...args, '-'], { input, rejectStderr: true });
  const { clean, actual, approved, transition, fullPatch } = readCoreComposition(git, previousCompositions);
  const previousRevision = previousCompositions.get(actual);
  if (actual === approved) {
    apply(['--reverse', '--check'], fullPatch);
    return;
  }
  if (actual === clean) {
    apply(['--check'], fullPatch);
    apply([], fullPatch);
  } else if (previousRevision) {
    // Apply the transition in one operation so a failed application leaves the old patch in place.
    apply(['--check'], transition);
    apply([], transition);
  } else {
    assertApprovedComposition(actual, approved);
  }
  assertApprovedComposition(readCoreComposition(git).actual, approved);
  if (previousRevision) console.log(`Upgraded approved Apollo core composition from ${previousRevision}`);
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
