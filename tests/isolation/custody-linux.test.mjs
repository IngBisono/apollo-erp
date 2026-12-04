import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync, chownSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync,
  readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const inode = path => statSync(path, { bigint: true }).ino;
const metadata = path => {
  const { ino, uid, gid, mode } = statSync(path, { bigint: true });
  return { ino, uid, gid, mode };
};
const commandLine = fields => fields.join('\t') + '\n';

function start(binary, ctl, ...roots) {
  const anchors = roots.flatMap(root => {
    const { dev, ino } = statSync(root, { bigint: true });
    return [root, String(dev), String(ino)];
  });
  const child = spawn('/usr/sbin/runuser', ['-u', ctl, '--', binary, ...anchors], {
    env: { PATH: '/usr/bin:/usr/sbin', LC_ALL: 'C', ASAN_OPTIONS: 'detect_leaks=1', UBSAN_OPTIONS: 'halt_on_error=1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {}); // Failure details come from the helper's exit and stderr.
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostic += chunk; });
  async function response() {
    const result = [];
    for (;;) {
      const { value, done } = await lines.next();
      assert.equal(done, false, diagnostic);
      if (value === 'OK') return result;
      result.push(value);
    }
  }
  async function finish(expected) {
    child.stdin.end();
    const [status, signal] = await closed;
    assert.equal(signal, null, diagnostic);
    assert.equal(status, expected ? 1 : 0, diagnostic);
    assert.match(diagnostic, expected ?? /^$/);
    assert.doesNotMatch(diagnostic, /AddressSanitizer|LeakSanitizer|runtime error:/);
  }
  return {
    ready: response,
    async call(fields, bytes = '') {
      child.stdin.write(commandLine(fields) + bytes);
      return response();
    },
    reject(fields, expected, bytes = '') {
      child.stdin.write(commandLine(fields) + bytes);
      return finish(expected);
    },
    finish,
    dispose() { if (child.exitCode === null) child.kill('SIGKILL'); },
  };
}

test('native custody on Linux as real ctl and rt accounts', { timeout: 90_000 }, async t => {
  assert.equal(process.getuid?.(), 0, 'Run the disposable Linux fixture as root');
  assert.ok(process.env.APOLLO_CUSTODY_BINARY, 'Pass the built executable');
  const base = mkdtempSync('/var/tmp/apollo-custody-');
  const suffix = base.slice(-6).toLowerCase();
  const ctl = 'apc' + suffix;
  const rt = 'apr' + suffix;
  const binary = join(base, 'adapter');
  const users = [];
  const sessions = [];
  t.after(async () => {
    for (const session of sessions.reverse()) session.dispose();
    // Remove ctl before rt so the shared group has no supplementary member.
    for (const user of users) run('/usr/sbin/userdel', [user]);
    rmSync(base, { recursive: true, force: true });
  });
  for (const user of [ctl, rt]) {
    run('/usr/sbin/useradd', ['-M', '-U', '-s', '/usr/sbin/nologin', user]);
    users.push(user);
  }
  run('/usr/sbin/usermod', ['-aG', rt, ctl]);
  const uid = Number(run('/usr/bin/id', ['-u', ctl]));
  const gid = Number(run('/usr/bin/id', ['-g', ctl]));
  const shared = Number(run('/usr/bin/id', ['-g', rt]));
  const asRuntime = (command, ...args) => run('/usr/sbin/runuser', ['-u', rt, '--', command, ...args]);
  chmodSync(base, 0o755);
  copyFileSync(resolve(process.env.APOLLO_CUSTODY_BINARY), binary);
  chmodSync(binary, 0o755);
  const make = (path, mode, group = gid) => {
    mkdirSync(path);
    chownSync(path, uid, group);
    chmodSync(path, mode);
    return path;
  };
  const origin = make(join(base, 'origin'), 0o750, shared);
  const work = make(join(base, 'work'), 0o700);
  const final = make(join(base, 'final'), 0o750, shared);
  const outside = make(join(base, 'outside'), 0o750, shared);
  const decoy = join(outside, 'file');
  writeFileSync(decoy, 'external\n', { mode: 0o640 });
  chownSync(decoy, uid, shared);
  const decoyMetadata = metadata(decoy);
  const open = async (...roots) => {
    const session = start(binary, ctl, ...roots);
    sessions.push(session);
    const observations = await session.ready();
    assert.equal(observations.length, roots.length);
    return session;
  };
  const observe = async (session, parent, path) => {
    const [info, id] = await session.call(['dir', parent, path.split('/').at(-1), inode(path)]);
    assert.match(info, /^d /);
    return id;
  };

  const intermediate = make(join(origin, 'data'), 0o2770, shared);
  const file = join(intermediate, 'file');
  writeFileSync(file, 'inside\n', { mode: 0o660 });
  chownSync(file, uid, shared);
  const fileInode = inode(file);
  const reading = await open(origin);
  const directoryId = await observe(reading, 0, intermediate);
  assert.deepEqual(await reading.call(['list', directoryId]), [`${fileInode}\tfile`]);
  assert.deepEqual((await reading.call(['read', directoryId, 'file', fileInode])).slice(1), ['inside']);
  await reading.finish();

  await t.test('abort after observing the substituted source parent', async () => {
    const session = await open(origin);
    const id = await observe(session, 0, intermediate);
    assert.deepEqual(await session.call(['list', id]), [`${fileInode}\tfile`]);
    renameSync(intermediate, intermediate + '-held');
    symlinkSync(outside, intermediate);
    try { await session.reject(['read', id, 'file', fileInode], /openat2 object \(errno 40\)/); }
    finally {
      rmSync(intermediate);
      renameSync(intermediate + '-held', intermediate);
    }
  });

  const extraction = await open(work, final);
  const [, candidate] = await extraction.call(['mkdir', 0, 'candidate', shared, 0o2770]);
  const [, nested] = await extraction.call(['mkdir', candidate, 'data', shared, 0o2770]);
  const candidatePath = join(work, 'candidate');
  const nestedPath = join(candidatePath, 'data');
  assert.throws(() => asRuntime('/usr/bin/touch', join(nestedPath, 'rt-attempt')), /Permission denied/);
  await extraction.call(['write', nested, 'file', shared, 0o660, 9], 'restored\n');
  assert.throws(() => asRuntime('/usr/bin/cat', join(nestedPath, 'file')), /Permission denied/);
  const restoredInode = inode(candidatePath);
  await extraction.call(['rename', 0, 'candidate', restoredInode, 1, 'app']);
  await extraction.finish();
  assert.equal(inode(join(final, 'app')), restoredInode);
  assert.equal(asRuntime('/usr/bin/cat', join(final, 'app', 'data', 'file')), 'restored');
  asRuntime('/usr/bin/touch', join(final, 'app', 'data', 'owned-by-rt'));
  assert.equal(metadata(join(final, 'app', 'data', 'file')).mode & 0o7777n, 0o660n);
  assert.equal(metadata(join(final, 'app', 'data', 'file')).gid, BigInt(shared));

  await t.test('abort extraction after a candidate parent is replaced', async () => {
    const session = await open(work, final);
    const [, root] = await session.call(['mkdir', 0, 'raced', shared, 0o2770]);
    const [, data] = await session.call(['mkdir', root, 'data', shared, 0o2770]);
    const path = join(work, 'raced', 'data');
    renameSync(path, path + '-held');
    symlinkSync(outside, path);
    try { await session.reject(['write', data, 'new', shared, 0o660, 2], /openat2 object \(errno 40\)/, 'x\n'); }
    finally {
      rmSync(path);
      renameSync(path + '-held', path);
    }
    assert.equal(existsSync(join(outside, 'new')), false);
    assert.equal(existsSync(join(final, 'raced')), false);
  });

  await t.test('rename never replaces an existing empty directory', async () => {
    const session = await open(work, final);
    const from = make(join(work, 'to-publish'), 0o2770, shared);
    const occupied = make(join(final, 'occupied'), 0o2770, shared);
    const before = inode(occupied);
    await session.reject(['rename', 0, 'to-publish', inode(from), 1, 'occupied'], /renameat2 \(errno 17\)/);
    assert.equal(inode(occupied), before);
    assert.ok(existsSync(from));
  });

  await t.test('reject hard links and hostile command frames at their own checks', async () => {
    linkSync(file, join(intermediate, 'linked'));
    const session = await open(origin);
    const id = await observe(session, 0, intermediate);
    await session.reject(['read', id, 'linked', fileInode], /type or link count/);
    const commands = [
      [['read', 'NaN', 'file', '1'], /number/],
      [['list', '18446744073709551616'], /number.*34/],
      [['read', 0, '..', '1'], /component/],
      [['write', 0, 'a/b', shared, 0o660, 0], /component/],
      [['dir', 0, 'path'.repeat(400), '1'], /component/],
      [['dir', 0, '\0', '1'], /command length/],
      [['dir', 0, 'a'.repeat(3000), '1'], /command length/],
      [['list', 0, '', '', '', '', ''], /field count/],
    ];
    for (const [frame, failure] of commands) {
      const helper = await open(origin);
      await helper.reject(frame, failure);
    }
  });

  assert.deepEqual(metadata(decoy), decoyMetadata);
  assert.equal(readFileSync(decoy, 'utf8'), 'external\n');
  t.diagnostic('fixture Linux de custodia completo');
});
