import { readFileSync } from 'node:fs';
import { validateDeploymentDescriptor } from './deployment-descriptor.mjs';
import { checkedDescriptor, validateHost } from './systemd-profile.mjs';

const MAX_BYTES = 16 * 1024;

function readJson(file) {
  const text = readFileSync(file, 'utf8');
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('too large');
  return JSON.parse(text);
}

export function loadJson(descriptorFile, hostFile) {
  const descriptor = validateDeploymentDescriptor(readJson(descriptorFile));
  checkedDescriptor(descriptor);
  return { descriptor, host: validateHost(readJson(hostFile)) };
}
