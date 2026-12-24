import { useQueries } from "@tanstack/react-query";
import type { CatalogApi } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import type { ExcursionReservation, Reservation } from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import type { useExcursionReservation } from "./excursion-reservation";
import {
  type ExcursionDraft,
  formatExcursionRateLabel,
  formatExcursionUnits,
  formatReservationRouteTotal,
} from "./reservation-helpers";

export function useExcursionConflict({
  server,
  existing,
  draft,
  model,
  catalogApi,
  partiesApi,
  membership,
}: {
  server: Reservation | null;
  existing?: ExcursionReservation;
  draft: ExcursionDraft;
  model: ReturnType<typeof useExcursionReservation>;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
}) {
  const saved = server?.type === "excursion" ? server.excursion : null;
  const lodgingIds = saved
    ? [...new Set([saved.lodging_id, draft.lodging_id].filter(Boolean))]
    : [];
  const supplierIds =
    saved && model.canReadSuppliers
      ? [...new Set([saved.supplier_id, model.supplier].filter(Boolean))]
      : [];
  const lodging = useQueries({
    queries: lodgingIds.map((id) => ({
      queryKey: scopedQueryKey(membership, "catalog", "place-detail", id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        catalogApi.getPlace(membership, id ?? "", signal),
    })),
  });
  const suppliers = useQueries({
    queries: supplierIds.map((id) => ({
      queryKey: scopedQueryKey(membership, "parties", "supplier-detail", id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        partiesApi.getSupplier(membership, id ?? "", signal),
    })),
  });
  const unavailable = es.reservations.unavailableLabel;
  const empty = es.catalog.history.valueEmpty;
  const copy = es.reservations.excursion;
  function resolvePlaceName(id: string) {
    return lodging[lodgingIds.indexOf(id)]?.data?.name ?? unavailable;
  }
  function supplierName(id: string) {
    return (
      model.suppliers.find((item) => item.id === id)?.name ??
      suppliers[supplierIds.indexOf(id)]?.data?.name ??
      unavailable
    );
  }
  const shift = model.availability.data?.shifts.find((item) => item.id === draft.shift_id);
  const recalculated = model.pickupDeferred ? copy.recalculated : empty;
  const { pricing } = model;
  const kept = pricing.keep ? existing?.excursion : undefined;
  const draftRate = pricing.keep ? kept?.rate : pricing.selected;
  const draftTotal = pricing.keep ? kept : pricing.quote;
  const pendingOrEmpty =
    pricing.pendingConfirmed || kept?.rate_status === "pending"
      ? es.reservations.pricing.ratePendingBadge
      : empty;
  const draftFields = new Map<string, string>([
    [
      copy.label,
      model.excursionQuery.data?.name ??
        (saved?.excursion_id === draft.excursion_id ? saved.excursion_name : unavailable),
    ],
    [copy.date, draft.service_date ? formatCalendarDate(draft.service_date) : empty],
    [
      copy.shift,
      shift
        ? `${shift.name} · ${shift.departure_time}`
        : saved?.shift_id === draft.shift_id
          ? `${saved.shift_name} · ${saved.shift_time}`
          : empty,
    ],
    [copy.lodging, draft.lodging_id ? resolvePlaceName(draft.lodging_id) : empty],
    [
      copy.pickupTime,
      model.time ? `${model.time}${draft.modifyTime ? ` · ${copy.manualTag}` : ""}` : recalculated,
    ],
    [
      copy.pickupLocation,
      model.location
        ? `${model.location}${draft.modifyLocation ? ` · ${copy.manualTag}` : ""}`
        : recalculated,
    ],
    [copy.pickupInstructions, model.configured?.instructions ?? recalculated],
    [copy.details, draft.details.trim() || empty],
    [copy.rateHeading, draftRate ? formatExcursionRateLabel(draftRate) : pendingOrEmpty],
    [
      copy.units,
      formatExcursionUnits(
        draftRate,
        pricing.keep ? kept?.rate?.units : pricing.quote?.lines[0]?.quantity,
      ),
    ],
    [
      copy.total,
      draftTotal && draftRate
        ? formatReservationRouteTotal({ ...draftTotal, rate: draftRate })
        : pendingOrEmpty,
    ],
  ]);
  if (model.canReadSuppliers) {
    draftFields.set(copy.supplier, model.supplier ? supplierName(model.supplier) : copy.unassigned);
  }

  return {
    draftFields,
    resolvePlaceName,
    resolveSupplierName: model.canReadSuppliers ? supplierName : undefined,
  };
}
