import { spawn, fork } from 'node:child_process';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from '../core/runtime.mjs';

const self = fileURLToPath(import.meta.url);
export const ownerPowerShell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const native = join(root, 'modules/Apollo/Platform/native/owner-recovery-windows.ps1');
const unavailable = () => new Error('Owner recovery unavailable.');

export function decodeWindowsOwnerReport(source) {
  try {
    if (typeof source !== 'string' || Buffer.byteLength(source) > 32768) throw unavailable();
    const report = JSON.parse(source);
    if (!report || typeof report !== 'object' || Array.isArray(report) || Object.keys(report).sort().join() !== 'code,encoded' ||
        report.code !== 0 || typeof report.encoded !== 'string') throw unavailable();
    const bytes = Buffer.from(report.encoded, 'base64');
    if (bytes.length > 16384 || bytes.toString('base64') !== report.encoded) throw unavailable();
    return Object.freeze({ code: 0, output: new TextDecoder('utf-8', { fatal: true }).decode(bytes) });
  } catch { throw unavailable(); }
}

/** Own the complete tree, not only a child PID. No raw child diagnostics escape. */
export function supervise(executable, args, input, environment, timeout = 60000) {
  if (typeof executable !== 'string' || !isAbsolute(executable) || executable.includes('\0') || !Array.isArray(args) || args.length > 64 ||
      args.some(x => typeof x !== 'string' || x.includes('\0')) || args.reduce((size, value) => size + Buffer.byteLength(value), 0) > 16384 ||
      typeof input !== 'string' || Buffer.byteLength(input) > 16384 || !Number.isInteger(timeout) || timeout < 100 || timeout > 60000)
    return Promise.reject(unavailable());
  return new Promise((resolveResult, reject) => {
    let child, result, retirementTimer, settled = false, timedOut = false, output = '';
    const stop = () => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      // The POSIX leader never exits voluntarily; on parent disconnect it kills
      // its own still-live group. Never signal its number after observed exit.
      if (process.platform === 'linux') { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
      else {
        // EOF lets the helper finish private compiler cleanup, then retire its
        // Job. Escalate only against this still-held helper if it will not stop.
        child.stdin.destroy();
        retirementTimer ??= setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill();
        }, 5000);
      }
    };
    const interrupted = () => { timedOut = true; stop(); };
    const finish = () => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearTimeout(fallback); clearTimeout(retirementTimer);
      child?.stdin?.destroy();
      process.off('SIGINT', interrupted); process.off('SIGTERM', interrupted);
      if (timedOut || !result || result.code !== 0 || typeof result.output !== 'string' || Buffer.byteLength(result.output) > 16384 || output.length > 32768) reject(unavailable());
      else resolveResult(result);
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeout + (process.platform === 'win32' ? 15000 : 0));
    const fallback = setTimeout(() => { timedOut = true; stop(); finish(); }, timeout + 20000);
    process.on('SIGINT', interrupted); process.on('SIGTERM', interrupted);
    try {
      if (process.platform === 'linux') {
        child = fork(self, ['--owned-group'], { detached: true, cwd: root, env: environment,
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [] });
        child.on('message', message => {
          if (message?.kind === 'result') { result = message.result; stop(); }
        });
        child.send({ executable, args, input, timeout });
      } else if (process.platform === 'win32') {
        child = spawn(ownerPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', native],
          { cwd: root, env: environment, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        child.stdin.on('error', () => {});
        // Keep this pipe open after the request frame. EOF means the exact
        // caller died; the helper retires its Job without signalling a PID.
        child.stdin.write(JSON.stringify({ mode: 'supervise', executable, arguments: args, input, timeout }) + '\n');
        child.stdout.on('data', bytes => { output += bytes.toString('utf8'); if (output.length > 32768) { timedOut = true; stop(); } });
      } else throw unavailable();
      child.on('error', () => { timedOut = true; stop(); finish(); });
      child.on('close', code => {
        if (process.platform === 'win32' && code === 0) {
          try { result = decodeWindowsOwnerReport(output); } catch { result = undefined; }
        }
        finish();
      });
    } catch { timedOut = true; stop(); finish(); }
  });
}

async function ownedGroup() {
  // Keep this leader alive even when a descendant closes every inherited fd.
  const keepAlive = setInterval(() => {}, 1000);
  const kill = () => { process.kill(-process.pid, 'SIGKILL'); };
  process.on('disconnect', kill);
  process.once('message', ({ executable, args, input, timeout }) => {
    const chunks = []; let length = 0, failed = false;
    const child = spawn(executable, args, { cwd: root, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(kill, timeout);
    child.stdin.on('error', () => {}); child.stdin.end(input);
    const collect = bytes => {
      length += bytes.length;
      if (length > 16384) { failed = true; kill(); }
      else chunks.push(bytes);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', () => { failed = true; });
    child.on('error', kill);
    child.on('close', code => {
      clearTimeout(timer);
      let stdout = '';
      try { stdout = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
      catch { failed = true; }
      process.send?.({ kind: 'result', result: { code: failed ? 1 : code, output: failed ? '' : stdout } });
      // Parent terminates this still-live leader and all remaining descendants.
      setTimeout(kill, 2000);
    });
  });
  void keepAlive;
}

if (process.argv[1] && resolve(process.argv[1]) === self && process.argv[2] === '--owned-group' && process.send && process.platform === 'linux') await ownedGroup();
