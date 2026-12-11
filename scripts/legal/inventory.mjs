import { findReview, selectLicense } from './policy.mjs';
import { sourceTreeHash, verifyNotices, retainedFile } from './evidence.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sha256 } from './archives.mjs';
import { embeddedComponents } from './embedded.mjs';

const reviewedEmbedded = new Map(embeddedComponents.map(entry => [entry.component.id, entry]));

export function buildInventory(items, evidence, policy, root) {
  const records = new Map(evidence.records.map(record => [record.id, record]));
  if (records.size !== evidence.records.length) throw new Error('Duplicate notice record');
  const ids = new Set(items.map(item => item.id));
  if (ids.size !== items.length || [...records.keys()].some(id => !ids.has(id))) throw new Error('Evidence/component set mismatch');
  const findings = [];
  const components = items.map(item => {
    const record = records.get(item.id);
    let selectedLicenses = [];
    const errors = [];
    const declaredLicense = item.declaredLicense ?? record?.packageLicense;
    const resolutions = policy.metadataResolutions.filter(resolution => resolution.id === item.id &&
      typeof resolution.integrity === 'string' && resolution.integrity.trim() &&
      resolution.integrity === item.integrity && resolution.reason?.trim());
    if (resolutions.length > 1) throw new Error(`Duplicate license resolution: ${item.id}`);
    const effectiveLicense = resolutions[0]?.license ?? declaredLicense;
    const review = findReview(item.id, policy.reviews);
    try {
      if (item.embeddedIn || reviewedEmbedded.has(item.id)) {
        const provenanceError = validateEmbeddedProvenance(item, record, reviewedEmbedded.get(item.id));
        if (provenanceError) throw new Error(provenanceError);
      }
      if (item.embeddedIn) {
        const hostError = validateEmbeddedHost(item, root);
        if (hostError) throw new Error(hostError);
      }
      if (!record || record.distribution !== item.distribution || record.integrity !== item.integrity ||
          record.declaredLicense !== item.declaredLicense) throw new Error('Missing/stale artifact evidence');
      if (item.sourceFiles && JSON.stringify(record.sourceFiles) !== JSON.stringify(item.sourceFiles)) {
        throw new Error('Missing/stale reviewed fragment source');
      }
      if (item.id.startsWith('fragment:') && JSON.stringify(record.modifiedFiles?.map(file => file.path)) !== JSON.stringify(item.locations)) {
        throw new Error('Missing/stale adapted fragment locations');
      }
      if (!item.declaredLicense && !resolutions.some(resolution => resolution.license === declaredLicense)) {
        throw new Error('License metadata absent; artifact-based resolution requires review');
      }
      verifyNotices(root, record);
      selectedLicenses = selectLicense({ ...item, declaredLicense: effectiveLicense }, policy.reviews, policy.exceptions);
      if (selectedLicenses.some(license => /^(LGPL|MPL)/.test(license))) {
        if (record.sourceUrl !== review.sourceUrl || record.sourceSha256 !== review.sourceSha256 || !record.sourceNotices?.length) {
          throw new Error('Corresponding source/notice evidence missing or stale');
        }
        if (selectedLicenses.some(license => license.startsWith('LGPL-3.0'))) {
          const supplement = retainedFile(root, policy.gpl3Supplement).toString('utf8');
          if (!/GNU GENERAL PUBLIC LICENSE[\s\S]{0,120}Version 3/.test(supplement)) throw new Error('GPL-3.0 supplemental text absent');
        }
        if (review.modification === 'modified') {
          for (const file of review.modifiedSource) retainedFile(root, file);
        } else if (item.id.startsWith('composer:')) {
          if (!record.installedTreeSha256 || sourceTreeHash(item.directory) !== record.installedTreeSha256) {
            throw new Error('Unreviewed copyleft source modification');
          }
        } else if (item.id.startsWith('npm:')) {
          if (!record.distributionTreeSha256) throw new Error('Copyleft distribution fingerprint absent');
          for (const location of item.locations) {
            const [lock, folder] = location.split('#');
            const installed = resolve(root, lock, '..', folder);
            if (existsSync(installed) && sourceTreeHash(installed) !== record.distributionTreeSha256) {
              throw new Error('Unreviewed copyleft source modification');
            }
          }
        }
      }
      for (const modified of record.modifiedFiles ?? []) retainedFile(root, modified);
    } catch (error) { errors.push(error.message); }
    if (errors.length) findings.push({ id: item.id, errors });
    const { directory, ...publicItem } = item;
    return { ...publicItem, declaredLicense, ...(effectiveLicense !== declaredLicense ? { effectiveLicense } : {}), selectedLicenses, decision: errors.length ? 'blocked' : 'permitted-for-local-development',
      notices: item.embeddedIn ? validatedEmbeddedNotices(root, record?.notices) : record?.notices ?? [],
      sourceNotices: record?.sourceNotices ?? [],
      correspondingSource: record?.sourceUrl ? { url: record.sourceUrl, sha256: record.sourceSha256 } : undefined,
      modification: review?.modification ?? (item.id.startsWith('fragment:') ? 'modified' : 'unmodified'),
      modifiedFiles: record?.modifiedFiles ?? [], ...(record?.sourceFiles ? { sourceFiles: record.sourceFiles } : {}), obligations: obligations(selectedLicenses), errors };
  });
  return { schemaVersion: 1, scope: 'Initial locked inventory, not a commercial distribution certification', components, findings };
}

