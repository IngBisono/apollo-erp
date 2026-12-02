import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { startRuntimeChildrenWithRecoveryScope, retireRuntimeChildrenWithRecoveryScope }
  from '../../../scripts/platform/lifecycle/recovery-scope.mjs';

const request = Object.freeze({ descriptorFile: '/private/synthetic/deployment.json',
  operation_id: 'synthetic-operation', restore_run_id: null });
const scope = (events, { failLiveAt = 0, failStartAt = 0 } = {}) => {
  let liveCalls = 0; let startCalls = 0;
  return Object.freeze({
    requireLive: async () => {
      events.push('live'); liveCalls++;
      if (failLiveAt === liveCalls) throw new Error('private live guard failure');
    },
    requireStartAuthorized: async () => {
      events.push('start-authorized'); startCalls++;
      if (failStartAt === startCalls) throw new Error('private start guard failure');
    },
  });
};

function bridgeFor(events, lifecycleScope, { skip = false, failAfterWork = false } = {}) {
  return async (descriptor, work) => {
    events.push(`boundary:${descriptor.action}`);
    assert.equal(descriptor.descriptorFile, request.descriptorFile);
    assert.equal(descriptor.operation_id, request.operation_id);
    assert.equal(descriptor.restore_run_id, request.restore_run_id);
    if (skip) return undefined;
    const result = await work(lifecycleScope);
    if (failAfterWork) throw new Error('private boundary failure');
    return result;
  };
}

function actuator(events, label, { fail = false } = {}) {
  return async () => {
    events.push(`start:${label}`);
    if (fail) throw new Error('private actuator failure');
    return Object.freeze({ stop: async () => { events.push(`stop:${label}`); } });
  };
}

test('start checks live scope and start permission immediately before each actuator', async () => {
  const events = []; const lifecycleScope = scope(events);
  const runtime = await startRuntimeChildrenWithRecoveryScope(bridgeFor(events, lifecycleScope), request,
    actuator(events, 'http'), actuator(events, 'worker'));
  assert.deepEqual(events, [
    'boundary:start', 'live', 'start-authorized', 'start:http',
    'live', 'start-authorized', 'start:worker',
  ]);
  assert.equal(typeof runtime.stop, 'function');
});

test('start fails closed when scope is rejected or the bridge reaches EOF without invoking work', async () => {
  for (const options of [{ failStartAt: 1 }, { skip: true }]) {
    const events = []; const lifecycleScope = scope(events, options);
    await assert.rejects(startRuntimeChildrenWithRecoveryScope(bridgeFor(events, lifecycleScope, options), request,
      actuator(events, 'http'), actuator(events, 'worker')), { code: 'deployment_failed' });
    assert.equal(events.some(event => event.startsWith('start:')), false);
  }
});

test('an aborted start boundary cannot begin either actuator', async () => {
  const events = []; const cancellation = new AbortController(); cancellation.abort();
  const boundary = async (_request, _work, signal) => {
    assert.equal(signal.aborted, true);
    throw new Error('private aborted boundary');
  };
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(boundary, request,
    actuator(events, 'http'), actuator(events, 'worker'), cancellation.signal), { code: 'deployment_cancelled' });
  assert.deepEqual(events, []);
});

test('denial before the second actuator retires the first owned child before failing', async () => {
  const events = []; const lifecycleScope = scope(events, { failStartAt: 2 });
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(bridgeFor(events, lifecycleScope), request,
    actuator(events, 'http'), actuator(events, 'worker')), { code: 'deployment_failed' });
  assert.deepEqual(events.slice(-3), ['live', 'start-authorized', 'stop:http']);
});

test('a bridge failure after startup awaits owned-child retirement and does not return a runtime', async () => {
  const events = []; const lifecycleScope = scope(events);
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(
    bridgeFor(events, lifecycleScope, { failAfterWork: true }), request,
    actuator(events, 'http'), actuator(events, 'worker')), { code: 'deployment_failed' });
  assert.deepEqual(events.slice(-2), ['stop:http', 'stop:worker']);
});

test('an early bridge rejection aborts pending HTTP startup before the worker actuator', async () => {
  const events = []; const lifecycleScope = scope(events); let httpStarted;
  const httpStartCalled = new Promise(resolve => { httpStarted = resolve; });
  const boundary = async (_request, work) => {
    void work(lifecycleScope);
    await httpStartCalled;
    throw new Error('private early bridge rejection');
  };
  const startHttp = async signal => {
    events.push('start:http'); httpStarted();
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      events.push('stop:http'); reject(new Error('private HTTP startup cancelled'));
    }, { once: true }));
  };
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(boundary, request,
    startHttp, actuator(events, 'worker')), { code: 'deployment_failed' });
  assert.equal(events.includes('start:worker'), false);
  assert.equal(events.at(-1), 'stop:http');
});

