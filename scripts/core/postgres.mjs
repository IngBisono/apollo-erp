import { setTimeout } from 'node:timers/promises';

export async function waitForPostgres(execute, containerName, database, {
  attempts = 45,
  pause = () => setTimeout(1000),
} = {}) {
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new Error('PostgreSQL readiness attempts must be a positive integer');
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      // The entrypoint temporarily starts a Unix-socket server before creating POSTGRES_DB.
      // A successful TCP query proves both the final server and the requested database exist.
      const result = execute('docker', ['exec', containerName, 'psql', '-h', '127.0.0.1',
        '-U', 'postgres', '-d', database, '-Atc', 'SELECT 1'], { timeout: 5000 });
      if (result.trim() === '1') return;
    } catch {
      // Startup connection failures are expected; retries and command duration are bounded.
    }
    if (attempt + 1 < attempts) await pause();
  }
  throw new Error(`Disposable PostgreSQL did not accept a TCP query after ${attempts} attempts`);
}
