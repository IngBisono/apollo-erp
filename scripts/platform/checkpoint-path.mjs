export const LEGACY_CHECKPOINT_PATH = 'storage/app/private/checkpoints';

export function isLegacyCheckpointPath(path) {
  const reserved = LEGACY_CHECKPOINT_PATH.split('/');
  const parts = path.toLowerCase().split('/');
  return reserved.every((part, index) => part === parts[index]);
}

export function isShortPathAlias(component) {
  const [base, extension, ...rest] = component.split('.');
  return rest.length === 0 && base.length <= 8 && /^[^~ .]+~[0-9]+$/.test(base) &&
    (extension === undefined || extension.length <= 3);
}

export async function canonicalComponentMatches(session, parentId, children, component, requireMatch) {
  const matches = [...children].filter(([name]) => name.toLowerCase() === component);
  // A filesystem lookup can resolve a spelling that JavaScript did not match.
  const canonicalInode = await session.lookup(parentId, component);
  requireMatch(canonicalInode === null || matches.some(([, inode]) => inode === canonicalInode));
  return matches;
}