export function validateEmbeddedProvenance(item, record, reviewed) {
  const failure = 'Re-review embedded component: generated provenance is absent or differs from embedded.mjs';
  if (!reviewed) return failure;
  const { component, evidence } = reviewed;
  const sameNotices = (left, right) => Array.isArray(left) && Array.isArray(right) &&
    JSON.stringify(left.map(({ origin, file, sha256 }) => ({ origin, file, sha256 }))) ===
    JSON.stringify(right.map(({ origin, file, sha256 }) => ({ origin, file, sha256 })));
  const reviewedNoticeIsComplete = evidence?.notices?.length > 0 && evidence.notices.every(notice =>
    notice.origin?.trim() && notice.file?.trim() && /^[a-f0-9]{64}$/.test(notice.sha256 ?? ''));
  if (item.id !== component.id || item.name !== component.name || item.version !== component.version ||
      item.declaredLicense !== component.declaredLicense || item.embeddedIn !== component.embeddedIn ||
      !Array.isArray(item.locations) || JSON.stringify(item.locations) !== JSON.stringify(component.locations) ||
      !component.name?.trim() || !component.version?.trim() || !component.declaredLicense?.trim() ||
      !component.embeddedIn?.trim() || !component.locations?.length || !reviewedNoticeIsComplete ||
      !evidence.sourceUrl?.trim() || !/^[a-f0-9]{64}$/.test(evidence.sourceSha256 ?? '') ||
      !sameNotices(record?.notices, evidence.notices) || record?.sourceUrl !== evidence.sourceUrl ||
      record?.sourceSha256 !== evidence.sourceSha256) return failure;
  return null;
}

export function assertEmbeddedSourceEvidence(records) {
  for (const { component, evidence: reviewed } of embeddedComponents) {
    const generated = records.find(record => record.id === component.id);
    if (!generated?.sourceUrl || !generated?.sourceSha256) {
      throw new Error(`Re-review embedded component: source file reference absent (${component.id})`);
    }
    if (generated.sourceUrl !== reviewed.sourceUrl) {
      throw new Error(`Re-review embedded component: source URL differs (${component.id})`);
    }
    if (generated.sourceSha256 !== reviewed.sourceSha256) {
      throw new Error(`Re-review embedded component: source SHA-256 differs (${component.id})`);
    }
  }
}

export async function verifySourceArchives(records, loadArchive, hashBytes = sha256) {
  assertEmbeddedSourceEvidence(records);
  const seen = new Set();
  for (const record of records.filter(item => item.sourceUrl)) {
    if (seen.has(record.sourceUrl)) continue;
    const bytes = await loadArchive(record.sourceUrl);
    if (hashBytes(bytes) !== record.sourceSha256) throw new Error(`Source archive changed: ${record.id}`);
    seen.add(record.sourceUrl);
  }
  return seen.size;
}

