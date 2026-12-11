import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { once } from 'node:events';
import { backupFailure } from './files.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// Single source of truth for the budget of the native adapter. Keep these in step
// with `MAX_DIRECTORIES`, `MAX_DEPTH` and `MAX_PATH` of
// modules/Apollo/Platform/native/custody-linux/adapter.c. The platform test
// tests/platform/custody-limits.test.mjs compares them with that source, so an
// adapter change that is not mirrored here fails the build instead of letting a
// backup succeed that the adapter cannot restore.
export const ADAPTER_LIMITS = Object.freeze({ directories: 20000, depth: 512, pathBytes: 3072 });

// Deadline for one adapter command, from the request to its `OK`. The adapter is
// idle while the controller encrypts, dumps or restores, so only a command that
// is in flight is timed.
export const ADAPTER_COMMAND_MS = 600_000;
// Deadline for the adapter to exit after its input ends.
export const ADAPTER_CLOSE_MS = 30_000;

function requireProtocol(condition) {
  if (!condition) backupFailure('backup_recovery_uncertain');
}

function metadata(line) {
  const match = /^([df]) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(line);
  requireProtocol(match);
  const [, type, dev, ino, uid, gid, mode, bytes] = match;
  return { type, dev, ino, uid: Number(uid), gid: Number(gid), mode: Number(mode), bytes: BigInt(bytes) };
}

