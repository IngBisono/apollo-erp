import { deployLocal, rollbackDeployment } from './deploy.mjs';

try {
  if (process.argv.length !== 5) throw new Error();
  const [command, descriptor, reference] = process.argv.slice(2);
  if (command === 'deploy') {
    const deployment = await deployLocal(descriptor, reference);
    console.log(`Apollo local deployment ready at ${deployment.server.origin}`);
    const close = async () => {
      try { await deployment.server.stop(); process.exitCode = 0; }
      catch { console.error('Apollo local deployment teardown unavailable.'); process.exitCode = 1; }
    };
    process.once('SIGINT', close); process.once('SIGTERM', close);
  } else if (command === 'rollback') {
    rollbackDeployment(descriptor, reference);
    console.log('Apollo local deployment rollback completed.');
  } else throw new Error();
} catch {
  console.error('Apollo local deployment unavailable.'); process.exitCode = 1;
}
