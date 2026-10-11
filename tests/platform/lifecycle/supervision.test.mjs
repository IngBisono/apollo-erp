import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { superviseDeployment } from '../../../scripts/platform/lifecycle/supervision.mjs';

function fixture({ stopFails = false } = {}) {
  let httpExit; let workerExit; let stops = 0;
  const server = { exited: new Promise(resolve => { httpExit = resolve; }) };
  const worker = { exited: new Promise(resolve => { workerExit = resolve; }) };
  const signals = new EventEmitter();
  const deployment = { server, worker, stop: async () => {
    stops++; httpExit({ code: 0 }); workerExit({ code: 0 });
    if (stopFails) throw new Error('SYNTHETIC-PRIVATE-TEARDOWN');
  } };
  return { deployment, signals, httpExit, workerExit, stops: () => stops };
}

for (const child of ['httpExit', 'workerExit']) {
  for (const code of [0, 1]) test(`unexpected ${child} code ${code} stops the deployment and rejects`, async () => {
    const f = fixture(); const waiting = superviseDeployment(f.deployment, f.signals);
    f[child]({ code });
    await assert.rejects(waiting, { code: 'child_exited' });
    assert.equal(f.stops(), 1);
    assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) test(`owned ${signal} teardown succeeds without treating child exits as crashes`, async () => {
  const f = fixture(); const waiting = superviseDeployment(f.deployment, f.signals);
  f.signals.emit(signal); f.signals.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
  await waiting;
  assert.equal(f.stops(), 1);
  assert.equal(f.signals.listenerCount('SIGINT') + f.signals.listenerCount('SIGTERM'), 0);
});
test('teardown failure never prints a private error or becomes success', async () => {
  const f = fixture({ stopFails: true }); const waiting = superviseDeployment(f.deployment, f.signals);
  f.signals.emit('SIGTERM');
  await assert.rejects(waiting, error => {
    assert.equal(error.code, 'deployment_stop_failed');
    assert.equal(error.stack, undefined); assert.doesNotMatch(error.message, /SYNTHETIC/); return true;
  });
  assert.equal(f.stops(), 1);
});
