import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync, chmodSync, chownSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { open as openFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { backupRelativePath } from '../../scripts/platform/backup/files.mjs';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const inode = path => statSync(path, { bigint: true }).ino;
const metadata = path => {
  const { ino, uid, gid, mode } = statSync(path, { bigint: true });
  return { ino, uid, gid, mode };
};
const commandLine = fields => fields.join('\t') + '\n';

function start(binary, ctl, inject, ...roots) {
  const anchors = roots.flatMap(root => {
    const { dev, ino } = statSync(root, { bigint: true });
    return [root, String(dev), String(ino)];
  });
  const child = spawn('/usr/sbin/runuser', ['-u', ctl, '--', binary, ...anchors], {
    env: { PATH: '/usr/bin:/usr/sbin', LC_ALL: 'C', ...(inject ? { APOLLO_CUSTODY_INJECT: inject } : {}), ASAN_OPTIONS: 'detect_leaks=1', UBSAN_OPTIONS: 'halt_on_error=1' },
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
    send(fields, bytes = '') { child.stdin.write(commandLine(fields) + bytes); },
    // One protocol line, or a failure if the helper has not already sent it.
    async line() {
      const timer = new Promise((_, reject) => setTimeout(() => reject(new Error('Expected a line already sent')), 5000).unref());
      const { value, done } = await Promise.race([lines.next(), timer]);
      assert.equal(done, false, diagnostic);
      return value;
    },
    async drain() {
      const rest = [];
      for (let next = await lines.next(); !next.done; next = await lines.next()) rest.push(next.value);
      return rest;
    },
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

test('native custody on Linux as real ctl and rt accounts', { timeout: 300_000 }, async t => {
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
    // runuser does not forward SIGKILL, so a helper parked at an injection point must be killed by owner.
    for (const user of users) {
      spawnSync('/usr/bin/pkill', ['-KILL', '-u', user]);
      run('/usr/sbin/userdel', [user]);
    }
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
  const openWith = async (inject, ...roots) => {
    const session = start(binary, ctl, inject, ...roots);
    sessions.push(session);
    const observations = await session.ready();
    assert.equal(observations.length, roots.length);
    return session;
  };
  const open = (...roots) => openWith(undefined, ...roots);
  // Deterministic rendezvous with a test-only injection point: the helper blocks there until resumed.
  const hooks = make(join(base, 'hooks'), 0o777);
  let hookCount = 0;
  const rendezvous = point => {
    const prefix = join(hooks, `${point}-${hookCount++}`);
    const fifos = ['.reached', '.resume'].map(suffix => prefix + suffix);
    return {
      spec: `${point}:${prefix}`,
      arm() { for (const fifo of fifos) run('/usr/bin/mkfifo', ['-m', '666', fifo]); },
      async reached() {
        const handle = await openFile(fifos[0], 'r');
        try { assert.equal((await handle.read(Buffer.alloc(1), 0, 1)).bytesRead, 1); }
        finally { await handle.close(); }
      },
      async resume() { await writeFile(fifos[1], 'x'); },
      disarm() { for (const fifo of fifos) rmSync(fifo, { force: true }); },
    };
  };
  const asControl = (command, ...args) => run('/usr/sbin/runuser', ['-u', ctl, '--', command, ...args]);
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

  await t.test('flush certifies a regular file by identity and refuses anything else', async () => {
    const appPath = join(final, 'app');
    const dataPath = join(appPath, 'data');
    const target = join(dataPath, 'file');
    const session = await open(final);
    const app = await observe(session, 0, appPath);
    const data = await observe(session, app, dataPath);
    assert.deepEqual(await session.call(['flush', data, 'file', inode(target)]), []);
    assert.deepEqual(await session.call(['sync', data]), []);
    const [mount] = await session.call(['mount-id', 0]);
    assert.match(mount, /^\d+$/);
    await session.reject(['flush', data, 'file', inode(target) + 1n], /observed inode/);
    await (await open(final)).reject(['flush', 0, 'app', inode(appPath)], /flush arguments/);
    await (await open(final)).reject(['mount-id', 0, 'extra'], /mount-id arguments/);
  });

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

  // Paths the backup format accepts must be restorable: 1024 UTF-16 units of 3-byte characters, and the
  // deepest tree of one-unit components. Both exceed the adapter's former 1024-byte and 64-level limits.
  const compatibility = async (name, directories, leaf) => {
    const path = ['storage', 'app', ...directories, leaf].join('/');
    assert.equal(backupRelativePath(path), path);
    assert.equal(path.length, 1024);
    const root = make(join(work, name), 0o700);
    const session = await open(root);
    let parent = 0;
    let directory = root;
    for (const component of ['storage', 'app', ...directories]) {
      [, parent] = await session.call(['mkdir', parent, component, shared, 0o2770]);
      directory = join(directory, component);
    }
    await session.call(['write', parent, leaf, shared, 0o660, 3], 'ok\n');
    const [info] = await session.call(['stat', parent, leaf, inode(join(directory, leaf))]);
    assert.match(info, /^f \d+ \d+ \d+ \d+ 432 3$/);
    assert.equal(readFileSync(join(directory, leaf), 'utf8'), 'ok\n');
    await session.finish();
    return { path, root };
  };
  await t.test('restore the longest multibyte path the backup format accepts', async () => {
    const euro = '€'.repeat(80);
    const { path } = await compatibility('compat-multibyte', Array(12).fill(euro), '€'.repeat(40));
    assert.ok(Buffer.byteLength(path) > 3000 && Buffer.byteLength(path) <= 3072);
  });
  await t.test('restore the deepest tree of short components the backup format accepts', async () => {
    await compatibility('compat-deep', Array(505).fill('a'), 'ff');
  });
  await t.test('reject a path beyond the shared limit at its own check', async () => {
    const session = await open(make(join(work, 'compat-over'), 0o700));
    let parent = 0;
    for (let i = 0; i < 12; ++i) [, parent] = await session.call(['mkdir', parent, String.fromCharCode(97 + i).repeat(255), shared, 0o2770]);
    await session.reject(['mkdir', parent, 'z'.repeat(255), shared, 0o2770], /path length/);
  });

  await t.test('dir-metadata and metadata update directory and file ownership/modes safely', async () => {
    const metaRoot = make(join(base, 'meta-root'), 0o700);
    const metaSub = make(join(metaRoot, 'sub'), 0o700);
    const metaFile = join(metaSub, 'data.txt');
    writeFileSync(metaFile, 'hello\n', { mode: 0o600 });
    chownSync(metaFile, uid, gid);
    const fileIno = inode(metaFile);
    const subIno = inode(metaSub);

    const session = await open(metaRoot);
    const subId = await observe(session, 0, metaSub);
    const [fileInfo] = await session.call(['metadata', subId, 'data.txt', fileIno, shared, 0o660]);
    assert.match(fileInfo, new RegExp(`^f \\d+ ${fileIno} ${uid} ${shared} 432 6$`));
    const [subInfo] = await session.call(['dir-metadata', subId, shared, 0o2770]);
    assert.match(subInfo, new RegExp(`^d \\d+ ${subIno} ${uid} ${shared} 1528 `));
    const [rootInfo] = await session.call(['dir-metadata', 0, shared, 0o750]);
    assert.match(rootInfo, new RegExp(`^d \\d+ ${inode(metaRoot)} ${uid} ${shared} 488 `));
    assert.equal(asRuntime('/bin/cat', metaFile), 'hello');
    // Roll back through the same handles.
    await session.call(['dir-metadata', 0, gid, 0o700]);
    await session.call(['dir-metadata', subId, gid, 0o700]);
    await session.call(['metadata', subId, 'data.txt', fileIno, gid, 0o600]);
    await session.finish();
    assert.throws(() => asRuntime('/bin/cat', metaFile), /Permission denied/);

    await (await open(metaRoot)).reject(['dir-metadata', 0, shared, 0o777], /mode/);
    const bad = await open(metaRoot);
    const badSub = await observe(bad, 0, metaSub);
    await bad.reject(['metadata', badSub, 'data.txt', fileIno + 1n, shared, 0o660], /observed inode/);
    await (await open(metaRoot)).reject(['metadata', 0, 'sub', subIno, shared, 0o660], /metadata arguments/);
    await (await open(metaRoot)).reject(['dir-metadata', 0, 'extra', shared, 0o750], /dir-metadata arguments/);
  });

  const injected = readFileSync(binary).includes('APOLLO_CUSTODY_INJECT');
  assert.equal(injected, process.env.APOLLO_CUSTODY_INJECTION === '1', 'Injection points exist only in the sanitized test build');
  const injection = (name, body) => t.test(name, { skip: injected ? false : 'needs the injection build' }, body);
  const moveUnderCreation = async (point, command, expected, bytes) => {
    const hook = rendezvous(point);
    const session = await openWith(hook.spec, work, final);
    const [, top] = await session.call(['mkdir', 0, 'moving', shared, 0o2770]);
    const [, inner] = await session.call(['mkdir', top, 'inner', shared, 0o2770]);
    const moved = join(outside, 'moved-inner');
    hook.arm();
    const failure = session.reject(command(inner), expected, bytes);
    try {
      await hook.reached();
      // The control account moves the validated parent after validation and before creation.
      asControl('/usr/bin/mv', join(work, 'moving', 'inner'), moved);
      await hook.resume();
      await failure;
    } finally { hook.disarm(); }
    assert.deepEqual(readdirSync(moved), [], 'Nothing may remain in the moved directory');
    assert.deepEqual(readdirSync(outside).sort(), ['file', 'moved-inner']);
    assert.deepEqual(readdirSync(join(work, 'moving')), []);
    rmSync(moved, { recursive: true });
    rmSync(join(work, 'moving'), { recursive: true });
  };
  await injection('extraction never creates a directory outside a candidate whose parent moved', () =>
    moveUnderCreation('before-create', inner => ['mkdir', inner, 'escaped', shared, 0o2770], /created outside candidate/));
  await injection('extraction never creates a file outside a candidate whose parent moved', () =>
    moveUnderCreation('before-create', inner => ['write', inner, 'escaped', shared, 0o660, 2], /openat2 create \(errno 2\)/, 'x\n'));

  await injection('the rollback never removes an entry that replaced the created directory', async () => {
    const create = rendezvous('before-create');
    const rollback = rendezvous('before-rollback');
    const session = await openWith(`${create.spec};${rollback.spec}`, work, final);
    const [, top] = await session.call(['mkdir', 0, 'moving', shared, 0o2770]);
    const [, inner] = await session.call(['mkdir', top, 'inner', shared, 0o2770]);
    const moved = join(outside, 'moved-inner');
    create.arm();
    rollback.arm();
    const failure = session.reject(['mkdir', inner, 'escaped', shared, 0o2770], /rollback identity/);
    try {
      await create.reached();
      asControl('/usr/bin/mv', join(work, 'moving', 'inner'), moved);
      await create.resume();
      await rollback.reached();
      // Another directory takes the created name before the rollback looks at it.
      renameSync(join(moved, 'escaped'), join(moved, 'original'));
      mkdirSync(join(moved, 'escaped'));
      await rollback.resume();
      await failure;
    } finally { create.disarm(); rollback.disarm(); }
    assert.deepEqual(readdirSync(moved).sort(), ['escaped', 'original']);
    rmSync(moved, { recursive: true });
    rmSync(join(work, 'moving'), { recursive: true });
  });

  await injection('a small file changed after its bytes were sent never receives OK', async () => {
    const hook = rendezvous('read-flushed');
    const directory = make(join(origin, 'read-race'), 0o2770, shared);
    const small = join(directory, 'small');
    writeFileSync(small, 'inside\n', { mode: 0o660 });
    chownSync(small, uid, shared);
    const session = await openWith(hook.spec, origin);
    const id = await observe(session, 0, directory);
    hook.arm();
    session.send(['read', id, 'small', inode(small)]);
    try {
      await hook.reached();
      // The payload must already have left the process, not still sit in its stdio buffer.
      assert.match(await session.line(), /^f /);
      assert.equal(await session.line(), 'inside');
      appendFileSync(small, 'late');
      await hook.resume();
      await session.finish(/file changed/);
      assert.deepEqual(await session.drain(), [], 'No OK may follow a changed file');
    } finally { hook.disarm(); }
  });

  const listingRace = async (name, prepare, change, expected) => {
    const directory = make(join(origin, name), 0o2770, shared);
    prepare(directory);
    // A past mtime makes any later entry change visible even within one timestamp tick.
    utimesSync(directory, new Date(946684800000), new Date(946684800000));
    const hook = rendezvous('list-enumerated');
    const session = await openWith(hook.spec, origin);
    const id = await observe(session, 0, directory);
    hook.arm();
    session.send(['list', id]);
    try {
      await hook.reached();
      change(directory);
      await hook.resume();
      await session.finish(expected);
      assert.ok(!(await session.drain()).includes('OK'), 'No OK may follow an unstable listing');
    } finally { hook.disarm(); }
  };
  const seed = directory => {
    for (const name of ['a', 'b']) {
      writeFileSync(join(directory, name), name);
      chownSync(join(directory, name), uid, shared);
    }
    utimesSync(directory, new Date(946684800000), new Date(946684800000));
  };
  await injection('a listing during which an entry is added fails', () =>
    listingRace('list-add', seed, directory => writeFileSync(join(directory, 'c'), 'c'), /directory changed/));
  await injection('a listing during which an entry is removed fails', () =>
    listingRace('list-remove', seed, directory => unlinkSync(join(directory, 'b')), /directory changed/));
  await injection('an empty directory replaced during its listing fails', () =>
    listingRace('list-replace', () => {}, directory => {
      renameSync(directory, directory + '-held');
      make(directory, 0o2770, shared);
    }, /directory (changed|identity)/));

  await injection('remove pauses between unlinkat and sync_fd', async () => {
    const hook = rendezvous('remove-unlinked');
    const target = join(work, 'to-unlink');
    writeFileSync(target, 'temp\n', { mode: 0o600 });
    chownSync(target, uid, gid);
    const session = await openWith(hook.spec, work);
    hook.arm();
    session.send(['remove', 0, 'to-unlink', inode(target)]);
    try {
      await hook.reached();
      assert.equal(existsSync(target), false);
      await hook.resume();
      assert.deepEqual(await session.ready(), []);
      await session.finish();
    } finally { hook.disarm(); }
  });

  await injection('write pauses between file creation and payload copy', async () => {
    const hook = rendezvous('file-created');
    const target = join(work, 'empty-created');
    const session = await openWith(hook.spec, work);
    hook.arm();
    session.send(['write', 0, 'empty-created', gid, 0o600, 4], 'data');
    try {
      await hook.reached();
      assert.equal(statSync(target).size, 0);
      assert.equal(statSync(target).mode & 0o777, 0o600);
      await hook.resume();
      const lines = await session.ready();
      assert.equal(lines.length, 1);
      assert.equal(readFileSync(target, 'utf8'), 'data');
      await session.finish();
    } finally {
      hook.disarm();
      rmSync(target, { force: true });
    }
  });

  await injection('dir-metadata pauses between fchown and fchmod at directory-group-applied', async () => {
    const hook = rendezvous('directory-group-applied');
    const dirTarget = make(join(work, 'meta-pause'), 0o700);
    const session = await openWith(hook.spec, work);
    const id = await observe(session, 0, dirTarget);
    hook.arm();
    session.send(['dir-metadata', id, shared, 0o2770]);
    try {
      await hook.reached();
      const mid = statSync(dirTarget);
      assert.equal(mid.gid, shared);
      assert.equal(mid.mode & 0o7777, 0o700);
      await hook.resume();
      const lines = await session.ready();
      assert.equal(lines.length, 1);
      const done = statSync(dirTarget);
      assert.equal(done.gid, shared);
      assert.equal(done.mode & 0o7777, 0o2770);
      await session.finish();
    } finally {
      hook.disarm();
      rmSync(dirTarget, { recursive: true, force: true });
    }
  });

  assert.deepEqual(metadata(decoy), decoyMetadata);
  assert.equal(readFileSync(decoy, 'utf8'), 'external\n');
  t.diagnostic('fixture Linux de custodia completo');
});