export function validateEmbeddedHost(item, root) {
  const match = /^npm:(.+)@([^@]+)$/.exec(item.embeddedIn);
  const location = item.locations?.length === 1 ? item.locations[0] : null;
  const locationMatch = location && /^(.+\.json)#(.+)$/.exec(location);
  if (!match || !locationMatch || !item.distribution || !item.integrity) {
    return 'Re-review embedded component against locked host: host identity, lock location, distribution, or integrity is invalid';
  }
  const [, hostName, hostVersion] = match;
  const [, lockPath, packagePath] = locationMatch;
  try {
    const lock = JSON.parse(readFileSync(resolve(root, lockPath), 'utf8'));
    const host = lock.packages?.[packagePath];
    if (!packagePath.endsWith(`node_modules/${hostName}`) || !host ||
        (host.name && host.name !== hostName) || host.version !== hostVersion ||
        host.resolved !== item.distribution || host.integrity !== item.integrity) {
      return 'Re-review embedded component against locked host: host name, version, distribution, or integrity does not match the lock';
    }
  } catch {
    return 'Re-review embedded component against locked host: host lock entry is unavailable or invalid';
  }
  return null;
}

function obligations(licenses) {
  const result = ['Retain applicable copyright, license and notice texts with any redistribution.'];
  if (licenses.includes('Apache-2.0')) result.push('Preserve applicable NOTICE and mark modified files; observe patent/trademark conditions.');
  if (licenses.includes('CC-BY-4.0')) result.push('Credit the data authors, link the license, identify changes; do not imply endorsement.');
  if (licenses.some(license => license.startsWith('LGPL'))) result.push(
    'Keep library source, notices and replacement/relinking mechanism; permit debugging of library modifications and preserve recipient rights.',
    'LGPL-3.0 also requires the GPL-3.0 license text; reassess installation information for any actual distribution.');
  if (licenses.includes('MPL-2.0')) result.push('Provide corresponding MPL source and modifications to recipients when distributed; retain file-level licensing.');
  return result;
}

function validatedEmbeddedNotices(root, notices) {
  if (!Array.isArray(notices)) return [];
  return notices.filter(notice => {
    if (!notice || typeof notice.origin !== 'string' || !notice.origin.trim() ||
        typeof notice.file !== 'string' || !notice.file.trim() || !/^[a-f0-9]{64}$/.test(notice.sha256 ?? '')) return false;
    try {
      retainedFile(root, { path: notice.file, sha256: notice.sha256 });
      return true;
    } catch {
      return false;
    }
  });
}

export function cycloneDx(inventory, inputs) {
  return { bomFormat: 'CycloneDX', specVersion: '1.5', version: 1,
    metadata: { tools: [{ vendor: 'Apollo', name: 'legal-inventory', version: '1' }],
      component: { type: 'application', name: 'Apollo foundation', version: 'M0', 'bom-ref': 'apollo:m0' },
      properties: inputs.map(input => ({ name: `apollo:input:${input.path}`, value: input.sha256 })) },
    components: inventory.components.map(item => ({ type: 'library', name: item.name, version: item.version, 'bom-ref': item.id,
      licenses: item.declaredLicense ? [{ expression: item.declaredLicense }] : [],
      externalReferences: [item.distribution && { type: 'distribution', url: item.distribution },
        item.sourceUrl && { type: 'vcs', url: item.sourceUrl },
        item.correspondingSource && { type: 'other', url: item.correspondingSource.url, comment: 'Corresponding unmodified source archive' }].filter(Boolean),
      properties: [
        { name: 'apollo:decision', value: item.decision }, { name: 'apollo:selected-licenses', value: item.selectedLicenses.join(' AND ') },
        { name: 'apollo:scope', value: item.scope }, { name: 'apollo:direct', value: String(item.direct) },
        { name: 'apollo:lock-locations', value: JSON.stringify(item.locations) },
        ...(item.embeddedIn ? [{ name: 'apollo:embedded-in', value: item.embeddedIn }] : []),
        ...(item.embeddedIn && item.sourceReference ? [{ name: 'apollo:source-reference', value: item.sourceReference }] : []),
        ...(item.embeddedIn ? [
          { name: 'apollo:embedded-notices', value: JSON.stringify((Array.isArray(item.notices) ? item.notices : [])
            .filter(notice => notice && typeof notice.origin === 'string' && notice.origin.trim() &&
              typeof notice.file === 'string' && notice.file.trim() && /^[a-f0-9]{64}$/.test(notice.sha256 ?? ''))
            .map(({ origin, file, sha256 }) => ({ origin, file, sha256 }))) },
          { name: 'apollo:embedded-source-url', value: item.correspondingSource?.url ?? '' },
          { name: 'apollo:embedded-source-sha256', value: item.correspondingSource?.sha256 ?? '' },
        ] : []),
        ...(item.integrity ? [{ name: 'apollo:distribution-integrity', value: item.integrity }] : []),
      ] })),
  };
}
