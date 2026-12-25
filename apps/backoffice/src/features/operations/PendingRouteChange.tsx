import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService, OperationsApi } from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { findPendingRouteChangeEvent, formatOperationChangedFields } from "./operations-helpers";

/** What the reservation changed since the assignment was last decided, or why it cannot be told. */
export function PendingRouteChange({
  operationsApi,
  membership,
  service,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  service: OperationService;
}) {
  const eventsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "events", service.id, 1),
    queryFn: ({ signal }) => operationsApi.getServiceEvents(membership, service.id, 1, signal),
  });

  // A newer revision of the service may carry changes that the loaded history does not have.
  const { refetch } = eventsQuery;
  const readRevision = useRef(service.revision);
  useEffect(() => {
    if (readRevision.current === service.revision) return;
    readRevision.current = service.revision;
    void refetch();
  }, [service.revision, refetch]);

  if (eventsQuery.isError) {
    return (
      <>
        <p>{es.operations.routeChangedHistoryError}</p>
        <Button pending={eventsQuery.isFetching} onClick={() => void refetch()}>
          {es.catalog.actions.retry}
        </Button>
      </>
    );
  }

  const change = findPendingRouteChangeEvent(eventsQuery.data?.data, eventsQuery.data?.has_more);
  if (!change) {
    return (
      <p>
        {eventsQuery.isFetching
          ? es.operations.routeChangedHistoryLoading
          : es.operations.routeChangedHistorySilent}
      </p>
    );
  }

  const summary = formatOperationChangedFields(change.changed_fields, service.type);
  return (
    <>
      <p className="state-title">
        {change.complete
          ? summary
          : change.changed_fields.length > 0
            ? es.operations.routeChangedPartialSummary(summary)
            : es.operations.routeChangedPartialEmpty}
      </p>
      {!change.complete && <p>{es.operations.routeChangedPartialNotice}</p>}
      {change.changed_fields.includes("supplier") && (
        <p>{es.operations.routeChangedSupplierNotice}</p>
      )}
    </>
  );
}
