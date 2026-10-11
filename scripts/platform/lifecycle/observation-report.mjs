import { parseObservationReport as decodeObservationReport } from '../../observability/report.mjs';
import { lifecycleFailure } from './release.mjs';

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

export function parseObservationReport(output, exitStatus) {
  try {
    if (typeof output !== 'string' || Buffer.byteLength(output) > 300000 || ![0, 1].includes(exitStatus)) lifecycleFailure();
    const report = decodeObservationReport(output);
    if ((report.status === 'healthy') !== (exitStatus === 0)) lifecycleFailure();
    return freeze(report);
  } catch { lifecycleFailure('observation_invalid'); }
}
