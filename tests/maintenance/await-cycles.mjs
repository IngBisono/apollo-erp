export async function awaitMaintenanceCycles(maintenance, ready, timeoutMs = 40000) {
  let deadline;
  try {
    await Promise.race([ready, maintenance.stopped.then(() => {
      throw new Error('Maintenance stopped before the required cycles.');
    }), new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('Maintenance cycles exceeded the test deadline.')), timeoutMs);
    })]);
  } finally {
    clearTimeout(deadline);
    await maintenance.stop();
  }
}