export async function withCustodySession(binary, anchors, lockFd, operation, { commandMs = ADAPTER_COMMAND_MS } = {}) {
  requireProtocol(Number.isSafeInteger(commandMs) && commandMs > 0 && commandMs <= ADAPTER_COMMAND_MS);
  const args = anchors.flatMap(path => {
    const { dev, ino } = lstatSync(path, { bigint: true });
    return [path, String(dev), String(ino)];
  });
  // Keep the same open file description locked until an in-flight command exits,
  // even when the controller dies first.
  const child = spawn(binary, args, { env: { LC_ALL: 'C' }, stdio: ['pipe', 'pipe', 'ignore', lockFd] });
  const closed = once(child, 'close');
  // Observe launch failures even when the first error is reported by a pipe.
  closed.catch(() => {});
  child.stdin.on('error', () => {});
  const stream = child.stdout[Symbol.asyncIterator]();
  let buffer = Buffer.alloc(0);
  let timer;
  const arm = (ms = commandMs) => { clearTimeout(timer); timer = setTimeout(() => child.kill('SIGKILL'), ms); };
  const disarm = () => clearTimeout(timer);
  const timed = command => async (...args) => {
    arm();
    try { return await command(...args); } finally { disarm(); }
  };
  // The adapter bounds directory handles for the whole session, so a directory that
  // is already registered is reused. Its identity is checked again by a fresh `stat`
  // here and by the adapter on every use of the handle.
  const known = new Map();
  const handleKey = (parent, name, ino) => [parent, name, ino].join('\0');
  async function fill() {
    const next = await stream.next();
    requireProtocol(!next.done);
    buffer = buffer.length ? Buffer.concat([buffer, next.value]) : next.value;
  }
  async function line() {
    while (buffer.indexOf(10) === -1) {
      requireProtocol(buffer.length <= 2048);
      await fill();
    }
    const end = buffer.indexOf(10);
    requireProtocol(end <= 2048);
    const result = utf8.decode(buffer.subarray(0, end));
    buffer = buffer.subarray(end + 1);
    return result;
  }
  const send = bytes => new Promise((resolve, reject) => {
    child.stdin.write(bytes, error => error ? reject(error) : resolve());
  });
  const request = fields => {
    requireProtocol(fields.every(field => !/[\x00-\x1f\x7f]/.test(String(field))));
    return send(fields.join('\t') + '\n');
  };
  const end = async () => requireProtocol(await line() === 'OK');
  async function response(fields, parse) {
    await request(fields);
    const result = parse ? await parse() : undefined;
    await end();
    return result;
  }
  const directory = async () => {
    const info = metadata(await line());
    const id = await line();
    requireProtocol(/^\d+$/.test(id));
    return { ...info, id };
  };
  const statistics = (parent, name, ino) => response(['stat', parent, name, ino], async () => metadata(await line()));
  try {
    const roots = [];
    arm();
    for (const id of anchors.keys()) roots.push({ ...metadata(await line()), id });
    await end();
    disarm();
    const result = await operation({
      roots,
      list: timed(async parent => {
        await request(['list', parent]);
        const entries = new Map();
        for (;;) {
          const entry = await line();
          if (entry === 'OK') return entries;
          const m = /^(\d+)\t(.+)$/.exec(entry);
          requireProtocol(m && !entries.has(m[2]) && entries.size < ADAPTER_LIMITS.directories);
          entries.set(m[2], m[1]);
        }
      }),
      lookup: timed((parent, name) => response(['lookup', parent, name], async () => {
        const result = await line();
        requireProtocol(result === '-' || /^\d+$/.test(result));
        return result === '-' ? null : result;
      })),
      dir: timed(async (parent, name, ino) => {
        const key = handleKey(parent, name, ino);
        const cached = known.get(key);
        if (cached) {
          const fresh = await statistics(parent, name, ino);
          if (fresh.type === 'd' && fresh.dev === cached.dev && fresh.ino === cached.ino && fresh.uid === cached.uid &&
            fresh.gid === cached.gid && fresh.mode === cached.mode) return { ...fresh, id: cached.id };
          known.delete(key);
        }
        const info = await response(['dir', parent, name, ino], directory);
        known.set(key, info);
        return info;
      }),
      stat: timed(statistics),
      metadata: timed((parent, name, ino, gid, mode) => response(['metadata', parent, name, ino, gid, mode], async () => metadata(await line()))),
      dirMetadata: timed((id, gid, mode) => response(['dir-metadata', id, gid, mode], async () => {
        const info = metadata(await line());
        for (const [key, cached] of known) {
          if (cached.id === id) known.set(key, { ...cached, ...info });
        }
        return info;
      })),
      mkdir: timed(async (parent, name, gid, mode) => {
        const info = await response(['mkdir', parent, name, gid, mode], directory);
        known.set(handleKey(parent, name, info.ino), info);
        return info;
      }),
      rename: timed((...args) => response(['rename', ...args])),
      publish: timed((...args) => response(['publish', ...args])),
      remove: timed((...args) => response(['remove', ...args])),
      sync: timed(parent => response(['sync', parent])),
      mountId: timed(parent => response(['mount-id', parent], async () => {
        const result = await line();
        requireProtocol(/^\d+$/.test(result));
        return result;
      })),
      flush: timed((...args) => response(['flush', ...args])),
      write: timed(async (parent, name, gid, mode, bytes, source) => {
        await request(['write', parent, name, gid, mode, bytes]);
        let remaining = BigInt(bytes);
        for await (const chunk of source) {
          remaining -= BigInt(chunk.length);
          requireProtocol(remaining >= 0n);
          await send(chunk);
        }
        requireProtocol(remaining === 0n);
        const result = metadata(await line());
        await end();
        return result;
      }),
      read: timed(async (parent, name, ino, validate, consume) => {
        await request(['read', parent, name, ino]);
        const info = metadata(await line());
        validate(info);
        for (let remaining = info.bytes; remaining > 0n;) {
          if (buffer.length === 0) await fill();
          const count = remaining < BigInt(buffer.length) ? Number(remaining) : buffer.length;
          await consume(buffer.subarray(0, count));
          buffer = buffer.subarray(count);
          remaining -= BigInt(count);
        }
        await end();
      }),
    });
    child.stdin.end();
    // An adapter that does not exit once its input ends must not hold the custody lock forever.
    arm(Math.min(commandMs, ADAPTER_CLOSE_MS));
    const [code, signal] = await closed;
    requireProtocol(code === 0 && signal === null);
    return result;
  } catch (error) {
    // Whatever fails in the middle of a command, the cause stays out of the message.
    if (error?.name === 'OperatorBackupError') throw error;
    backupFailure('backup_recovery_uncertain');
  } finally {
    disarm();
    child.stdin.destroy();
    // `close` waits for stdout to end. Bytes the adapter wrote and nobody consumed would keep
    // it open after the kill, so the controller would hold the custody lock forever.
    child.stdout.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed.catch(() => {});
  }
}
