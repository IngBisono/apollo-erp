import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { core, pin, root } from '../core/runtime.mjs';

export const json = path => JSON.parse(readFileSync(path, 'utf8'));
const npmDirectories = ['apps/core', 'apps/backoffice', 'tools/api-contracts'];
export const lockPaths = ['apps/core/composer.lock', ...npmDirectories.map(directory => `${directory}/package-lock.json`)];

// Inventories the locked graph, including optional platform variants and dormant
// Aureus build tools. It does not confuse package-declared licenses with approval.
export function components() {
  const result = new Map();
  function add(item) {
    const existing = result.get(item.id);
    if (existing) {
      if (existing.declaredLicense !== item.declaredLicense || existing.distribution !== item.distribution ||
          existing.integrity !== item.integrity) throw new Error(`Conflicting lock records: ${item.id}`);
      existing.locations.push(...item.locations);
      existing.direct ||= item.direct;
      if (item.scope === 'runtime') existing.scope = 'runtime';
    } else result.set(item.id, item);
  }
  const manifest = json(resolve(core, 'composer.json'));
  const direct = new Set([...Object.keys(manifest.require), ...Object.keys(manifest['require-dev'])]);
  const modules = [];
  for (const directory of readdirSync(resolve(core, 'plugins/webkul')).sort()) {
    const path = `apps/core/plugins/webkul/${directory}/composer.json`;
    const plugin = json(resolve(root, path));
    for (const name of Object.keys(plugin.require ?? {})) direct.add(name);
    // The files are within the immutable MIT repository; absence of a plugin
    // license field is recorded as inherited root license, not invented metadata.
    modules.push({ id: `aureus:${plugin.name}@${pin}`, name: plugin.name, version: pin,
      declaredLicense: plugin.license ?? 'MIT', licenseOrigin: plugin.license ? path : 'apps/core/LICENSE',
      scope: 'runtime', direct: true, locations: [path], sourceReference: pin,
      sourceUrl: 'https://github.com/aureuserp/aureuserp', directory: resolve(root, path, '..'),
      distribution: `https://codeload.github.com/aureuserp/aureuserp/tar.gz/${pin}` });
  }
  const lock = json(resolve(core, 'composer.lock'));
  for (const [group, scope] of [['packages', 'runtime'], ['packages-dev', 'tooling']]) {
    for (const packageInfo of lock[group]) {
      const license = packageInfo.license;
      add({ id: `composer:${packageInfo.name}@${packageInfo.version}`, name: packageInfo.name,
        version: packageInfo.version, declaredLicense: Array.isArray(license) ? license.map(l => `(${l})`).join(' OR ') : license,
        scope, direct: direct.has(packageInfo.name), locations: [`apps/core/composer.lock#${group}/${packageInfo.name}`],
        sourceUrl: packageInfo.source?.url, sourceReference: packageInfo.source?.reference,
        distribution: packageInfo.dist?.url, directory: resolve(core, 'vendor', packageInfo.name) });
    }
  }
  for (const directory of npmDirectories) {
    const npmLock = json(resolve(root, directory, 'package-lock.json'));
    const own = json(resolve(root, directory, 'package.json'));
    const top = new Set([...Object.keys(own.dependencies ?? {}), ...Object.keys(own.devDependencies ?? {})]);
    for (const [path, packageInfo] of Object.entries(npmLock.packages)) {
      if (!path) continue;
      const name = packageInfo.name ?? path.split('node_modules/').at(-1);
      add({ id: `npm:${name}@${packageInfo.version}`, name, version: packageInfo.version,
        declaredLicense: packageInfo.license, scope: packageInfo.dev ? 'tooling' : 'runtime',
        direct: path === `node_modules/${name}` && top.has(name),
        locations: [`${directory}/package-lock.json#${path}`], directory: resolve(root, directory, path),
        distribution: packageInfo.resolved, integrity: packageInfo.integrity,
        dormant: directory === 'apps/core' });
    }
  }
  const rootComponent = { id: `aureus:aureuserp/aureuserp@${pin}`, name: manifest.name, version: pin,
    declaredLicense: manifest.license, scope: 'runtime', direct: true, locations: ['apps/core/composer.json'],
    sourceUrl: 'https://github.com/aureuserp/aureuserp', sourceReference: pin, directory: core,
    distribution: `https://codeload.github.com/aureuserp/aureuserp/tar.gz/${pin}` };
  for (const item of [rootComponent, ...modules]) add(item);
  return [...result.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}
