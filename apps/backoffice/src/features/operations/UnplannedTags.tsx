import type { OperationService } from "../../api/operations-api";
import { es } from "../../i18n/es";
import { formatOperationOrigin } from "./unplanned-helpers";

/** Says in words where an unplanned service came from and how its regularization is going. */
export function UnplannedTags({ service }: { service: OperationService }) {
  if (service.type !== "transfer" || !service.unplanned) return null;
  const copy = es.operations.unplanned;
  return (
    <>
      <span className="badge">{formatOperationOrigin(service)}</span>
      <span className="help">
        {copy.statusText(copy.statuses[service.unplanned.regularization.status])}
      </span>
    </>
  );
}
