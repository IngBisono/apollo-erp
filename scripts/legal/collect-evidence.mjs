import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, basename } from 'node:path';
import { components, json } from './graphs.mjs';
import { archive, archiveFiles, archiveText, archiveTreeHash, sha256 } from './archives.mjs';
import { core, root } from '../core/runtime.mjs';
import { sourceTreeHash } from './evidence.mjs';
import { reusedFragments } from './fragments.mjs';
import { embeddedComponents } from './embedded.mjs';

const pins = json(resolve(root, 'config/legal-source-pins.json'));
const items = components();
const texts = resolve(root, 'docs/licensing/texts');
mkdirSync(texts, { recursive: true });
const legalName = name => /^(?:(?:MIT|BSD|APACHE|ROME)-)?(?:licen[cs]e|copying|notice|copyright)([._-].*)?$/i.test(name);

function retain(path, text) {
  if (text.trim().length < 40) throw new Error(`Empty/short notice: ${path}`);
  const bytes = Buffer.from(text);
  const hash = sha256(bytes);
  const file = `docs/licensing/texts/${hash}.txt`;
  writeFileSync(resolve(root, file), bytes);
  return { origin: path, file, sha256: hash };
}

function localNotices(directory, inherited) {
  const folder = inherited ? core : directory;
  return readdirSync(folder, { withFileTypes: true })
    .filter(item => item.isFile() && legalName(item.name))
    .map(item => {
      const path = resolve(folder, item.name);
      return retain(relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8'));
    });
}

async function collect(component) {
  let notices;
  let packageLicense;
  let distributionTreeSha256;
  if (component.id.startsWith('npm:')) {
    const path = await archive(component.distribution, component.integrity);
    const members = archiveFiles(path);
    const manifestPath = members.find(member => member.replace(/^\.\//, '').split('/').length === 2 && basename(member) === 'package.json');
    if (!manifestPath) throw new Error(`Package manifest absent: ${component.id}`);
    const manifest = JSON.parse(archiveText(path, manifestPath));
    if (manifest.name !== component.name || manifest.version !== component.version) throw new Error('Archive identity mismatch');
    packageLicense = manifest.license;
    const packageRoot = manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1);
    if (/MPL/.test(component.declaredLicense ?? packageLicense ?? '')) distributionTreeSha256 = archiveTreeHash(path, packageRoot);
    notices = members.filter(member => member.startsWith(packageRoot) && legalName(basename(member)))
      .map(member => retain(`${component.distribution}#${member}`, archiveText(path, member)));
    // Some platform packages contain only a binary. Preserve the canonical
    // notice from the same release of their publisher's parent package.
    let parent;
    if (component.name.startsWith('@esbuild/')) parent = 'esbuild';
    if (component.name.startsWith('@rolldown/binding-')) parent = 'rolldown';
    if (component.name.startsWith('@rollup/rollup-')) parent = 'rollup';
    if (component.name.startsWith('@biomejs/cli-')) parent = '@biomejs/biome';
    if (component.name.startsWith('@oxc-parser/binding-')) parent = 'oxc-parser';
    if (component.name.startsWith('@oxc-resolver/binding-')) parent = 'oxc-resolver';
    if (component.name.startsWith('@storybook/')) parent = 'storybook';
    let canonical;
    if (!notices.length && parent) {
      canonical = items.find(item => item.name === parent && item.version === component.version);
      if (!canonical?.integrity) throw new Error(`Canonical release not locked: ${component.id}`);
      const url = canonical.distribution;
      const archivePath = await archive(url, canonical.integrity);
      const manifest = JSON.parse(archiveText(archivePath, 'package/package.json'));
      if (manifest.name !== parent || manifest.version !== component.version) throw new Error('Canonical release identity mismatch');
      notices = archiveFiles(archivePath).filter(member => legalName(basename(member)))
        .map(member => retain(`${url}#${member}`, archiveText(archivePath, member)));
    }
    const noticePin = pins.noticeSources?.[component.id] ?? pins.noticeSources?.[canonical?.id];
    if (!notices.length && noticePin) {
      const pin = noticePin;
      const url = `https://codeload.github.com/${pin.repository}/tar.gz/${pin.commit}`;
      const path = await archive(url);
      notices = archiveFiles(path).filter(member => member.split('/').length === 2 && legalName(basename(member)))
        .map(member => retain(`${url}#${member}`, archiveText(path, member)));
    }
  } else {
    notices = localNotices(component.directory, component.licenseOrigin === 'apps/core/LICENSE');
    if (!notices.length && component.name.startsWith('filament/') && component.version === pins.filamentNotice.version) {
      const url = `https://codeload.github.com/${pins.filamentNotice.repository}/tar.gz/${pins.filamentNotice.commit}`;
      const path = await archive(url);
      const members = archiveFiles(path).filter(member => member.split('/').length === 2 && legalName(basename(member)));
      notices = members.map(member => retain(`${url}#${member}`, archiveText(path, member)));
    }
    if (component.name === 'dompdf/dompdf') {
      const file = resolve(component.directory, 'lib/res/sRGB2014.icc.LICENSE');
      notices.push(retain('apps/core/vendor/dompdf/dompdf/lib/res/sRGB2014.icc.LICENSE', readFileSync(file, 'utf8')));
    }
  }
  // Preserve an incomplete finding rather than inventing a notice or silently
  // removing the component. The policy verifier must reject this record.
  if (!notices.length) console.warn(`BLOCKED: No notice text for ${component.id}`);
  const source = { id: component.id, distribution: component.distribution, integrity: component.integrity,
    declaredLicense: component.declaredLicense, packageLicense, distributionTreeSha256, notices };
  const license = component.declaredLicense ?? packageLicense;
  if (/LGPL|MPL/.test(license ?? '')) {
    if (component.id.startsWith('composer:')) source.installedTreeSha256 = sourceTreeHash(component.directory);
    let sourcePin = pins[component.id];
    if (!sourcePin && component.name.startsWith('lightningcss-')) sourcePin = pins[`npm:lightningcss@${component.version}`];
    if (!sourcePin && component.id.startsWith('composer:')) {
      const match = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(component.sourceUrl ?? '');
      if (match) sourcePin = { repository: match[1], commit: component.sourceReference };
    }
    if (!sourcePin?.commit?.match(/^[a-f0-9]{40}$/)) throw new Error(`Missing source pin: ${component.id}`);
    source.sourceUrl = `https://codeload.github.com/${sourcePin.repository}/tar.gz/${sourcePin.commit}`;
    const sourceArchive = await archive(source.sourceUrl);
    source.sourceSha256 = sha256(readFileSync(sourceArchive));
    const members = archiveFiles(sourceArchive);
    if (!members.some(member => /\.(php|rs|ts|js)$/.test(member)) || !members.some(member => legalName(basename(member)))) {
      throw new Error(`Source/notice absent from source archive: ${component.id}`);
    }
    source.sourceNotices = members.filter(member => member.split('/').length === 2 && legalName(basename(member)))
      .map(member => retain(`${source.sourceUrl}#${member}`, archiveText(sourceArchive, member)));
  }
  console.log(`Collected ${component.id}`);
  return source;
}

const records = [];
// Four downloads at a time; generated record order remains deterministic.
for (let i = 0; i < items.length; i += 4) records.push(...await Promise.all(items.slice(i, i + 4).map(collect)));
for (const { component, noticeFile, sourceFiles } of reusedFragments) {
  records.push({ id: component.id, declaredLicense: component.declaredLicense, distribution: component.distribution,
    notices: [retain(noticeFile, readFileSync(resolve(root, noticeFile), 'utf8'))],
    ...(sourceFiles ? { sourceFiles } : {}),
    modifiedFiles: component.locations.map(path => ({ path, sha256: sha256(readFileSync(resolve(root, path))) })) });
}
records.push(...embeddedComponents.map(({ evidence }) => evidence));
writeFileSync(resolve(root, 'docs/licensing/notice-evidence.json'), JSON.stringify({ schemaVersion: 1, records }, null, 2) + '\n');
console.log(`Notice evidence collected for ${records.length} components; this does not approve licenses.`);
