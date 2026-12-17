const ROUTES = new Set(['session_show', 'session_login', 'session_logout', 'session_revoke',
  'mfa_enroll', 'mfa_confirm', 'password_request', 'password_reset', 'identity_show',
  'identity_context', 'identity_area', 'membership_create', 'membership_directory',
  'membership_history', 'membership_revise', 'user_invite', 'security_events', 'catalog', 'other', 'queue']);
const BUCKETS = ['50', '100', '250', '500', '1000', '2500', '5000'];
const fail = () => { throw new Error('Invalid private observation record.'); };
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail();
}
function count(value) { if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000) fail(); }
export function validateObservationReport(record) {
  exact(record, ['schema_version', 'event', 'trace_id', 'entry_point', 'status', 'metrics', 'transition']);
  if (record.schema_version !== 1 || record.event !== 'observation.health' ||
      typeof record.trace_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(record.trace_id) ||
      record.entry_point !== 'cli' || !['healthy', 'degraded'].includes(record.status)) fail();
  const emptyTransition = Array.isArray(record.transition) && record.transition.length === 0;
  if (record.status === 'degraded') {
    if (record.metrics !== null || !emptyTransition) fail();
    return record;
  }
  validateMetrics(record.metrics);
  if (!emptyTransition) {
    exact(record.transition, ['event', 'state', 'severity', 'runbook']);
    const transition = record.transition;
    if (transition.event !== 'observation.alert' || !['incident', 'recovered'].includes(transition.state) ||
        transition.severity !== 'page' || transition.runbook !== 'apollo-red' ||
        record.metrics.alert_active !== (transition.state === 'incident')) fail();
    const last = record.metrics.alerts.at(-1);
    if (!last || last.event !== transition.event || last.state !== transition.state ||
        last.severity !== transition.severity || last.runbook !== transition.runbook) fail();
  }
  return record;
}
export function parseObservationReport(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 307200) fail();
  const line = raw.trim();
  if (!line || /[\r\n]/.test(line)) fail();
  let record;
  try { record = JSON.parse(line); } catch { fail(); }
  return validateObservationReport(record);
}
export function validateMetrics(state) {
  exact(state, ['schema_version', 'minutes', 'alert_active', 'alerts']);
  if (state.schema_version !== 1 || typeof state.alert_active !== 'boolean' || !Array.isArray(state.alerts) || state.alerts.length > 32) fail();
  // PHP encodes its empty map as []; populated minute maps are objects.
  if (!state.minutes || typeof state.minutes !== 'object' ||
      (Array.isArray(state.minutes) && state.minutes.length !== 0) || Object.keys(state.minutes).length > 60) fail();
  for (const [minute, routes] of Object.entries(state.minutes)) {
    if (!/^(0|[1-9][0-9]{0,11})$/.test(minute) || Number(minute) > Math.floor(Date.now() / 60000) ||
        !routes || typeof routes !== 'object' || Array.isArray(routes) || Object.keys(routes).length === 0 || Object.keys(routes).length > ROUTES.size) fail();
    for (const [route, sample] of Object.entries(routes)) {
      if (!ROUTES.has(route)) fail();
      exact(sample, ['requests', 'errors', 'histogram', 'over_5000']);
      exact(sample.histogram, BUCKETS);
      [sample.requests, sample.errors, sample.over_5000, ...Object.values(sample.histogram)].forEach(count);
      if (sample.errors > sample.requests || sample.over_5000 > sample.requests) fail();
      let previous = 0;
      for (const bucket of BUCKETS) {
        if (sample.histogram[bucket] < previous || sample.histogram[bucket] > sample.requests) fail();
        previous = sample.histogram[bucket];
      }
      if (sample.histogram['5000'] + sample.over_5000 !== sample.requests) fail();
    }
  }
  for (const alert of state.alerts) {
    exact(alert, ['event', 'state', 'severity', 'runbook', 'timestamp']);
    if (alert.event !== 'observation.alert' || !['incident', 'recovered'].includes(alert.state) ||
        alert.severity !== 'page' || alert.runbook !== 'apollo-red' ||
        typeof alert.timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(alert.timestamp) ||
        !Number.isFinite(Date.parse(alert.timestamp)) || new Date(alert.timestamp).toISOString() !== alert.timestamp.replace('Z', '.000Z')) fail();
  }
  if (state.alerts.length && state.alert_active !== (state.alerts.at(-1).state === 'incident')) fail();
  return state;
}
export function summarizeMetrics(state, now = Date.now()) {
  validateMetrics(state);
  if (!Number.isFinite(now)) fail();
  const minute = Math.floor(now / 60_000);
  let requests = 0; let errors = 0; const histogram = Object.fromEntries(BUCKETS.map(key => [key, 0]));
  for (const [key, routes] of Object.entries(state.minutes)) {
    if (Number(key) < minute - 4 || Number(key) > minute) continue;
    for (const sample of Object.values(routes)) {
      requests += sample.requests; errors += sample.errors;
      for (const bucket of BUCKETS) histogram[bucket] += sample.histogram[bucket];
    }
  }
  const quantile = fraction => requests === 0 ? null :
    BUCKETS.find(bucket => histogram[bucket] >= Math.ceil(requests * fraction)) ?? '>5000';
  return { requests, errors, requests_per_second: requests / 300,
    error_fraction: requests === 0 ? 0 : errors / requests,
    p50_ms_upper_bound: quantile(0.5), p95_ms_upper_bound: quantile(0.95), p99_ms_upper_bound: quantile(0.99),
    alert_active: state.alert_active };
}
