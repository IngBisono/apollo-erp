import { runDeploymentCommand } from './runtime-launcher.mjs';

try {
  if (process.argv.length !== 4) throw new Error();
  runDeploymentCommand(process.argv[2], process.argv[3]);
  console.log('Apollo deployment command completed.');
} catch {
  console.error('Apollo deployment command unavailable.');
  process.exitCode = 1;
}
