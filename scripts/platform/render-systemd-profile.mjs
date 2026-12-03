import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { installationBinding, loadJson } from './systemd-profile-input.mjs';
import { CONSOLE_KEYS, UNIT_KEYS, profilePaths, renderHost, renderSudoers, renderUnits, verifyHostPaths } from './systemd-profile.mjs';

// Run by scripts/platform/provision-installation.sh, as root, from a root-managed
// copy of this tree. It validates the descriptor, renders the fixed units, the
// sudoers entries and the host profile into a private directory, and prints the
// account plan. It changes nothing outside the directory it is given.
const [descriptorFile, hostFile, output] = process.argv.slice(2);
if (process.platform !== 'linux' || process.argv.length !== 5 || !output?.startsWith('/')) {
  console.error('usage: render-systemd-profile.mjs DESCRIPTOR HOST_PROFILE OUTPUT_DIRECTORY');
  process.exit(2);
}
try {
  const { descriptor: d, host } = loadJson(descriptorFile, hostFile);
  verifyHostPaths(host);
  const paths = profilePaths(d);
  const { binding, alreadyBound } = installationBinding(d, paths.token);
  mkdirSync(join(output, 'units'), { recursive: true, mode: 0o700 });
  for (const [name, text] of Object.entries(renderUnits(d, host))) writeFileSync(join(output, 'units', name), text, { mode: 0o600 });
  writeFileSync(join(output, 'sudoers'), renderSudoers(d), { mode: 0o600 });
  writeFileSync(join(output, 'host.json'), renderHost(host), { mode: 0o600 });
  writeFileSync(join(output, 'identity.json'), `${JSON.stringify(binding)}\n`, { mode: 0o600 });
  const { control, runtime, shared_group: shared } = d.principals;
  const plan = [['token', paths.token], ['already_bound', Number(alreadyBound)], ['ctl_user', control.user], ['ctl_uid', control.uid], ['ctl_group', control.group],
    ['ctl_gid', control.gid], ['rt_user', runtime.user], ['rt_uid', runtime.uid], ['rt_group', runtime.group],
    ['rt_gid', runtime.gid], ['shared_group', shared],
    ['consoles', CONSOLE_KEYS.map(key => d.units[key].slice(0, -'.service'.length)).join(' ')],
    ['units', UNIT_KEYS.map(key => d.units[key]).join(' ')], ['slice', d.units.slice]];
  writeFileSync(join(output, 'plan.tsv'), `${plan.map(([key, value]) => `${key}\t${value}`).join('\n')}\n`, { mode: 0o600 });
  chmodSync(output, 0o700);
} catch (error) {
  console.error(error?.code ?? 'render_failed');
  process.exit(1);
}
