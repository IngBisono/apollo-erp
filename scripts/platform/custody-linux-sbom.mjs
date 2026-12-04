import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [binary, revision, glibcMinimum] = process.argv.slice(2);
if (!/^[a-f0-9]{40}$/.test(revision) || !/^\d+(\.\d+)+$/.test(glibcMinimum)) throw new Error('Invalid build identity');

const hostRequirement = (name, version, url, license) => ({
  type: name === 'glibc' ? 'library' : 'application',
  'bom-ref': name,
  name,
  version,
  scope: 'required',
  ...(license ? { licenses: [{ license: { id: license } }] } : {}),
  properties: [{ name: 'apollo:version-constraint', value: 'minimum' }, { name: 'apollo:distribution', value: 'host' }],
  externalReferences: [{ type: 'website', url }],
});
const component = {
  type: 'application',
  'bom-ref': 'apollo-custody-linux',
  name: 'apollo-custody-linux',
  version: revision,
  hashes: [{ alg: 'SHA-256', content: createHash('sha256').update(readFileSync(binary)).digest('hex') }],
};
const components = [
  hostRequirement('glibc', glibcMinimum, 'https://www.gnu.org/software/libc/', 'LGPL-2.1-or-later'),
  hostRequirement('systemd', '255', 'https://systemd.io/'),
  hostRequirement('sudo', '1.9.15p5', 'https://www.sudo.ws/'),
];
console.log(JSON.stringify({
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  version: 1,
  metadata: { component },
  components,
  dependencies: [{ ref: component['bom-ref'], dependsOn: components.map(item => item['bom-ref']) }],
}, null, 2));
