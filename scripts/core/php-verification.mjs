import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { php, run } from './runtime.mjs';

export function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

export function phpQuality(paths, moduleRoot, bootstrap, extra = []) {
  for (const file of [...paths.flatMap(files), ...extra].filter(path => path.endsWith('.php'))) {
    run(php, ['-l', file]);
  }
  console.log(run(php, ['vendor/bin/pint', '--test', ...paths, ...extra]));
  console.log(run(php, ['vendor/bin/phpstan', 'analyse', resolve(moduleRoot, 'src'),
    '--autoload-file=' + bootstrap, '--level=5', '--no-progress', '--memory-limit=512M']));
}
