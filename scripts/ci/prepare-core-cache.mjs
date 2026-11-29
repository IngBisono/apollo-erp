import { mkdirSync } from 'node:fs';
import { prepareCoreComposition } from '../setup-core.mjs';
import { core, pin, root, run, upstream } from '../core/runtime.mjs';

// Materialize the exact lock before Actions computes the cache key. Setup
// checks the same composition and installs from that lock after cache restore.
mkdirSync(core);
run('git', ['init', core], { cwd: root });
run('git', ['fetch', '--depth=1', upstream, pin]);
run('git', ['checkout', '--detach', pin]);
prepareCoreComposition();