test('early bridge rejection or invalid resolution latches abort before an in-flight scope check can start worker', async () => {
  for (const outcome of ['reject', 'invalid-resolution']) {
    const events = []; let releaseWorkerCheck; let workerCheckEntered;
    const workerCheckPending = new Promise(resolve => { releaseWorkerCheck = resolve; });
    const workerCheckStarted = new Promise(resolve => { workerCheckEntered = resolve; });
    let authorizationChecks = 0; let boundarySignal; let httpSignal;
    const lifecycleScope = {
      requireLive: async () => { events.push('live'); },
      requireStartAuthorized: async () => {
        authorizationChecks++;
        events.push(`authorize:${authorizationChecks}`);
        if (authorizationChecks === 2) {
          workerCheckEntered();
          await workerCheckPending;
        }
      },
    };
    const boundary = async (_request, work, signal) => {
      boundarySignal = signal;
      void work(lifecycleScope);
      await workerCheckStarted;
      if (outcome === 'reject') throw new Error('private early bridge rejection');
      return undefined;
    };
    const startHttp = async signal => {
      httpSignal = signal;
      events.push('start:http');
      return { stop: async () => { events.push('stop:http'); } };
    };
    const start = startRuntimeChildrenWithRecoveryScope(boundary, request,
      startHttp, actuator(events, 'worker'));
    const rejection = assert.rejects(start, { code: 'deployment_failed' });

    await workerCheckStarted;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(boundarySignal.aborted, true, `${outcome} must latch local cancellation`);
    assert.equal(httpSignal, boundarySignal, 'actuators and boundary share the local cancellation signal');
    assert.equal(events.includes('start:worker'), false, `${outcome} must prevent worker start`);

    releaseWorkerCheck();
    await rejection;
    assert.equal(events.includes('start:worker'), false, `${outcome} must not start worker after the check resolves`);
    assert.equal(events.at(-1), 'stop:http', 'the already-owned HTTP child must be retired');
  }
});

test('retirement waits for owned child close, never asks for start permission, and is idempotent', async () => {
  const events = []; let close;
  const closed = new Promise(resolve => { close = resolve; });
  let stops = 0;
  const runtime = { stop: async () => { stops++; events.push('stop-request'); await closed; events.push('child-close'); } };
  let settled = false;
  const retirement = retireRuntimeChildrenWithRecoveryScope(bridgeFor(events, scope(events)), request, runtime)
    .then(() => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  assert.deepEqual(events, ['boundary:retire', 'stop-request', 'live']);
  close(); await retirement;
  assert.equal(settled, true); assert.equal(stops, 1);
  assert.equal(events.includes('start-authorized'), false);
});

test('retirement continues after guard loss and reports uncertainty only after child close', async () => {
  const events = []; let close;
  const closed = new Promise(resolve => { close = resolve; });
  const runtime = { stop: async () => { events.push('stop-request'); await closed; events.push('child-close'); } };
  const boundary = bridgeFor(events, scope(events, { failLiveAt: 1 }));
  let settled = false;
  const retirement = retireRuntimeChildrenWithRecoveryScope(boundary, request, runtime)
    .catch(error => { settled = true; assert.equal(error.code, 'deployment_stop_failed'); });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false); assert.ok(events.includes('stop-request'));
  close(); await retirement;
  assert.equal(settled, true); assert.equal(events.at(-1), 'child-close');
});

test('abort after retirement begins cannot cancel cleanup of an owned child', async () => {
  const events = []; const cancellation = new AbortController(); let close;
  const closed = new Promise(resolve => { close = resolve; });
  const runtime = { stop: async () => { events.push('stop-request'); await closed; events.push('child-close'); } };
  const boundary = async (_request, work, signal) => Promise.race([
    work(scope(events)), new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
  ]);
  let settled = false;
  const retirement = retireRuntimeChildrenWithRecoveryScope(boundary, request, runtime, cancellation.signal)
    .catch(error => { settled = true; assert.equal(error.code, 'deployment_stop_failed'); });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['stop-request', 'live']);
  cancellation.abort(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  close(); await retirement;
  assert.equal(settled, true); assert.equal(events.at(-1), 'child-close');
});

test('retirement still attempts cleanup on bridge rejection, EOF, or abort before callback', async () => {
  const boundaries = [
    async () => { throw new Error('private bridge rejection'); },
    async () => undefined,
  ];
  const cancellation = new AbortController(); cancellation.abort();
  boundaries.push(async (_request, _work, signal) => {
    assert.equal(signal.aborted, true);
    throw new Error('private aborted bridge');
  });
  for (const boundary of boundaries) {
    const events = []; let stops = 0;
    await assert.rejects(retireRuntimeChildrenWithRecoveryScope(boundary, request,
      { stop: async () => { stops++; events.push('stop'); } }, cancellation.signal), { code: 'deployment_stop_failed' });
    assert.equal(stops, 1); assert.deepEqual(events, ['stop']);
  }
});

