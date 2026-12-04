import { spawn } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { once } from 'node:events';
import { backupFailure } from './files.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function requireProtocol(condition) {
  if (!condition) backupFailure('backup_recovery_uncertain');
}

function metadata(line) {
  const match = /^([df]) (\d+) (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(line);
  requireProtocol(match);
  const [, type, dev, ino, uid, gid, mode, bytes] = match;
  return { type, dev, ino, uid: Number(uid), gid: Number(gid), mode: Number(mode), bytes: BigInt(bytes) };
}

export async function withCustodySession(binary, anchors, lockFd, operation) {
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
  const timer = setTimeout(() => child.kill('SIGKILL'), 600_000);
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
  try {
    const roots = [];
    for (const id of anchors.keys()) roots.push({ ...metadata(await line()), id });
    await end();
    const result = await operation({
      roots,
      async list(parent) {
        await request(['list', parent]);
        const entries = new Map();
        for (;;) {
          const entry = await line();
          if (entry === 'OK') return entries;
          const m = /^(\d+)\t(.+)$/.exec(entry);
          requireProtocol(m && !entries.has(m[2]) && entries.size < 20000);
          entries.set(m[2], m[1]);
        }
      },
      dir: (parent, name, ino) => response(['dir', parent, name, ino], directory),
      stat: (parent, name, ino) => response(['stat', parent, name, ino], async () => metadata(await line())),
      mkdir: (parent, name, gid, mode) => response(['mkdir', parent, name, gid, mode], directory),
      rename: (...args) => response(['rename', ...args]),
      publish: (...args) => response(['publish', ...args]),
      remove: (...args) => response(['remove', ...args]),
      sync: parent => response(['sync', parent]),
      async write(parent, name, gid, mode, bytes, source) {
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
      },
      async read(parent, name, ino, validate, consume) {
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
      },
    });
    child.stdin.end();
    const [code, signal] = await closed;
    requireProtocol(code === 0 && signal === null);
    return result;
  } finally {
    clearTimeout(timer);
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed.catch(() => {});
  }
}
