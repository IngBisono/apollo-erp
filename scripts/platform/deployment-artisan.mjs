import { runDeploymentCommand } from './runtime-launcher.mjs';

try {
  if (process.argv.length !== 4) throw new Error();
  const report = runDeploymentCommand(process.argv[2], process.argv[3]);
  if (report) {
    // Only the bounded, exact-schema observation contract can reach stdout.
    console.log(JSON.stringify(report));
    process.exitCode = report.status === 'healthy' ? 0 : 1;
  } else console.log('Apollo deployment command completed.');
} catch {
  console.error('Apollo deployment command unavailable.');
  process.exitCode = 1;
}