test('request identity alone cannot bypass an uninvoked lifecycle boundary', async () => {
  const events = [];
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(bridgeFor(events, scope(events), { skip: true }), request,
    actuator(events, 'http'), actuator(events, 'worker')), { code: 'deployment_failed' });
  assert.deepEqual(events, ['boundary:start']);
});

test('PR138 P1: bridge rejection cancels either pending worker guard and waits for HTTP cleanup', async () => {
  for (const guard of ['requireLive', 'requireStartAuthorized']) {
    const pendingGuard = Promise.withResolvers();
    const guardEntered = Promise.withResolvers();
    const httpClosed = Promise.withResolvers();
    let calls = 0;
    const lifecycleScope = {
      ...scope([]),
      [guard]: async () => {
        if (++calls === 2) {
          guardEntered.resolve();
          await pendingGuard.promise;
        }
      },
    };
    const events = [];
    const boundary = async (_request, work) => {
      void work(lifecycleScope);
      await guardEntered.promise;
      throw new Error('private bridge rejection');
    };
    const startHttp = async () => ({ stop: async () => {
      events.push('stop:http');
      await httpClosed.promise;
      events.push('close:http');
    } });
    const start = startRuntimeChildrenWithRecoveryScope(boundary, request, startHttp, actuator(events, 'worker'));
    let settled = false;
    const rejection = assert.rejects(start, { code: 'deployment_failed' }).then(() => { settled = true; });
    try {
      await guardEntered.promise;
      await nextTurn();
      assert.deepEqual(events, ['stop:http'], guard);
      assert.equal(settled, false);
      httpClosed.resolve();
      await nextTurn();
      assert.equal(settled, true, guard);
      assert.deepEqual(events, ['stop:http', 'close:http']);
    } finally {
      httpClosed.resolve();
      pendingGuard.resolve();
      await rejection;
    }
  }
});

test('PR138 P2: partial startup stop failure takes precedence over an invalid or rejected bridge', async () => {
  for (const outcome of ['reject', 'invalid-resolution', 'cancel']) {
    const cancellation = new AbortController();
    const workerEntered = Promise.withResolvers();
    const events = [];
    const boundary = async (_request, work) => {
      void work(scope(events));
      await workerEntered.promise;
      if (outcome === 'cancel') cancellation.abort();
      if (outcome === 'reject') throw new Error('private bridge rejection');
      return undefined;
    };
    const startHttp = async () => ({ stop: async () => {
      events.push('stop:http');
      throw new Error('private HTTP stop failure');
    } });
    const startWorker = async signal => {
      const aborted = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      workerEntered.resolve();
      await aborted;
      signal.throwIfAborted();
    };
    await assert.rejects(startRuntimeChildrenWithRecoveryScope(boundary, request, startHttp, startWorker,
      cancellation.signal), { code: 'deployment_stop_failed', stack: undefined });
    assert.equal(events.at(-1), 'stop:http');
  }
});

test('PR138 P3: detached retirement cannot report bridge success while the live guard is pending', async () => {
  const live = Promise.withResolvers();
  const liveEntered = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const events = [];
  const boundary = async (_request, work) => {
    void work({ requireLive: () => {
      liveEntered.resolve();
      return live.promise;
    } });
    await liveEntered.promise;
    return true;
  };
  const runtime = { stop: async () => {
    events.push('stop');
    await closed.promise;
    events.push('close');
  } };
  const outcome = retireRuntimeChildrenWithRecoveryScope(boundary, request, runtime)
    .then(() => 'resolved', error => error);
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, 1000, 'timeout'); });
  try {
    await nextTurn();
    assert.deepEqual(events, ['stop']);
    // Cleanup finishes while the live guard is still pending.
    closed.resolve();
    const result = await Promise.race([outcome, timeout]);
    assert.notEqual(result, 'timeout', 'retirement hung on the pending live guard');
    assert.equal(result?.code, 'deployment_stop_failed');
    assert.deepEqual(events, ['stop', 'close']);
  } finally {
    clearTimeout(timer);
    closed.resolve();
    live.reject(new Error('private live guard teardown'));
    await outcome;
  }
});

test('PR138 P4: detached startup failure is observed while the bridge is pending', async () => {
  const guardEntered = Promise.withResolvers();
  const events = [];
  const boundary = async (_request, work) => {
    void work({ ...scope(events), requireLive: async () => {
      guardEntered.resolve();
      throw new Error('private live guard failure');
    } });
    await guardEntered.promise;
    await nextTurn();
    return undefined;
  };
  await assert.rejects(startRuntimeChildrenWithRecoveryScope(boundary, request,
    actuator(events, 'http'), actuator(events, 'worker')), { code: 'deployment_failed' });
  assert.deepEqual(events, []);
});
