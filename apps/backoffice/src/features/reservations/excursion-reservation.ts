import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import type { ExcursionRatesApi } from "../../api/excursion-rates-api";
import type { ExcursionsApi, ExcursionUnavailabilityReason } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type {
  ExcursionReservation,
  ReservationExcursionRevisionInput,
} from "../../api/reservations-api";
import { hasCatalogTabAccess } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { es } from "../../i18n/es";
import { isValidCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError, isReservationRateConflictError } from "../../lib/server-errors";
import { formatUnavailabilityReason } from "../catalog/excursions-helpers";
import { useExcursionPricing } from "./excursion-pricing";
import { parsePassengerField, type ReservationFormValues } from "./reservation-helpers";

const copy = es.reservations.excursion;

const reasonFields = {
  inactive: "excursion.excursion_id",
  weekday: "excursion.service_date",
  out_of_season: "excursion.service_date",
  closed_date: "excursion.service_date",
  children_not_allowed: "children",
  infants_not_allowed: "infants",
  below_minimum: "adults",
  above_maximum: "adults",
  no_active_shift: "excursion.shift_id",
} satisfies Record<ExcursionUnavailabilityReason, string>;

export function useExcursionReservation({
  api,
  ratesApi,
  membership,
  form,
  values,
  existing,
  asNew = false,
  enabled,
}: {
  api: ExcursionsApi;
  ratesApi: ExcursionRatesApi;
  membership: Membership;
  form: Pick<UseFormReturn<ReservationFormValues>, "setValue" | "clearErrors">;
  values: ReservationFormValues;
  existing?: ExcursionReservation;
  /** Reactivation validates every selection again, even the unchanged ones. */
  asNew?: boolean;
  enabled: boolean;
}) {
  const [unratedSelection, setUnratedSelection] = useState("");
  const draft = values.excursion;
  const saved = existing?.excursion;
  const canReadSuppliers = hasCatalogTabAccess(membership, "proveedores");
  const productChanged = asNew || draft.excursion_id !== saved?.excursion_id;
  const availabilityChanged =
    productChanged ||
    draft.service_date !== saved?.service_date ||
    draft.shift_id !== saved?.shift_id ||
    parsePassengerField(values.adults) !== existing?.adults ||
    parsePassengerField(values.children) !== existing?.children ||
    parsePassengerField(values.infants) !== existing?.infants;
  const validDate = isValidCalendarDate(draft.service_date) && /^20/.test(draft.service_date);
  const adults = parsePassengerField(values.adults);
  const children = parsePassengerField(values.children);
  const infants = parsePassengerField(values.infants);
  const canCheck =
    enabled &&
    !!draft.excursion_id &&
    validDate &&
    adults !== null &&
    children !== null &&
    infants !== null;

  const excursionQuery = useQuery({
    queryKey: scopedQueryKey(membership, "excursions", "detail", draft.excursion_id),
    enabled: enabled && !!draft.excursion_id,
    queryFn: ({ signal }) => api.getExcursion(membership, draft.excursion_id, signal),
  });
  const availability = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "excursion-availability",
      draft.excursion_id,
      draft.service_date,
      adults,
      children,
      infants,
    ),
    enabled: canCheck,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api.checkAvailability(
        membership,
        draft.excursion_id,
        {
          date: draft.service_date,
          adults: adults ?? 0,
          children: children ?? 0,
          infants: infants ?? 0,
        },
        signal,
      ),
  });

  const suppliers = excursionQuery.data?.suppliers ?? [];
  const supplierCleared =
    canReadSuppliers &&
    !!draft.supplier_id &&
    productChanged &&
    !!excursionQuery.data &&
    !suppliers.some((supplier) => supplier.id === draft.supplier_id);
  const supplier = canReadSuppliers && !supplierCleared ? draft.supplier_id : "";
  const selection = JSON.stringify([
    supplier,
    draft.excursion_id,
    draft.service_date,
    draft.shift_id,
    values.adults,
    values.children,
    values.infants,
  ]);
  const unrated = !!supplier && selection === unratedSelection;
  const contextChanged =
    !saved ||
    productChanged ||
    draft.shift_id !== saved.shift_id ||
    draft.lodging_id !== (saved.lodging_id ?? "") ||
    (canReadSuppliers && supplier !== (saved.supplier_id ?? ""));
  const pickupDeferred = !!saved && !canReadSuppliers && contextChanged;
  const pickupEnabled =
    enabled &&
    contextChanged &&
    !pickupDeferred &&
    !!draft.lodging_id &&
    !!draft.excursion_id &&
    !!draft.shift_id &&
    (!canReadSuppliers || !draft.supplier_id || !!excursionQuery.data);
  const pickup = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "excursion-pickup",
      draft.excursion_id,
      draft.lodging_id,
      draft.shift_id,
      supplier,
    ),
    enabled: pickupEnabled,
    queryFn: ({ signal }) =>
      api.resolvePickup(
        membership,
        draft.excursion_id,
        {
          place_id: draft.lodging_id,
          shift_id: draft.shift_id,
          ...(supplier ? { supplier_id: supplier } : {}),
        },
        signal,
      ),
  });
  const configured =
    !contextChanged && saved
      ? {
          time: saved.pickup.configured_time,
          location: saved.pickup.configured_location,
          instructions: saved.pickup.instructions,
        }
      : pickupEnabled && pickup.data
        ? {
            time: pickup.data.pickup_time,
            location: pickup.data.location,
            instructions: pickup.data.instructions,
          }
        : null;
  const time = draft.modifyTime ? draft.pickup.time : (configured?.time ?? "");
  const location = draft.modifyLocation ? draft.pickup.location : (configured?.location ?? "");
  const pricing = useExcursionPricing({
    ratesApi,
    membership,
    form,
    values,
    existing,
    enabled,
  });
  const fieldErrors: Record<string, string> = {};
  if (availabilityChanged) {
    for (const reason of availability.data?.reasons ?? []) {
      const field = reasonFields[reason];
      const message = formatUnavailabilityReason(reason);
      fieldErrors[field] = fieldErrors[field] ? `${fieldErrors[field]} ${message}` : message;
    }
    if (
      draft.shift_id &&
      availability.data &&
      !availability.data.shifts.some((shift) => shift.id === draft.shift_id)
    ) {
      fieldErrors["excursion.shift_id"] ??= copy.shiftUnavailable;
    }
  }

  function validate(errors: Record<string, string>): ReservationExcursionRevisionInput {
    Object.assign(errors, fieldErrors);
    if (!values.email.trim() && !values.phone.trim()) errors.email = copy.contactRequired;
    if (!draft.excursion_id) errors["excursion.excursion_id"] = copy.select;
    if (!validDate) errors["excursion.service_date"] = copy.dateRequired;
    if (
      availabilityChanged &&
      canCheck &&
      !availability.data?.available &&
      !Object.keys(fieldErrors).length
    ) {
      errors["excursion.service_date"] = availability.isError
        ? es.catalog.excursions.checker.availabilityErrorTitle
        : availability.isPending
          ? copy.checking
          : copy.unavailable;
    }
    if (!draft.shift_id) errors["excursion.shift_id"] ??= copy.selectShift;
    if (canReadSuppliers && draft.supplier_id && productChanged && !excursionQuery.data) {
      errors["excursion.supplier_id"] = copy.supplierUnavailable;
    }
    if (unrated && !draft.supplier_reason?.trim())
      errors["excursion.supplier_reason"] = es.operations.validation.reasonRequired;
    if (draft.modifyTime && !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(draft.pickup.time)) {
      errors["excursion.pickup.time"] = copy.manualTimeRequired;
    }
    if (draft.modifyLocation && !draft.pickup.location.trim()) {
      errors["excursion.pickup.location"] = copy.manualLocationRequired;
    }
    if (draft.details.trim().length > 2000) errors["excursion.details"] = copy.detailsTooLong;
    if (pricing.error) errors["excursion.rate"] = pricing.error;
    if (pricing.unitsError) errors["excursion.rate.units"] = pricing.unitsError;
    return {
      excursion_id: draft.excursion_id,
      service_date: draft.service_date,
      shift_id: draft.shift_id,
      lodging_id: draft.lodging_id || null,
      ...(canReadSuppliers ? { supplier_id: supplier || null } : {}),
      ...(unrated ? { supplier_reason: draft.supplier_reason?.trim() } : {}),
      details: draft.details.trim() || null,
      pickup: {
        time: draft.modifyTime ? draft.pickup.time || null : null,
        location: draft.modifyLocation ? draft.pickup.location.trim() || null : null,
      },
      // Without a choice the errors above stop the submission.
      rate: pricing.choice ?? { choice: "pending" },
    };
  }

  function writeError(error: unknown): unknown {
    if (!(error instanceof ApiRequestError)) return error;
    if (supplier && error.status === 409 && error.code === "supplier_rate_reason_required") {
      setUnratedSelection(selection);
      return new ApiRequestError(409, error.code, es.operations.dialogs.unrated, {
        uncertain: false,
        fieldErrors: { "excursion.supplier_reason": es.operations.validation.reasonRequired },
      });
    }
    if (error.status === 409 && error.code === "excursion_unavailable") {
      void availability.refetch();
      return new ApiRequestError(409, error.code, copy.unavailable, {
        uncertain: false,
        fieldErrors: { "excursion.service_date": copy.unavailable },
      });
    }
    if (isReservationRateConflictError(error)) {
      const message = es.reservations.form.conflicts[error.code];
      const rejectedRate = error.code !== "service_in_progress";
      if (rejectedRate) pricing.refresh();
      return new ApiRequestError(409, error.code, message, {
        uncertain: false,
        ...(rejectedRate ? { fieldErrors: { "excursion.rate": message } } : {}),
      });
    }
    if (error.status !== 422 || !error.fieldErrors) return error;
    const fields = { ...error.fieldErrors };
    if (fields["excursion.rate.units"]) {
      fields["excursion.rate.units"] = copy.unitsRejected;
      pricing.refreshQuote();
    }
    if (fields["excursion.shift_id"]) fields["excursion.shift_id"] = copy.shiftUnavailable;
    if (fields["excursion.lodging_id"]) fields["excursion.lodging_id"] = copy.lodgingUnavailable;
    if (fields["excursion.supplier_id"]) {
      delete fields["excursion.supplier_id"];
      if (canReadSuppliers) fields["excursion.supplier_id"] = copy.supplierUnavailable;
      else fields["excursion.excursion_id"] = copy.assignmentConflict;
    }
    return new ApiRequestError(422, error.code, Object.values(fields)[0] ?? error.message, {
      fieldErrors: fields,
      uncertain: false,
    });
  }

  return {
    excursionQuery,
    availability,
    suppliers,
    supplier,
    supplierCleared,
    unrated,
    availabilityChanged,
    canCheck,
    canReadSuppliers,
    pickup,
    pickupEnabled,
    pickupDeferred,
    configured,
    time,
    location,
    pricing,
    fieldErrors,
    validate,
    writeError,
  };
}
