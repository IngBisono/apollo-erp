// Synthetic unit entrypoint for tests/isolation/units.mjs. It stands in for the
// runtime entrypoints that a later increment installs, and reports from inside
// the sandbox what the unit really allows.
import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.argv[2];
const storage = process.env.LARAVEL_STORAGE_PATH;
const tmp = process.env.TMPDIR;
const status = readFileSync('/proc/self/status', 'utf8');
const field = name => new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(status)?.[1].trim();

function attempt(operation) {
  try { operation(); return 'allowed'; } catch (error) { return error.code ?? 'error'; }
}

if (mode === 'stray') {
  // A descendant that ignores SIGTERM, leaves the session and keeps writing to
  // storage after the main process has gone.
  if (process.argv[3] === 'child') {
    process.on('SIGTERM', () => {});
    const log = join(storage, 'stray.log');
    setInterval(() => appendFileSync(log, `${Date.now()}\n`), 50);
  } else {
    const child = spawn(process.execPath, [process.argv[1], 'stray', 'child'], { detached: true, stdio: 'ignore' });
    child.unref();
    writeFileSync(join(storage, 'stray.pid'), String(child.pid));
    writeFileSync(join(storage, 'ready'), 'ready');
    process.on('SIGTERM', () => process.exit(0));
    setInterval(() => {}, 1 << 30);
  }
} else if (mode === 'probe') {
  const report = {
    pid: process.pid, uid: field('Uid'), gid: field('Gid'), groups: field('Groups'), noNewPrivs: field('NoNewPrivs'),
    capabilities: ['CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb'].map(field),
    custody: attempt(() => readdirSync(process.argv[3])),
    admission: attempt(() => readdirSync('/var/lib/apollo')),
    results: attempt(() => readdirSync('/var/lib/apollo-results')),
    cgroupMove: attempt(() => writeFileSync('/sys/fs/cgroup/cgroup.procs', String(process.pid))),
    ownCgroup: attempt(() => writeFileSync('/sys/fs/cgroup/apollo.slice/cgroup.procs', String(process.pid))),
    storageWrite: attempt(() => writeFileSync(join(storage, 'probe-write'), 'x')),
    tmpWrite: attempt(() => writeFileSync(join(tmp, 'probe-write'), 'x')),
    environmentWrite: attempt(() => writeFileSync(join(JSON.parse(process.env.APOLLO_RUNTIME_CONTEXT).runtime_root, "environment", ".env.apollo"), 'x')),
    otherRoot: attempt(() => readdirSync(process.argv[4])),
    environment: Object.fromEntries(Object.entries(process.env)),
    cwd: process.cwd(),
  };
  const fd = openSync(join(storage, 'probe.json'), 'w');
  writeFileSync(fd, JSON.stringify(report));
  closeSync(fd);
  // A fixture can ask the unit to keep a database session open, as a running worker does.
  // The session belongs to a descendant in the unit's cgroup, so only the stop releases it.
  const hold = join(storage, 'hold-db.json');
  if (existsSync(hold)) {
    const { dsn, user, password } = JSON.parse(readFileSync(hold, 'utf8'));
    spawn('/usr/bin/php', ['-r', '$c = new PDO($argv[1], $argv[2], $argv[3]); sleep(3600);', '--', dsn, user, password],
      { stdio: 'ignore' }).unref();
  }
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1 << 30);
} else if (mode === 'console') {
  process.stdout.write(`${JSON.stringify({ unit: process.argv[3], ok: true, pid: process.pid })}\n`);
} else if (mode === 'console-fail') {
  process.stdout.write(`{"unit":"${process.argv[3]}","ok":true}\n`);
  process.exit(7);
} else if (mode === 'hang') {
  setInterval(() => {}, 1 << 30);
} else if (mode === 'fail') {
  process.exit(7);
} else {
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1 << 30);
}
