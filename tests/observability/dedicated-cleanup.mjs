const failure = () => {
  const error = new Error('Dedicated observation cleanup could not be verified.');
  error.code = 'dedicated_cleanup_failed'; error.stack = undefined;
  throw Object.freeze(error);
};

// Trusted fixture callbacks only. Failed restoration must not bypass teardown,
// and unverified process closure must never authorize removal of its resources.
export async function cleanupDedicatedFixture({ restore, stopSupervisor, stopObserver,
  stopDeployment, confirmClosed, closeMail, closeDatabase, removeRuntime }) {
  let failed = false;
  for (const restoreStep of restore) {
    try { await restoreStep(); } catch { failed = true; }
  }
  try { await stopSupervisor(); } catch { failed = true; }
  let retired = true;
  for (const retireStep of [stopObserver, stopDeployment, confirmClosed]) {
    try { await retireStep(); } catch { retired = false; }
  }
  if (!retired) failure();
  let disposed = true;
  for (const disposeStep of [closeMail, closeDatabase]) {
    try { await disposeStep(); } catch { disposed = false; }
  }
  if (!disposed) failure();
  try { await removeRuntime(); } catch { failure(); }
  if (failed) failure();
}
