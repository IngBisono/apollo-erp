// Strict consumer for the HTTP integration fixture, not an authorization boundary.
export function sessionDiagnostic(line) {
  const fail = () => { throw new Error('Unsupported HTTP producer diagnostic'); };
  if (typeof line !== 'string' || Buffer.byteLength(line) > 1024) fail();
  let record;
  try { record = JSON.parse(line); } catch { fail(); }
  if (!record || typeof record !== 'object' || Array.isArray(record)) fail();
  const exception = record.event === 'exception.reported';
  const keys = ['schema_version', 'timestamp', 'event', 'level', 'trace_id', 'entry_point',
    exception ? 'failure_category' : 'outcome'];
  if (Object.keys(record).length !== keys.length || keys.some(key => !Object.hasOwn(record, key)) ||
      record.schema_version !== 2 || record.entry_point !== 'api' ||
      typeof record.trace_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(record.trace_id) ||
      typeof record.timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(record.timestamp) ||
      !Number.isFinite(Date.parse(record.timestamp)) ||
      new Date(record.timestamp).toISOString() !== record.timestamp.replace('Z', '.000Z') ||
      Math.abs(Date.now() - Date.parse(record.timestamp)) > 60000) fail();
  if (exception) {
    if (record.level !== 'error' || !['database', 'transport', 'runtime', 'application'].includes(record.failure_category)) fail();
  } else if (record.event !== 'api.completed' || !['success', 'failed'].includes(record.outcome) ||
      record.level !== (record.outcome === 'success' ? 'info' : 'error')) fail();
  return record;
}
