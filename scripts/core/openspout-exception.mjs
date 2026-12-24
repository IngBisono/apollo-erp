// The only Composer advisory Apollo accepts (decided by the maintainer on 2026-12-23): it affects the
// OpenSpout readers and Apollo only uses the XLSX writer. Removal condition: docs/development/core-foundation.md.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const admitted = {
  package: 'openspout/openspout',
  version: '4.32.0',
  advisoryId: 'PKSA-fzw3-cjhk-3239',
  ghsa: 'GHSA-84qc-g7hh-cwgg',
};
const label = `${admitted.package} ${admitted.version} (${admitted.advisoryId}, ${admitted.ghsa})`;

export function assertOnlyAdmittedAdvisory({ status, stdout, lock }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error(`Composer audit exited with ${status} without a valid JSON report:\n${stdout}`);
  }
  const found = `Composer audit exited with ${status}:\n${stdout}`;

  // PHP encodes an empty map as [], which is how a report without advisories looks.
  assert.notDeepEqual(report?.advisories, [],
    `La excepción de ${label} está caducada: el aviso ya no aparece y debe retirarse.\n${found}`);
  // Any extra key means composer ignored an advisory or could not reach a repository.
  assert.deepEqual(Object.keys(report ?? {}).sort(), ['abandoned', 'advisories', 'filter'], found);
  assert.deepEqual(report.abandoned, [], found);
  assert.deepEqual(report.filter, [], found);
  assert.deepEqual(Object.keys(report.advisories), [admitted.package], found);

  const entries = Object.values(report.advisories[admitted.package]);
  assert.equal(entries.length, 1, found);
  const [entry] = entries;
  assert.equal(entry.packageName, admitted.package, found);
  assert.equal(entry.advisoryId, admitted.advisoryId, found);
  assert.ok(entry.sources?.some(source => source.remoteId === admitted.ghsa), found);
  // Composer exits with 1 when it has something to report.
  assert.equal(status, 1, found);

  const locked = [...lock.packages, ...lock['packages-dev']].find(item => item.name === admitted.package);
  assert.equal(locked?.version.replace(/^v/, ''), admitted.version,
    `The audit exception only covers ${label}; composer.lock has ${locked?.version ?? 'no such package'}`);

  return `Composer audit: applied the only accepted exception, ${label}`;
}

// PHP names are case-insensitive; also match escaped separators in strings and grouped imports.
const reader = /OpenSpout\\+(?:\{[^}]*?)?Reader\b/i;

export function assertNoOpenSpoutReader(directories) {
  const offenders = [];
  const scan = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'vendor' && entry.name !== 'node_modules') scan(path);
      } else if (/\.php$|^artisan$/i.test(entry.name) && reader.test(readFileSync(path, 'utf8'))) {
        offenders.push(path);
      }
    }
  };
  directories.forEach(scan);
  assert.deepEqual(offenders, [],
    `OpenSpout\\Reader makes ${admitted.ghsa} reachable; the audit exception for ${label} no longer holds`);
}
