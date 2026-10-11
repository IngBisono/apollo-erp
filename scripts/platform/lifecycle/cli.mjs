import { deployLocal, rollbackDeployment } from './deploy.mjs';
import { runSupervisedDeployment } from './supervision.mjs';

try {
  if (process.argv.length !== 5) throw new Error();
  const [command, descriptor, reference] = process.argv.slice(2);
  if (command === 'deploy') {
    await runSupervisedDeployment(async signal => {
      const deployment = await deployLocal(descriptor, reference, process.env, { signal });
      if (!signal.aborted) console.log(`Apollo local deployment ready at ${deployment.server.origin}`);
      return deployment;
    });
    process.exitCode = 0;
  } else if (command === 'rollback') {
    rollbackDeployment(descriptor, reference);
    console.log('Apollo local deployment rollback completed.');
  } else throw new Error();
} catch {
  console.error('Apollo local deployment unavailable.'); process.exitCode = 1;
}
