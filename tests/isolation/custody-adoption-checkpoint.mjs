import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, chownSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pin, root } from '../../scripts/core/runtime.mjs';

export function verifyAdoptionCheckpoint({ inst, fx, ctlOk, ctlRejects, binary: adapter, controlFile, sql, role }) {
  // The real adapter behind a recorder of the commands it receives. The wrapper is
  // owned by root like the adapter and passes the protocol and the lock descriptor through.
  // The trace holds the checkpoint bytes: a directory and a file for control only.
  const traceDirectory = mkdtempSync('/var/tmp/apollo-adoption-trace-');
  const traceFile = join(traceDirectory, 'commands');
  const binary = join(dirname(adapter), 'custody-adapter-trace');
  chownSync(traceDirectory, inst.control.uid, inst.control.gid);
  chmodSync(traceDirectory, 0o700);
  writeFileSync(traceFile, '', { mode: 0o600 });
  chownSync(traceFile, inst.control.uid, inst.control.gid);
  assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', traceFile).status, 1);
  writeFileSync(binary, `#!/bin/sh\n/usr/bin/tee -a ${traceFile} | exec ${adapter} "$@"\n`, { mode: 0o755 });
  chmodSync(binary, 0o755);
  // The bytes of a write carry no newline, so the next command can follow a closing brace.
  const commands = () => [...readFileSync(traceFile, 'latin1').matchAll(/(?:^|[\n}])(write|flush|sync|rename)\t([^\n]*)/g)]
    .map(([, command, rest]) => [command, ...rest.split('\t')]);
  const forget = () => writeFileSync(traceFile, '');
  const git = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
    '-C', inst.checkout, ...args);
  const coreDirectory = join(inst.checkout, 'apps/core');
  const coreGit = (...args) => fx.admin('/usr/sbin/runuser', '-u', inst.control.user, '--', '/usr/bin/git',
    '-C', coreDirectory, ...args);
  rmSync(coreDirectory, { recursive: true, force: true });
  cpSync(join(root, 'apps/core'), coreDirectory, { recursive: true });
  cpSync(join(root, 'patches/aureuserp'), join(inst.checkout, 'patches/aureuserp'), { recursive: true });
  fx.admin('/bin/chown', '-R', `${inst.control.uid}:${inst.control.gid}`,
    coreDirectory, join(inst.checkout, 'patches'), join(inst.checkout, 'scripts/platform/adoption'));
  git('init', '-q');
  // Use the copies of production scripts and modules that actually execute.
  git('add', 'scripts', 'modules', 'patches');
  git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test', 'commit', '-qm', 'Fixture release');
  const release = git('rev-parse', 'HEAD');
  const descriptor = readFileSync(inst.descriptorPath);
  const previousEnvironment = readFileSync(inst.environment);
  const environment = Buffer.concat([previousEnvironment, Buffer.from(`DB_PASSWORD=${randomUUID()}\n`)]);
  const source = join(inst.checkout, 'scripts/platform/adoption/checkpoint.mjs');
  const originalSource = readFileSync(source);
  const operationId = randomUUID();
  const evidence = join(inst.descriptor.custody_root, `adoption-checkpoint-${operationId}.json`);
  const staging = join(inst.descriptor.custody_root, `adoption-checkpoint-stage-${operationId}`);
  const marker = join('/var/lib/apollo', inst.descriptor.operator_id, 'admission-closed');
  const invoke = `
    const { regenerateCustodyCheckpoint } = await import(${JSON.stringify(source)});
    const { loadDeploymentDescriptor } = await import(${JSON.stringify(join(inst.checkout, 'scripts/platform/deployment-descriptor.mjs'))});
    return client.runUnderExclusion(d, (lock, retain) => {
      retain();
      return regenerateCustodyCheckpoint({
        layout: loadDeploymentDescriptor(${JSON.stringify(inst.descriptorPath)}), binary: ${JSON.stringify(binary)},
        controlFile: ${JSON.stringify(controlFile)}, operationId: ${JSON.stringify(operationId)}
      }, lock);
    }, { recoverOffline: true, keepClosed: true });
  `;
  const rejected = (description, absent = true) => {
    ctlRejects(inst, invoke, 'adoption_checkpoint_uncertain', description);
    if (absent) assert.ok(!existsSync(evidence));
    assert.ok(statSync(marker).size > 0);
  };
  try {
    writeFileSync(inst.descriptorPath, JSON.stringify({ ...inst.descriptor, release_sha: release }));
    writeFileSync(source, Buffer.concat([originalSource, Buffer.from('\n// Modified fixture source\n')]));
    try { rejected('Checkout fingerprint rejects a dirty release'); }
    finally { writeFileSync(source, originalSource); }
    writeFileSync(inst.environment, Buffer.concat([environment, Buffer.from('APP_DEBUG=true\n')]));
    try { rejected('Reject unsupported environment keys'); }
    finally { writeFileSync(inst.environment, environment); }
    sql(`ALTER ROLE ${role} LOGIN`);
    try { rejected('Runtime LOGIN prevents checkpoint regeneration'); }
    finally { sql(`ALTER ROLE ${role} NOLOGIN`); }
    const mutateBinding = installation => sql(`
      ALTER TABLE apollo_platform.installation_binding DISABLE TRIGGER immutable_installation_binding;
      UPDATE apollo_platform.installation_binding SET installation_id = '${installation}';
      ALTER TABLE apollo_platform.installation_binding ENABLE TRIGGER immutable_installation_binding;`);
    mutateBinding('00000000-0000-4000-8000-000000000000');
    try { rejected('Reject a mismatched SQL installation'); }
    finally {
      mutateBinding(inst.descriptor.installation_id);
    }
    const phpSentinel = join(traceDirectory, 'php-invoked');
    const autoload = join(coreDirectory, 'vendor/autoload.php');
    const originalAutoload = readFileSync(autoload, 'utf8');
    const composerJson = join(coreDirectory, 'composer.json');
    const originalComposer = readFileSync(composerJson, 'utf8');
    try {
      const instrumented = originalAutoload.replace('<?php',
        `<?php @file_put_contents(${JSON.stringify(phpSentinel)}, "ran\\n");`);
      assert.notEqual(instrumented, originalAutoload);
      writeFileSync(autoload, instrumented);
      chownSync(autoload, inst.control.uid, inst.control.gid);
      const assertNoPhp = () => {
        assert.ok(!existsSync(phpSentinel), 'Core composition check must reject before invoking PHP');
        assert.deepEqual(commands(), [], 'Core composition check must reject before opening custody session');
      };
      // 1) Core at another revision is rejected before PHP runs.
      forget();
      rmSync(phpSentinel, { force: true });
      coreGit('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
        'commit', '--allow-empty', '-qm', 'Wrong Core revision');
      try {
        rejected('Core at another revision is rejected before PHP');
        assertNoPhp();
      } finally {
        coreGit('reset', '--soft', pin);
      }
      // 2) Core with unapproved composition changes is rejected before PHP runs.
      forget();
      rmSync(phpSentinel, { force: true });
      writeFileSync(composerJson, `${originalComposer}\n`);
      chownSync(composerJson, inst.control.uid, inst.control.gid);
      try {
        rejected('Unapproved Core composition change is rejected before PHP');
        assertNoPhp();
      } finally {
        writeFileSync(composerJson, originalComposer);
        chownSync(composerJson, inst.control.uid, inst.control.gid);
      }
      // Temporary mutation: removing the Core composition check lets both reach PHP and succeed.
      const mutated = originalSource.toString('utf8')
        .replace('    assertCheckout();\n    assertCoreComposition();\n', '');
      assert.notEqual(mutated, originalSource.toString('utf8'));
      try {
        writeFileSync(source, mutated);
        git('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
          'commit', '-am', 'Temporary mutation without Core check');
        const mutatedRelease = git('rev-parse', 'HEAD');
        writeFileSync(inst.descriptorPath, JSON.stringify({ ...inst.descriptor, release_sha: mutatedRelease }));
        coreGit('-c', 'user.name=Apollo fixture', '-c', 'user.email=apollo@example.test',
          'commit', '--allow-empty', '-qm', 'Wrong Core revision');
        rmSync(phpSentinel, { force: true });
        assert.equal(ctlOk(inst, invoke).status, 'checkpoint-regenerated-offline');
        assert.ok(existsSync(phpSentinel), 'Mutation must reach PHP for wrong Core revision');
        rmSync(evidence, { force: true });
        coreGit('reset', '--soft', pin);
        writeFileSync(composerJson, `${originalComposer}\n`);
        chownSync(composerJson, inst.control.uid, inst.control.gid);
        rmSync(phpSentinel, { force: true });
        assert.equal(ctlOk(inst, invoke).status, 'checkpoint-regenerated-offline');
        assert.ok(existsSync(phpSentinel), 'Mutation must reach PHP for unapproved Core change');
        rmSync(evidence, { force: true });
      } finally {
        coreGit('reset', '--soft', pin);
        writeFileSync(composerJson, originalComposer);
        chownSync(composerJson, inst.control.uid, inst.control.gid);
        git('reset', '--hard', release);
        writeFileSync(inst.descriptorPath, JSON.stringify({ ...inst.descriptor, release_sha: release }));
        rmSync(evidence, { force: true });
        rmSync(phpSentinel, { force: true });
      }
    } finally {
      writeFileSync(autoload, originalAutoload);
      chownSync(autoload, inst.control.uid, inst.control.gid);
    }
    const answer = { status: 'checkpoint-regenerated-offline', operation_id: operationId };
    const stageName = `adoption-checkpoint-stage-${operationId}`;
    const finalName = `adoption-checkpoint-${operationId}.json`;
    // The custody root is the first anchor of the session, so its directory ID is 0.
    const flushed = (trace, name, inode) => trace.findIndex(([command, parent, entry, observed]) =>
      command === 'flush' && parent === '0' && entry === name && observed === String(inode));
    forget();
    assert.deepEqual(ctlOk(inst, invoke), answer);
    {
      const trace = commands();
      const written = trace.findIndex(([command, , name]) => command === 'write' && name === stageName);
      const renamed = trace.findIndex(([command, , name, , , target]) =>
        command === 'rename' && name === stageName && target === finalName);
      const flush = flushed(trace, stageName, statSync(evidence, { bigint: true }).ino);
      assert.ok(written >= 0 && flush > written && renamed > flush,
        'A new checkpoint is flushed between its write and its rename: ' + JSON.stringify(trace));
    }
    const saved = readFileSync(evidence);
    const checkpoint = JSON.parse(saved);
    assert.equal(checkpoint.descriptor.release_sha, release);
    assert.equal(checkpoint.binding.runtime_role, role);
    assert.equal(checkpoint.binding.installation_id, inst.descriptor.installation_id);
    assert.equal(checkpoint.environment_fingerprint, createHash('sha256').update(environment).digest('hex'));
    assert.match(checkpoint.source_fingerprint, /^[a-f0-9]{64}$/);
    const before = statSync(evidence, { bigint: true });
    assert.equal(before.mode & 0o7777n, 0o600n);
    assert.equal(before.uid, BigInt(inst.control.uid));
    assert.equal(fx.as(inst.runtime, '/usr/bin/test', '-r', evidence).status, 1);
    // The checkpoint is already at its final name, perhaps because the process
    // died before the rename was flushed: the retry flushes the file and its directory.
    forget();
    assert.deepEqual(ctlOk(inst, invoke), answer);
    {
      const trace = commands();
      const flush = flushed(trace, finalName, before.ino);
      assert.ok(flush >= 0 && trace.findIndex(([command, parent], index) => command === 'sync' && parent === '0' && index > flush) > flush,
        'A published checkpoint is flushed with its directory before recovery is reported: ' + JSON.stringify(trace));
      assert.ok(!trace.some(([command]) => command === 'write' || command === 'rename'), JSON.stringify(trace));
    }
    assert.equal(statSync(evidence, { bigint: true }).ino, before.ino);
    const storageBefore = statSync(inst.storage, { bigint: true }).ino;
    renameSync(evidence, staging);
    writeFileSync(staging, '{bad');
    try {
      rejected('Refuse a non-prefix checkpoint left in staging');
      assert.equal(readFileSync(staging, 'utf8'), '{bad');
    } finally { writeFileSync(staging, saved); }
    for (const prefix of [Buffer.alloc(0), Buffer.from('{'), saved.subarray(0, 17)]) {
      writeFileSync(staging, prefix);
      forget();
      assert.deepEqual(ctlOk(inst, invoke), answer);
      assert.equal(statSync(inst.storage, { bigint: true }).ino, storageBefore);
      assert.deepEqual(readFileSync(evidence), saved);
      assert.ok(!existsSync(staging));
      renameSync(evidence, staging);
    }
    writeFileSync(staging, saved);
    // A complete record staged before the interruption is flushed before its rename.
    forget();
    assert.deepEqual(ctlOk(inst, invoke), answer);
    {
      const trace = commands();
      const flush = flushed(trace, stageName, before.ino);
      const renamed = trace.findIndex(([command, , name, , , target]) =>
        command === 'rename' && name === stageName && target === finalName);
      assert.ok(flush >= 0 && renamed > flush && !trace.some(([command]) => command === 'write'),
        'A staged checkpoint is flushed before its rename: ' + JSON.stringify(trace));
    }
    assert.equal(statSync(evidence, { bigint: true }).ino, before.ino);
    assert.ok(!existsSync(staging));
    const modified = Buffer.from(JSON.stringify({ ...checkpoint, environment_fingerprint: 'f'.repeat(64) }));
    writeFileSync(evidence, modified);
    try {
      rejected('Refuse a changed record under the same operation ID', false);
      assert.deepEqual(readFileSync(evidence), modified);
    } finally { writeFileSync(evidence, saved); }
    assert.deepEqual(ctlOk(inst, invoke), answer);
    console.log('Apollo adoption checkpoint verified');
  } finally {
    writeFileSync(inst.descriptorPath, descriptor);
    writeFileSync(inst.environment, previousEnvironment);
    ctlOk(inst, 'return underLock(lock => admission.openAdmission(d, lock));');
    rmSync(evidence, { force: true });
    rmSync(staging, { force: true });
    rmSync(traceDirectory, { recursive: true, force: true });
    rmSync(binary, { force: true });
  }
}
