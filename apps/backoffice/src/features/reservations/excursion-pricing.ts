import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import type { ExcursionRateOption, ExcursionRatesApi } from "../../api/excursion-rates-api";
import type { Membership } from "../../api/identity-response";
import type {
  ExcursionReservation,
  ReservationExcursionRateChoiceRevision,
} from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { es } from "../../i18n/es";
import { isValidCalendarDate } from "../../lib/calendar-date";
import {
  excursionRateSignature,
  parsePassengerField,
  type ReservationFormValues,
  savedExcursionRateSignature,
} from "./reservation-helpers";

const copy = es.reservations.excursion;
const formCopy = es.reservations.form;
const MAX_UNITS = 2997;
const QUOTE_DELAY_MS = 400;

function optionKey(option: Pick<ExcursionRateOption, "id" | "revision">) {
  return `${option.id}:${option.revision}`;
}

/** Fewest units that carry every passenger, as the server priced them. */
export function minimumUnits(option: ExcursionRateOption): number {
  return option.quote.lines[0]?.quantity ?? 1;
}

/** Explicit rate choice of an excursion. Every amount comes from the server. */
export function useExcursionPricing({
  ratesApi,
  membership,
  form: { setValue, clearErrors },
  values,
  existing,
  enabled: active,
}: {
  ratesApi: ExcursionRatesApi;
  membership: Membership;
  form: Pick<UseFormReturn<ReservationFormValues>, "setValue" | "clearErrors">;
  values: ReservationFormValues;
  existing?: ExcursionReservation;
  enabled: boolean;
}) {
  const draft = values.excursion;
  const { rateSelection, pendingSignature, units } = draft;
  const agencyId = values.source === "agency" ? values.agency_id || null : null;
  const signature = excursionRateSignature({
    ...draft,
    adults: values.adults,
    children: values.children,
    infants: values.infants,
    agency_id: agencyId,
  });
  const savedRate = existing?.excursion.rate ?? null;
  const canKeep = Boolean(existing && signature === savedExcursionRateSignature(existing));
  const keep = canKeep && !draft.consultRates;

  const [invalidated, setInvalidated] = useState(false);
  const staleChoice =
    (rateSelection !== null && rateSelection.signature !== signature) ||
    (pendingSignature !== "" && pendingSignature !== signature);
  useEffect(() => {
    if (!staleChoice) return;
    setValue("excursion.rateSelection", null, { shouldDirty: true });
    setValue("excursion.pendingSignature", "", { shouldDirty: true });
    setValue("excursion.units", "", { shouldDirty: true });
    setInvalidated(true);
  }, [staleChoice, setValue]);

  const adults = parsePassengerField(values.adults);
  const children = parsePassengerField(values.children);
  const infants = parsePassengerField(values.infants);
  const complete =
    Boolean(draft.excursion_id && draft.shift_id) &&
    isValidCalendarDate(draft.service_date) &&
    /^20/.test(draft.service_date) &&
    adults !== null &&
    children !== null &&
    infants !== null &&
    adults + children + infants > 0 &&
    (values.source !== "agency" || agencyId !== null);
  const enabled = active && complete && !keep;
  const search = {
    excursion_id: draft.excursion_id,
    shift_id: draft.shift_id,
    agency_id: agencyId ?? undefined,
    date: draft.service_date,
    adults: adults ?? 0,
    children: children ?? 0,
    infants: infants ?? 0,
  };
  const queryKey = scopedQueryKey(
    membership,
    "reservations",
    "excursion-rate-options",
    draft.excursion_id,
    draft.shift_id,
    draft.service_date,
    agencyId ?? "",
    adults,
    children,
    infants,
  );
  const options = useQuery({
    queryKey,
    enabled,
    queryFn: ({ signal }) => ratesApi.getExcursionRateOptions(membership, search, signal),
  });
  const available = enabled && !options.isError ? (options.data?.data ?? []) : [];
  const selected =
    rateSelection?.signature === signature
      ? available.find((option) => optionKey(option) === rateSelection.key)
      : undefined;

  const minimum = selected?.charge_unit === "unit" ? minimumUnits(selected) : null;
  const requested = /^[1-9][0-9]{0,3}$/.test(units.trim()) ? Number(units.trim()) : null;
  const unitsInvalid =
    minimum !== null && (requested === null || requested < minimum || requested > MAX_UNITS);
  const extraUnits = minimum !== null && !unitsInvalid && requested !== minimum ? requested : null;
  // Waits for the typing to settle, and never shows the total of another quantity meanwhile.
  const [settledUnits, setSettledUnits] = useState<number | null>(null);
  useEffect(() => {
    if (extraUnits === null) return;
    const timer = window.setTimeout(() => setSettledUnits(extraUnits), QUOTE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [extraUnits]);
  const unitsSettled = extraUnits !== null && settledUnits === extraUnits;
  const unitsQuery = useQuery({
    queryKey: [...queryKey, "units", selected && optionKey(selected), extraUnits],
    enabled: enabled && unitsSettled,
    queryFn: ({ signal }) =>
      ratesApi.getExcursionRateOptions(
        membership,
        { ...search, units: extraUnits ?? undefined },
        signal,
      ),
  });
  const requoted =
    selected && unitsSettled
      ? unitsQuery.data?.data.find((option) => optionKey(option) === optionKey(selected))
      : undefined;
  const quote = unitsInvalid
    ? null
    : extraUnits === null
      ? (selected?.quote ?? null)
      : (requoted?.quote ?? null);
  const quoteFailed =
    unitsSettled &&
    !unitsQuery.isFetching &&
    (unitsQuery.isError || (unitsQuery.isSuccess && !quote));

  const pending = enabled && options.isSuccess && !options.isFetching && available.length === 0;
  const pendingConfirmed = pending && pendingSignature === signature;

  let choice: ReservationExcursionRateChoiceRevision | null = null;
  let error: string | undefined;
  let unitsError: string | undefined;
  if (keep) choice = { choice: "keep" };
  else if (!complete) error = copy.rateNeedsData;
  else if (options.isError) error = formCopy.optionsError;
  else if (pendingConfirmed) choice = { choice: "pending" };
  else if (pending) error = copy.pendingRequired;
  else if (selected && minimum === null) {
    choice = { choice: "authorized", id: selected.id, revision: selected.revision };
  } else if (selected && unitsInvalid) unitsError = copy.unitsInvalid(minimum ?? 1, MAX_UNITS);
  else if (selected && quote) {
    choice = {
      choice: "authorized",
      id: selected.id,
      revision: selected.revision,
      units: quote.lines[0]?.quantity,
    };
  } else if (selected) unitsError = quoteFailed ? copy.unitsQuoteError : copy.unitsLoading;
  else if (available.length > 0) error = formCopy.rateSelectionRequiredError;
  else error = formCopy.optionsLoading;

  function choose(key: string | null, nextUnits = "") {
    setValue("excursion.rateSelection", key ? { signature, key } : null, { shouldDirty: true });
    setValue("excursion.units", nextUnits, { shouldDirty: true });
    clearErrors(["excursion.rateSelection", "excursion.units"]);
    if (key) setInvalidated(false);
  }

  function setConsult(value: boolean) {
    setValue("excursion.consultRates", value, { shouldDirty: true });
    setValue("excursion.pendingSignature", "", { shouldDirty: true });
    choose(null);
  }

  return {
    signature,
    canKeep,
    keep,
    complete,
    invalidated: invalidated && !keep,
    options,
    loading: enabled && options.isFetching,
    failed: enabled && options.isError,
    available,
    selected,
    selectedKey: selected && optionKey(selected),
    optionKey,
    minimum,
    unitsInvalid,
    quote,
    quoteFailed,
    pending,
    pendingConfirmed,
    choice,
    error,
    unitsError,
    /** The chosen rate is no longer among the current ones. */
    choiceGone:
      enabled &&
      rateSelection?.signature === signature &&
      !selected &&
      options.isSuccess &&
      !options.isFetching,
    confirmPending(checked: boolean) {
      setValue("excursion.pendingSignature", checked ? signature : "", { shouldDirty: true });
      clearErrors("excursion.rateSelection");
      if (checked) setInvalidated(false);
    },
    select(key: string) {
      const option = available.find((candidate) => optionKey(candidate) === key);
      choose(key, option?.charge_unit === "unit" ? String(minimumUnits(option)) : "");
    },
    setUnits(value: string) {
      setValue("excursion.units", value, { shouldDirty: true });
      clearErrors("excursion.units");
    },
    consult: () => setConsult(true),
    keepSaved: () => {
      setConsult(false);
      setInvalidated(false);
    },
    /** Another quantity of the saved rate is a new explicit choice, not the frozen price. */
    changeUnits() {
      if (!savedRate) return;
      setConsult(true);
      choose(optionKey(savedRate), String(savedRate.units ?? ""));
    },
    refreshQuote: () => {
      void options.refetch();
      void unitsQuery.refetch();
    },
    /** The server rejected the choice: read the rates again and ask for a new one. */
    refresh() {
      setConsult(true);
      if (complete) void options.refetch();
    },
  };
}
