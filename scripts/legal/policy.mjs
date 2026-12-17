// A deliberately bounded SPDX subset. Unsupported syntax fails closed;
// exceptions (WITH), LicenseRef and new identifiers require policy review.
const permissive = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']);
const controlled = new Set(['LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'MPL-2.0']);
const aliases = { 'LGPL-2.1': 'LGPL-2.1-only', 'LGPL-3.0': 'LGPL-3.0-only' };
const exceptionLicenses = new Set(['MIT-0', 'BlueOak-1.0.0', 'CC0-1.0', 'CC-BY-4.0', '0BSD', 'Python-2.0', 'Unlicense']);

export function parseLicense(expression) {
  if (typeof expression !== 'string' || !expression.trim() || expression.length > 2048) {
    throw new Error('Missing or oversized license expression');
  }
  const tokens = expression.match(/[A-Za-z0-9.-]+|[()]|\S/g);
  if (tokens.length > 128) throw new Error('License expression too complex');
  let offset = 0;
  function atom() {
    const token = tokens[offset++];
    if (token === '(') {
      const value = or();
      if (tokens[offset++] !== ')') throw new Error('Unbalanced license expression');
      return value;
    }
    if (!token || !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(token) || ['AND', 'OR', 'WITH'].includes(token)) {
      throw new Error('Unsupported license syntax');
    }
    return { license: aliases[token] ?? token };
  }
  function and() {
    let value = atom();
    while (tokens[offset] === 'AND') { offset++; value = { and: [value, atom()] }; }
    return value;
  }
  function or() {
    let value = and();
    while (tokens[offset] === 'OR') { offset++; value = { or: [value, and()] }; }
    return value;
  }
  const result = or();
  if (offset !== tokens.length) throw new Error('Unsupported license syntax');
  return result;
}

export function selectLicense(component, reviews = [], exceptions = []) {
  const review = findReview(component.id, reviews);
  function visit(node) {
    if (node.license) {
      const license = node.license;
      if (permissive.has(license)) return [license];
      if (exceptionLicenses.has(license) && exceptions.some(item => item.id === component.id && item.license === license &&
          item.scope === component.scope && item.reason?.trim())) return [license];
      if (controlled.has(license) && review?.license === license) {
        if (!review.reason?.trim() || !review.sourceUrl?.match(/^https:\/\/codeload\.github\.com\/[^/]+\/[^/]+\/tar\.gz\/[a-f0-9]{40}$/) ||
            !/^[a-f0-9]{64}$/.test(review.sourceSha256 ?? '') || !review.linkage?.trim() ||
            !['unmodified', 'modified'].includes(review.modification)) throw new Error(`Incomplete copyleft review: ${component.id}`);
        if (review.modification === 'modified' && (!review.modifiedSource?.length || !review.changeNotice?.trim())) {
          throw new Error(`Modified copyleft source/notice required: ${component.id}`);
        }
        return [license];
      }
      throw new Error(`Blocked or unreviewed license ${license}: ${component.id}`);
    }
    if (node.and) return [...new Set(node.and.flatMap(visit))];
    for (const alternative of node.or) {
      try { return visit(alternative); } catch { /* Another explicit alternative may be permitted. */ }
    }
    throw new Error(`No permitted license alternative: ${component.id}`);
  }
  return visit(parseLicense(component.declaredLicense));
}

export function findReview(id, reviews) {
  const matches = reviews.filter(item => item.id === id || item.ids?.includes(id));
  if (matches.length > 1) throw new Error(`Duplicate copyleft review: ${id}`);
  return matches[0];
}
