import { useIsFetching, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Plus, Trash2 } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Path, useFieldArray } from "react-hook-form";
import { type CatalogApi, loadOriginsDirectory } from "../../api/catalog-api";
import type { ExcursionRatesApi } from "../../api/excursion-rates-api";
import type { ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartyContactRead } from "../../api/parties-api";
import type { RatesApi } from "../../api/rates-api";
import type {
  Reservation,
  ReservationRouteInput,
  ReservationRouteRevisionInput,
  ReservationSource,
  ReservationsApi,
} from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError, isReservationRateConflictError } from "../../lib/server-errors";
import { AgencyPicker, type AgencyPickerRef } from "../catalog/AgencyPicker";
import { ExcursionReservationFields } from "./ExcursionReservationFields";
import { useExcursionReservation } from "./excursion-reservation";
import { ReservationFormBlocked, ReservationFormStatusNotice } from "./ReservationLifecycleNotices";
import {
  attachOperationIdToCreateBody,
  attachOperationIdToRevisionBody,
  buildCreateReservationBody,
  buildExcursionCreateBody,
  buildExcursionRevisionBody,
  buildReservationConflictComparison,
  buildReviseReservationBody,
  draftInstant,
  excursionToDraft,
  hasOperationalChange,
  parsePassengerField,
  type ReservationCreateBody,
  type ReservationFormValues,
  type ReservationRevisionBody,
  reservationToFormValues,
  type TransferRouteDraft,
  validateReservationFormDraft,
} from "./reservation-helpers";
import {
  canReactivateReservations,
  lifecycleFormError,
  routesWithRejectedRate,
  statusComparison,
} from "./reservation-lifecycle";
import { todayInSantoDomingo } from "./santo-domingo-time";
import { type RoutePricing, TransferRouteEditor } from "./TransferRouteEditor";
import { useExcursionConflict } from "./useExcursionConflict";

type PreparedReservationCommand =
  | { mode: "create"; body: ReservationCreateBody }
  | { mode: "edit"; reservationId: string; body: ReservationRevisionBody };

type EditIntent = { reactivate?: boolean };

const maxRoutes = 20;
/** Answers a save depends on; without them it would be refused with a notice that says "loading". */
const saveChecks = new Set<unknown>([
  "rate-options",
  "excursion-rate-options",
  "excursion-availability",
]);
const routeFields = [
  "origin_id",
  "destination_id",
  "date",
  "time",
  "flight",
  "flightDepartureDate",
  "flightDepartureTime",
  "mode",
  "leadName",
  "adults",
  "children",
  "infants",
] as const;
const allowedReservationFields = new Set<Path<ReservationFormValues>>([
  "holder_name",
  "email",
  "phone",
  "language",
  "adults",
  "children",
  "infants",
  "source",
  "agency_id",
  "contact_id",
  "agency_reference",
  "representative_user_id",
  "public_notes",
  "internal_notes",
  "excursion.excursion_id",
  "excursion.service_date",
  "excursion.shift_id",
  "excursion.lodging_id",
  "excursion.supplier_id",
  "excursion.supplier_reason",
  "excursion.pickup.time",
  "excursion.pickup.location",
  "excursion.rateSelection",
  "excursion.units",
  "excursion.details",
]);

const routeFieldAliases: Record<string, Path<ReservationFormValues>> = {
  excursion: "excursion.excursion_id",
  "excursion.rate": "excursion.rateSelection",
  "excursion.rate.units": "excursion.units",
};
for (let index = 0; index < maxRoutes; index++) {
  allowedReservationFields.add(`routes.${index}`);
  for (const field of routeFields) allowedReservationFields.add(`routes.${index}.${field}`);
  routeFieldAliases[`routes.${index}.scheduled_at`] = `routes.${index}.date`;
  routeFieldAliases[`routes.${index}.lead_name`] = `routes.${index}.leadName`;
  routeFieldAliases[`routes.${index}.rate`] = `routes.${index}`;
}

function newRoute(): TransferRouteDraft {
  return {
    routeId: null,
    consultRates: false,
    rateSelection: null,
    pendingSignature: "",
    origin_id: "",
    destination_id: "",
    date: todayInSantoDomingo(),
    time: "12:00",
    flight: "",
    flightDepartureDate: "",
    flightDepartureTime: "",
    mode: "private",
    leadOverride: false,
    leadName: "",
    passengerOverride: false,
    adults: "",
    children: "",
    infants: "",
  };
}

function ReservationFormInner({
  mode,
  reactivate = false,
  initialType,
  existingReservation,
  onReloadExisting,
  onSuccessSaved,
  reservationsApi,
  excursionsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  excursionRatesApi,
  membership,
  csrfToken,
  headingRef,
}: EditIntent & {
  mode: "create" | "edit";
  initialType?: Reservation["type"];
  existingReservation: Reservation | null;
  onReloadExisting?: (fresh: Reservation) => void;
  onSuccessSaved: (saved: Reservation) => void;
  reservationsApi: ReservationsApi;
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
  excursionRatesApi: ExcursionRatesApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const [createType, setCreateType] = useState(initialType);
  const type = existingReservation?.type ?? createType;
  const [requestedType, setRequestedType] = useState<Reservation["type"] | null>(null);
  const formContainer = useRef<HTMLDivElement>(null);
  const focusRequested = useRef(false);
  const typeRadioRefs = useRef<Partial<Record<Reservation["type"], HTMLInputElement>>>({});
  const contactSelectId = useId();
  const repSelectId = useId();
  const repErrorId = useId();
  const agencyRefInputId = useId();
  const agencyRefErrorId = useId();
  const agencyRefHintId = useId();
  const publicNotesId = useId();
  const internalNotesId = useId();

  const [selectedAgencyPolicy, setSelectedAgencyPolicy] = useState<
    "required" | "optional" | "unused" | null
  >(null);
  const [sourceCleanupNotice, setSourceCleanupNotice] = useState("");
  const [removedRoutes, setRemovedRoutes] = useState<
    { route: TransferRouteDraft; index: number }[]
  >([]);
  const routeRefs = useRef(new Map<string, HTMLFieldSetElement>());
  const addRouteRef = useRef<HTMLButtonElement>(null);
  const pricingByKey = useRef(new Map<string, RoutePricing>());
  const nextFocus = useRef<number | null>(null);
  const removedFocus = useRef<string | null>(null);

  // Conflict comparison snapshot for 409 conflict
  const [serverSnapshot, setServerSnapshot] = useState<Reservation | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState("");
  const [reloadError, setReloadError] = useState("");
  const [memberRowKeys, setMemberRowKeys] = useState<string[]>(() =>
    mode === "edit" && existingReservation
      ? existingReservation.members.map(() => crypto.randomUUID())
      : [],
  );

  const defaultFormValues: ReservationFormValues = useMemo(
    () =>
      mode === "edit" && existingReservation
        ? reservationToFormValues(existingReservation)
        : {
            routes: [newRoute()],
            excursion: excursionToDraft(),
            holder_name: "",
            email: "",
            phone: "",
            language: "",
            adults: "1",
            children: "0",
            infants: "0",
            members: [],
            source: "agency",
            agency_id: "",
            contact_id: "",
            agency_reference: "",
            representative_user_id: "",
            public_notes: "",
            internal_notes: "",
          },
    [existingReservation, mode],
  );

  const originsDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "origins-directory"),
    queryFn: ({ signal }) => loadOriginsDirectory(catalogApi, membership, signal),
    enabled: type === "transfer",
  });

  const baseRoutes = useMemo(
    () =>
      new Map(
        existingReservation?.type === "transfer"
          ? existingReservation.routes.map((route) => [route.id, route])
          : [],
      ),
    [existingReservation],
  );
  const existingAgencyId = existingReservation?.agency_id ?? "";
  const existingContactId = existingReservation?.contact_id ?? "";

  const writeMutation = useMutation({
    mutationFn: async (vars: { prepared: PreparedReservationCommand; operationId: string }) => {
      if (vars.prepared.mode === "edit") {
        const send = reactivate
          ? reservationsApi.reactivateReservation
          : reservationsApi.reviseReservation;
        return send(
          membership,
          csrfToken,
          vars.prepared.reservationId,
          attachOperationIdToRevisionBody(vars.prepared.body, vars.operationId),
        );
      }
      return reservationsApi.createReservation(
        membership,
        csrfToken,
        attachOperationIdToCreateBody(vars.prepared.body, vars.operationId),
      );
    },
  });

  const bypassBlockerRef = useRef(false);

  const controller = useServerValidatedForm<
    ReservationFormValues,
    Reservation,
    PreparedReservationCommand
  >({
    defaultValues: defaultFormValues,
    allowedFields: allowedReservationFields,
    fieldAliases: routeFieldAliases,
    expectedRevision: mode === "edit" && existingReservation ? existingReservation.revision : 0,
    prepareCommandPayload: (values): PreparedReservationCommand => {
      if (!type) throw new Error(es.reservations.chooseType);
      if (values.source === "agency" && values.agency_id.trim() && resolvedAgencyPolicy === null) {
        const message = agencyDetailQuery.isPending
          ? es.reservations.form.agencyPolicyLoading
          : es.reservations.form.agencyPolicyError;
        throw new ApiRequestError(422, "validation_failed", message, {
          fieldErrors: { agency_id: message },
          uncertain: false,
        });
      }
      const policy = values.source === "agency" ? resolvedAgencyPolicy : null;
      const header = validateReservationFormDraft(values, policy);
      const fieldErrors = header.fieldErrors;
      if (type === "excursion") {
        const input = excursionModel.validate(fieldErrors);
        const firstError = Object.values(fieldErrors)[0];
        if (firstError) {
          focusRequested.current = true;
          throw new ApiRequestError(422, "validation_failed", firstError, {
            fieldErrors,
            uncertain: false,
          });
        }
        return existingReservation
          ? {
              mode: "edit",
              reservationId: existingReservation.id,
              body: buildExcursionRevisionBody(
                values,
                header,
                input,
                policy,
                existingReservation.revision,
              ),
            }
          : { mode: "create", body: buildExcursionCreateBody(values, header, input, policy) };
      }
      const routes: ReservationRouteRevisionInput[] = [];
      values.routes.forEach((route, index) => {
        const path = `routes.${index}`;
        const key = routeArray.fields[index]?.id ?? "";
        const pricing = pricingByKey.current.get(key);
        const base = route.routeId ? baseRoutes.get(route.routeId) : undefined;
        const scheduledAt = draftInstant(route.date, route.time, base?.scheduled_at);
        const copy = es.reservations.form.validation;
        if (!route.origin_id) fieldErrors[`${path}.origin_id`] = copy.originRequired;
        if (!route.destination_id) fieldErrors[`${path}.destination_id`] = copy.destinationRequired;
        else if (route.origin_id === route.destination_id)
          fieldErrors[`${path}.destination_id`] = es.reservations.routes.samePlace;
        if (!scheduledAt) {
          fieldErrors[path + (route.date ? ".time" : ".date")] = route.date
            ? copy.timeRequired
            : copy.dateRequired;
        }
        const departs = pricing?.kind === "departure";
        const { flightDepartureDate, flightDepartureTime } = route;
        const flightDepartureAt = departs
          ? draftInstant(flightDepartureDate, flightDepartureTime, base?.flight_departure_at)
          : null;
        if (departs && !flightDepartureAt && (flightDepartureDate || flightDepartureTime))
          fieldErrors[`${path}.flightDeparture${flightDepartureDate ? "Time" : "Date"}`] =
            copy.flightDepartureIncomplete;
        else if (
          flightDepartureAt &&
          scheduledAt &&
          Date.parse(flightDepartureAt) < Date.parse(scheduledAt)
        )
          fieldErrors[`${path}.flightDepartureDate`] = copy.flightDepartureBeforePickup;
        const lead = route.leadOverride ? route.leadName.trim() : null;
        if (route.leadOverride && !lead) fieldErrors[`${path}.leadName`] = copy.holderRequired;
        const adults = route.passengerOverride ? parsePassengerField(route.adults) : null;
        const children = route.passengerOverride ? parsePassengerField(route.children) : null;
        const infants = route.passengerOverride ? parsePassengerField(route.infants) : null;
        if (route.passengerOverride) {
          if (
            adults === null ||
            (children !== null && infants !== null && adults + children + infants < 1)
          )
            fieldErrors[`${path}.adults`] = copy.passengersMinOne;
          if (children === null) fieldErrors[`${path}.children`] = copy.passengersMinOne;
          if (infants === null) fieldErrors[`${path}.infants`] = copy.passengersMinOne;
        }
        if (scheduledAt && pricing?.choice) {
          routes.push({
            ...(base ? { id: base.id } : {}),
            origin_id: route.origin_id,
            destination_id: route.destination_id,
            scheduled_at: scheduledAt,
            mode: route.mode,
            flight: route.flight.trim() || null,
            flight_departure_at: flightDepartureAt,
            lead_name: lead,
            adults,
            children,
            infants,
            rate: pricing.choice,
          });
        } else if (!Object.keys(fieldErrors).some((field) => field.startsWith(`${path}.`))) {
          fieldErrors[path] = pricing?.error ?? es.reservations.form.optionsLoading;
        }
      });
      const firstField = Object.keys(fieldErrors)[0];
      if (firstField) {
        const match = /^routes\.(\d+)/.exec(firstField);
        if (match) {
          const field = routeArray.fields[Number(match[1])];
          if (field) routeRefs.current.get(field.id)?.focus();
        }
        throw new ApiRequestError(422, "validation_failed", fieldErrors[firstField], {
          fieldErrors,
          uncertain: false,
        });
      }
      if (mode === "edit" && existingReservation) {
        return {
          mode: "edit",
          reservationId: existingReservation.id,
          body: buildReviseReservationBody(
            values,
            header,
            routes,
            policy,
            existingReservation.revision,
          ),
        };
      }
      const createRoutes: ReservationRouteInput[] = routes.map(({ id, rate, ...route }) => {
        if (id || rate.choice === "keep") throw new Error(es.patterns.form.validationSummary);
        return { ...route, rate };
      });
      return {
        mode: "create",
        body: buildCreateReservationBody(values, header, createRoutes, policy),
      };
    },
    onSubmitCommand: async (prepared, operationId) => {
      try {
        return await writeMutation.mutateAsync({ prepared, operationId });
      } catch (error) {
        const lifecycleError =
          prepared.mode === "edit" ? lifecycleFormError(error, prepared.body) : null;
        if (lifecycleError) {
          focusRequested.current = true;
          throw lifecycleError;
        }
        if (prepared.body.type === "excursion") {
          if (
            prepared.mode === "edit" &&
            error instanceof ApiRequestError &&
            error.code === "service_in_progress"
          ) {
            void queryClient.invalidateQueries({
              queryKey: scopedQueryKey(
                membership,
                "reservations",
                "operational-status",
                prepared.reservationId,
              ),
            });
          }
          if (
            error instanceof ApiRequestError &&
            (error.status === 422 ||
              error.code === "excursion_unavailable" ||
              error.code === "supplier_rate_reason_required" ||
              isReservationRateConflictError(error))
          ) {
            focusRequested.current = true;
          }
          throw excursionModel.writeError(error);
        }
        if (isReservationRateConflictError(error)) {
          let candidates: number[] = [];
          if (error.code === "service_in_progress") {
            if (prepared.mode === "edit") {
              void queryClient.invalidateQueries({
                queryKey: scopedQueryKey(
                  membership,
                  "reservations",
                  "operational-status",
                  prepared.reservationId,
                ),
              });
              const sentIds = new Set(prepared.body.routes.map((route) => route.id));
              const removed =
                existingReservation?.type === "transfer"
                  ? existingReservation.routes.filter((route) => !sentIds.has(route.id))
                  : [];
              const { body } = prepared;
              candidates = body.routes.flatMap((route, index) => {
                const base = route.id ? baseRoutes.get(route.id) : undefined;
                return base && hasOperationalChange(base, route, body) ? [index] : [];
              });
              if (removed.length === 1 && !candidates.length) removedFocus.current = removed[0].id;
              if (removed.length) candidates = [];
              else if (!candidates.length && body.routes.length === 1) candidates = [0];
            }
          } else {
            candidates = routesWithRejectedRate(
              error.code,
              prepared.body.routes,
              baseRoutes,
              reactivate,
            );
            if (candidates.length === 0 && prepared.body.routes.length === 1) candidates = [0];
            // The response does not name the route, so ask which choices no longer hold.
            if (candidates.length > 1 && error.code !== "rate_selection_required") {
              const outdated = await Promise.all(
                candidates.map((index) =>
                  pricingByKey.current.get(routeArray.fields[index]?.id ?? "")?.isOutdated(),
                ),
              );
              const confirmed = candidates.filter((_, position) => outdated[position]);
              if (confirmed.length) candidates = confirmed;
            }
            for (const index of candidates) {
              const field = routeArray.fields[index];
              if (field) pricingByKey.current.get(field.id)?.refresh();
            }
          }
          // The server stops at the first rejected route.
          if (candidates.length === 1 || error.code !== "service_in_progress")
            nextFocus.current = candidates[0] ?? null;
          throw new ApiRequestError(409, error.code, es.reservations.form.conflicts[error.code], {
            uncertain: false,
          });
        }
        throw error;
      }
    },
    onSuccess: (saved) => {
      bypassBlockerRef.current = true;
      onSuccessSaved(saved);
    },
  });

  const {
    form: {
      register,
      control,
      getValues,
      watch,
      setValue,
      clearErrors,
      formState: { errors, isDirty },
    },
    pending,
    conflict,
    rootErrors,
  } = controller;

  const draftValues = watch();
  const routeArray = useFieldArray({ control, name: "routes" });
  const existingExcursion =
    existingReservation?.type === "excursion" ? existingReservation : undefined;
  const excursionModel = useExcursionReservation({
    api: excursionsApi,
    ratesApi: excursionRatesApi,
    membership,
    form: controller.form,
    values: draftValues,
    existing: existingExcursion,
    asNew: reactivate,
    enabled: type === "excursion",
  });

  const blocks =
    type === "excursion" ? es.reservations.excursion.blocks : es.reservations.form.blocks;

  function changeCreateType(nextType: Reservation["type"]) {
    if (nextType === type) return;
    if (type && isDirty) setRequestedType(nextType);
    else setCreateType(nextType);
  }

  function confirmTypeChange() {
    if (!requestedType) return;
    setValue("excursion", excursionToDraft(), { shouldDirty: true });
    routeArray.replace([newRoute()]);
    pricingByKey.current.clear();
    setRemovedRoutes([]);
    clearErrors();
    setCreateType(requestedType);
    setRequestedType(null);
    window.requestAnimationFrame(() => typeRadioRefs.current[requestedType]?.focus());
  }

  useLayoutEffect(() => {
    if (pending || !focusRequested.current) return;
    const target = Object.keys(errors).length
      ? '[aria-invalid="true"]:not(:disabled), [data-invalid="true"]'
      : rootErrors.length && ".form-error-summary";
    if (!target) return;
    focusRequested.current = false;
    formContainer.current?.querySelector<HTMLElement>(target)?.focus();
  }, [errors, pending, rootErrors]);

  // Price and availability errors only hold for the service they were given for.
  const checkedService = useRef(excursionModel.pricing.signature);
  useEffect(() => {
    if (checkedService.current === excursionModel.pricing.signature) return;
    checkedService.current = excursionModel.pricing.signature;
    if (type !== "excursion") return;
    clearErrors([
      "adults",
      "children",
      "infants",
      "excursion.excursion_id",
      "excursion.service_date",
      "excursion.shift_id",
      "excursion.lodging_id",
      "excursion.rateSelection",
      "excursion.units",
    ]);
  }, [type, excursionModel.pricing.signature, clearErrors]);

  useLayoutEffect(() => {
    if (pending) return;
    if (removedFocus.current) {
      document.getElementById(`${removedFocus.current}-removed`)?.focus();
      removedFocus.current = null;
    }
    if (nextFocus.current === null) return;
    const field = routeArray.fields[nextFocus.current];
    nextFocus.current = null;
    if (field) routeRefs.current.get(field.id)?.focus();
    else addRouteRef.current?.focus();
  }, [pending, routeArray.fields]);

  const storePricing = useCallback((key: string, pricing: RoutePricing) => {
    pricingByKey.current.set(key, pricing);
  }, []);

  function removeRoute(index: number) {
    const route = getValues(`routes.${index}`);
    if (route.routeId) setRemovedRoutes((previous) => [...previous, { route, index }]);
    const key = routeArray.fields[index]?.id;
    if (key) pricingByKey.current.delete(key);
    nextFocus.current = Math.min(index, routeArray.fields.length - 2);
    routeArray.remove(index);
  }

  const unsaved = useUnsavedChangesRegistry("reservation-form", isDirty);
  const blocker = useBlocker({
    shouldBlockFn: () => isDirty && !bypassBlockerRef.current,
    withResolver: true,
    enableBeforeUnload: isDirty,
  });

  // Representatives list (needed when representative source is active or server conflict snapshot is representative)
  const representativesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "representatives"),
    queryFn: ({ signal }) => reservationsApi.listRepresentatives(membership, signal),
    enabled: Boolean(
      draftValues.source === "representative" ||
        (conflict && serverSnapshot?.source === "representative"),
    ),
  });

  // Agency details for reference_policy + unavailable fallback
  const agencyDetailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agency-detail", draftValues.agency_id),
    queryFn: ({ signal }) => partiesApi.getAgency(membership, draftValues.agency_id, signal),
    enabled: draftValues.source === "agency" && Boolean(draftValues.agency_id),
  });

  const resolvedAgencyPolicy = useMemo(() => {
    if (draftValues.source !== "agency" || !draftValues.agency_id) return null;
    if (agencyDetailQuery.data?.id === draftValues.agency_id) {
      return agencyDetailQuery.data.reference_policy;
    }
    return selectedAgencyPolicy;
  }, [agencyDetailQuery.data, draftValues.agency_id, draftValues.source, selectedAgencyPolicy]);
  // A save sent before the policy arrives would be refused, and its notice cleared on arrival.
  const agencyPolicyLoading = resolvedAgencyPolicy === null && agencyDetailQuery.isFetching;
  const checking =
    useIsFetching({
      queryKey: scopedQueryKey(membership, "reservations"),
      predicate: ({ queryKey }) => saveChecks.has(queryKey[4]),
    }) > 0;

  useEffect(() => {
    if (resolvedAgencyPolicy !== null) {
      clearErrors("agency_id");
    }
  }, [clearErrors, resolvedAgencyPolicy]);

  // Agency contacts
  const contactsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "parties", "agency-contacts", draftValues.agency_id),
    queryFn: ({ signal }) =>
      partiesApi.listContacts(membership, draftValues.agency_id, { active: "true" }, signal),
    enabled: draftValues.source === "agency" && Boolean(draftValues.agency_id),
  });

  const activeContacts = contactsQuery.data?.data ?? [];
  const needInactiveContactFallback = Boolean(
    mode === "edit" &&
      draftValues.source === "agency" &&
      draftValues.agency_id &&
      draftValues.agency_id === existingAgencyId &&
      existingContactId &&
      !contactsQuery.isPending &&
      !activeContacts.some((c) => c.id === existingContactId),
  );

  const fallbackContactQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "parties",
      "contact-detail",
      draftValues.agency_id,
      existingContactId,
    ),
    queryFn: ({ signal }) =>
      partiesApi.getContact(membership, draftValues.agency_id, existingContactId, signal),
    enabled: needInactiveContactFallback,
  });

  const contactOptions = useMemo<readonly PartyContactRead[]>(() => {
    if (
      fallbackContactQuery.data &&
      !activeContacts.some((item) => item.id === fallbackContactQuery.data.id)
    ) {
      return [fallbackContactQuery.data, ...activeContacts];
    }
    return activeContacts;
  }, [activeContacts, fallbackContactQuery.data]);

  // Conflict server snapshot fetch (409 conflict)
  const fetchLatestRef = useRef((id: string, signal?: AbortSignal) =>
    reservationsApi.getReservation(membership, id, signal),
  );
  fetchLatestRef.current = (id, signal) => reservationsApi.getReservation(membership, id, signal);

  const editingId = existingReservation?.id;
  useEffect(() => {
    if (!conflict || mode !== "edit" || !editingId) {
      setServerSnapshot(null);
      setServerLoading(false);
      setServerError("");
      return;
    }
    const abort = new AbortController();
    setServerLoading(true);
    setServerError("");
    void fetchLatestRef
      .current(editingId, abort.signal)
      .then((fresh) => {
        if (!abort.signal.aborted) {
          setServerSnapshot(fresh);
          setServerLoading(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setServerError(es.patterns.conflict.comparisonUnavailable);
          setServerLoading(false);
        }
      });
    return () => {
      abort.abort();
    };
  }, [conflict, editingId, mode]);

  const conflictServerContactMissing = Boolean(
    conflict &&
      serverSnapshot?.agency_id &&
      serverSnapshot.contact_id &&
      !contactOptions.some((item) => item.id === serverSnapshot.contact_id),
  );
  const serverContactQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "parties",
      "contact-detail",
      serverSnapshot?.agency_id ?? "",
      serverSnapshot?.contact_id ?? "",
    ),
    queryFn: ({ signal }) =>
      partiesApi.getContact(
        membership,
        serverSnapshot?.agency_id ?? "",
        serverSnapshot?.contact_id ?? "",
        signal,
      ),
    enabled: conflictServerContactMissing,
  });

  const conflictComparisonResolvers = useMemo(
    () => ({
      resolvePlaceName: (placeId: string) =>
        originsDirectoryQuery.data?.byId.get(placeId)?.name ?? es.reservations.unavailableLabel,
      resolveAgencyName: (agencyId: string | null) =>
        !agencyId
          ? es.catalog.rates.generalAgency
          : agencyDetailQuery.data?.id === agencyId
            ? (agencyDetailQuery.data.name ?? es.reservations.unavailableLabel)
            : serverSnapshot?.agency_id === agencyId && serverSnapshot.agency_name
              ? serverSnapshot.agency_name
              : es.reservations.unavailableLabel,
      resolveContactName: (contactId: string | null, agencyId: string | null) => {
        if (!contactId) return es.catalog.history.valueEmpty;
        const fromDraftOptions =
          agencyId === null || agencyId === draftValues.agency_id
            ? contactOptions.find((item) => item.id === contactId)?.name
            : undefined;
        if (fromDraftOptions) return fromDraftOptions;
        if (
          serverContactQuery.data &&
          serverContactQuery.data.id === contactId &&
          (!agencyId || agencyId === serverSnapshot?.agency_id) &&
          serverContactQuery.data.name
        ) {
          return serverContactQuery.data.name;
        }
        return (
          contactOptions.find((item) => item.id === contactId)?.name ??
          (serverContactQuery.isPending && conflictServerContactMissing
            ? es.catalog.rates.directoryLoadingLabel
            : es.reservations.unavailableLabel)
        );
      },
      resolveRepresentativeName: (userId: number | null) =>
        userId
          ? (representativesQuery.data?.find((r) => r.id === userId)?.name ??
            es.catalog.history.actorUser(userId))
          : "—",
    }),
    [
      agencyDetailQuery.data,
      conflictServerContactMissing,
      contactOptions,
      draftValues.agency_id,
      originsDirectoryQuery.data?.byId,
      representativesQuery.data,
      serverContactQuery.data,
      serverContactQuery.isPending,
      serverSnapshot?.agency_id,
      serverSnapshot?.agency_name,
    ],
  );

  const excursionConflict = useExcursionConflict({
    server: conflict ? serverSnapshot : null,
    existing: existingExcursion,
    draft: draftValues.excursion,
    model: excursionModel,
    catalogApi,
    partiesApi,
    membership,
  });
  const conflictComparison =
    conflict && serverSnapshot && existingReservation
      ? [
          ...statusComparison(serverSnapshot, existingReservation),
          ...buildReservationConflictComparison(
            draftValues,
            serverSnapshot,
            serverSnapshot.type === "excursion"
              ? {
                  ...conflictComparisonResolvers,
                  resolvePlaceName: excursionConflict.resolvePlaceName,
                  resolveSupplierName: excursionConflict.resolveSupplierName,
                }
              : conflictComparisonResolvers,
            {
              excursionFields: excursionConflict.draftFields,
              draftRateLabels: routeArray.fields.map(
                (field) => pricingByKey.current.get(field.id)?.label ?? "",
              ),
            },
          ),
        ]
      : undefined;

  async function handleReloadLatest() {
    if (!existingReservation || !onReloadExisting) return;
    setReloadError("");
    try {
      const fresh =
        serverSnapshot ??
        (await reservationsApi.getReservation(membership, existingReservation.id));
      await queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "reservations") });
      onReloadExisting(fresh);
    } catch (error) {
      setReloadError(
        error instanceof Error ? error.message : es.reservations.errors.loadDetailFailed,
      );
    }
  }

  function handleSourceChange(nextSource: ReservationSource) {
    if (nextSource === draftValues.source) return;
    const prevSource = draftValues.source;
    setValue("source", nextSource, { shouldDirty: true });
    if (prevSource === "agency") {
      const hadAgencyData =
        Boolean(draftValues.agency_id) ||
        Boolean(draftValues.contact_id) ||
        Boolean(draftValues.agency_reference.trim());
      setValue("agency_id", "", { shouldDirty: true });
      setValue("contact_id", "", { shouldDirty: true });
      setValue("agency_reference", "", { shouldDirty: true });
      clearErrors(["agency_id", "agency_reference"]);
      setSelectedAgencyPolicy(null);
      setSourceCleanupNotice(
        hadAgencyData ? es.reservations.form.sourceCleanedNotice.agencyToOther : "",
      );
    } else if (prevSource === "representative") {
      const hadRep = Boolean(draftValues.representative_user_id);
      setValue("representative_user_id", "", { shouldDirty: true });
      clearErrors("representative_user_id");
      setSourceCleanupNotice(hadRep ? es.reservations.form.sourceCleanedNotice.repToOther : "");
    } else {
      setSourceCleanupNotice("");
    }
  }

  function handleAgencySelectionChange(nextAgencyId: string) {
    if (nextAgencyId === draftValues.agency_id) return;
    const hadContactOrRef =
      Boolean(draftValues.contact_id) || Boolean(draftValues.agency_reference.trim());
    setValue("agency_id", nextAgencyId, { shouldDirty: true, shouldValidate: true });
    setValue("contact_id", "", { shouldDirty: true });
    setValue("agency_reference", "", { shouldDirty: true });
    clearErrors("agency_reference");
    setSelectedAgencyPolicy(null);
    if (hadContactOrRef) {
      setSourceCleanupNotice(es.reservations.form.sourceCleanedNotice.agencyChanged);
    }
  }

  // Clear unused agency_reference whenever policy arrives as "unused"
  useEffect(() => {
    if (
      draftValues.source === "agency" &&
      resolvedAgencyPolicy === "unused" &&
      draftValues.agency_reference
    ) {
      setValue("agency_reference", "", { shouldDirty: false });
    }
  }, [draftValues.agency_reference, draftValues.source, resolvedAgencyPolicy, setValue]);

  const totalPassengers =
    (parsePassengerField(draftValues.adults) ?? 0) +
    (parsePassengerField(draftValues.children) ?? 0) +
    (parsePassengerField(draftValues.infants) ?? 0);
  const expectedCompanions = Math.max(0, totalPassengers - 1);
  const nonEmptyMembers = draftValues.members.map((m) => m.trim()).filter(Boolean);
  const normalizedHolder = draftValues.holder_name.trim().toLowerCase();
  const memberMatchesHolder =
    Boolean(normalizedHolder) &&
    nonEmptyMembers.some((member) => member.toLowerCase() === normalizedHolder);

  const existingUnavailableAgency: AgencyPickerRef | null =
    mode === "edit" &&
    existingReservation?.source === "agency" &&
    existingReservation.agency_id &&
    agencyDetailQuery.data &&
    agencyDetailQuery.data.id === existingReservation.agency_id &&
    (!agencyDetailQuery.data.active || !agencyDetailQuery.data.available)
      ? {
          id: agencyDetailQuery.data.id,
          name: agencyDetailQuery.data.name,
          active: agencyDetailQuery.data.active,
          available: agencyDetailQuery.data.available,
        }
      : null;

  const representativesList = representativesQuery.data ?? [];
  const editingRepId =
    mode === "edit" && existingReservation?.source === "representative"
      ? existingReservation.representative_user_id
      : null;
  const repMissingFromActiveList =
    editingRepId !== null &&
    !representativesQuery.isPending &&
    !representativesList.some((r) => r.id === editingRepId);

  const heading =
    mode === "edit" && existingReservation
      ? (reactivate
          ? es.reservations.lifecycle.reactivateHeading
          : es.reservations.form.editHeading)(existingReservation.code)
      : es.reservations.form.createHeading;

  return (
    <div className="business-page" ref={formContainer}>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.reservations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {heading}
          </h1>
        </div>
        <div className="actions">
          {mode === "edit" && existingReservation ? (
            <Link
              to="/app/reservaciones/$reservationId"
              params={{ reservationId: existingReservation.id }}
              className="button-link"
            >
              <ArrowLeft aria-hidden="true" />
              {es.reservations.actions.backToDetail}
            </Link>
          ) : (
            <Link
              to="/app/reservaciones"
              search={{ view: "list" } as never}
              className="button-link"
            >
              <ArrowLeft aria-hidden="true" />
              {es.reservations.actions.backToList}
            </Link>
          )}
        </div>
      </div>

      <ReservationFormStatusNotice
        reservation={existingReservation}
        reactivate={reactivate}
        canReactivate={canReactivateReservations(membership)}
      />

      {reloadError && (
        <p className="error" role="alert">
          {reloadError}
        </p>
      )}

      <ValidatedForm
        controller={controller}
        conflictCurrentRevision={serverSnapshot?.revision}
        conflictComparison={conflictComparison}
        conflictComparisonLoading={serverLoading}
        conflictComparisonError={serverError || undefined}
        onReloadLatest={mode === "edit" ? () => void handleReloadLatest() : undefined}
        className="reservation-form-stack"
        aria-label={heading}
      >
        {existingReservation ? (
          <p className="badge badge-active">
            {es.reservations.typeLabel} · {es.reservations.typeNames[existingReservation.type]}
          </p>
        ) : (
          <fieldset className="editor catalog-editor" disabled={pending}>
            <legend>{es.reservations.typeLabel}</legend>
            <div className="source-selector-row">
              {(["transfer", "excursion"] as const).map((candidate) => (
                <label className="catalog-checkbox" key={candidate}>
                  <input
                    type="radio"
                    name="reservation-type"
                    value={candidate}
                    checked={type === candidate}
                    ref={(node) => {
                      if (node) typeRadioRefs.current[candidate] = node;
                    }}
                    onChange={() => changeCreateType(candidate)}
                  />
                  {es.reservations.typeNames[candidate]}
                </label>
              ))}
            </div>
            {!type && <p className="help">{es.reservations.chooseType}</p>}
          </fieldset>
        )}
        {type === "excursion" && (
          <ExcursionReservationFields
            api={excursionsApi}
            catalogApi={catalogApi}
            membership={membership}
            draft={draftValues.excursion}
            existing={existingExcursion}
            form={controller.form}
            model={excursionModel}
            reactivate={reactivate}
            pending={pending}
          />
        )}
        {type === "transfer" && (
          <section
            aria-label={es.reservations.form.blocks.service}
            className="reservation-form-stack"
          >
            {routeArray.fields.length > 1 && (
              <h2 className="state-title">{es.reservations.form.blocks.service}</h2>
            )}
            {routeArray.fields.map((field, index) => {
              const route = draftValues.routes[index];
              if (!route) return null;
              const title = es.reservations.routes.title(index + 1);
              const multi = routeArray.fields.length > 1;
              return (
                <fieldset
                  key={field.id}
                  className="editor catalog-editor"
                  disabled={pending}
                  tabIndex={-1}
                  ref={(node) => {
                    if (node) routeRefs.current.set(field.id, node);
                    else routeRefs.current.delete(field.id);
                  }}
                >
                  <legend>{multi ? title : es.reservations.form.blocks.service}</legend>
                  {multi && (
                    <div className="actions">
                      <Button
                        disabled={index === 0}
                        aria-label={`${es.reservations.routes.up} ${title}`}
                        onClick={() => {
                          nextFocus.current = index - 1;
                          routeArray.move(index, index - 1);
                        }}
                      >
                        {es.reservations.routes.up}
                      </Button>
                      <Button
                        disabled={index === routeArray.fields.length - 1}
                        aria-label={`${es.reservations.routes.down} ${title}`}
                        onClick={() => {
                          nextFocus.current = index + 1;
                          routeArray.move(index, index + 1);
                        }}
                      >
                        {es.reservations.routes.down}
                      </Button>
                      <Button
                        aria-label={`${es.reservations.routes.remove} ${title}`}
                        onClick={() => removeRoute(index)}
                      >
                        {es.reservations.routes.remove}
                      </Button>
                    </div>
                  )}
                  <TransferRouteEditor
                    catalogApi={catalogApi}
                    ratesApi={ratesApi}
                    membership={membership}
                    reactivate={reactivate}
                    existing={route.routeId ? baseRoutes.get(route.routeId) : undefined}
                    originalAgencyId={existingReservation?.agency_id}
                    origins={originsDirectoryQuery.data?.places ?? []}
                    originsLoading={originsDirectoryQuery.isPending}
                    originsError={originsDirectoryQuery.isError}
                    retryOrigins={() => void originsDirectoryQuery.refetch()}
                    route={route}
                    header={draftValues}
                    index={index}
                    fieldKey={field.id}
                    register={register}
                    setValue={setValue}
                    errors={errors.routes?.[index]}
                    onPricing={storePricing}
                  />
                </fieldset>
              );
            })}
            {removedRoutes.map(({ route, index }) => (
              <div
                className="status lab-notice"
                key={route.routeId}
                role="status"
                id={`${route.routeId}-removed`}
                tabIndex={-1}
              >
                <p>
                  {es.reservations.routes.removedNotice(es.reservations.routes.title(index + 1))}
                </p>
                <Button
                  disabled={pending || routeArray.fields.length >= maxRoutes}
                  onClick={() => {
                    const insertion = Math.min(index, routeArray.fields.length);
                    nextFocus.current = insertion;
                    routeArray.insert(insertion, route, { shouldFocus: false });
                    setRemovedRoutes((previous) =>
                      previous.filter((item) => item.route.routeId !== route.routeId),
                    );
                  }}
                >
                  {es.reservations.routes.undo}
                </Button>
              </div>
            ))}
            <div className="actions">
              <Button
                ref={addRouteRef}
                disabled={pending || routeArray.fields.length >= maxRoutes}
                onClick={() => {
                  nextFocus.current = routeArray.fields.length;
                  routeArray.append(newRoute(), { shouldFocus: false });
                }}
              >
                <Plus aria-hidden="true" /> {es.reservations.routes.add}
              </Button>
              {routeArray.fields.length >= maxRoutes && (
                <p className="help">{es.reservations.routes.max}</p>
              )}
            </div>
          </section>
        )}
        {type && (
          <>
            <fieldset className="editor catalog-editor" disabled={pending}>
              <legend>{blocks.holder}</legend>
              <div className="catalog-form-grid">
                <div className="field">
                  <FormField
                    label={es.reservations.form.fields.holder_name}
                    required
                    maxLength={160}
                    error={errors.holder_name?.message}
                    {...register("holder_name")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={
                      type === "excursion"
                        ? es.reservations.excursion.email
                        : es.reservations.form.fields.email
                    }
                    type="email"
                    hint={type === "excursion" ? es.reservations.excursion.contactHint : undefined}
                    maxLength={254}
                    error={errors.email?.message}
                    {...register("email")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={
                      type === "excursion"
                        ? es.reservations.excursion.phone
                        : es.reservations.form.fields.phone
                    }
                    type="tel"
                    maxLength={40}
                    error={errors.phone?.message}
                    {...register("phone", {
                      onChange: () => {
                        if (errors.email?.message === es.reservations.excursion.contactRequired)
                          clearErrors("email");
                      },
                    })}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={es.reservations.form.fields.language}
                    maxLength={2}
                    placeholder="es"
                    hint={es.reservations.form.languageHint}
                    error={errors.language?.message}
                    {...register("language")}
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="editor catalog-editor" disabled={pending}>
              <legend>{blocks.passengers}</legend>
              <div className="catalog-form-grid">
                <div className="field">
                  <FormField
                    label={es.reservations.form.fields.adults}
                    type="number"
                    min={0}
                    max={999}
                    required
                    error={excursionModel.fieldErrors.adults ?? errors.adults?.message}
                    {...register("adults")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={es.reservations.form.fields.children}
                    type="number"
                    min={0}
                    max={999}
                    required
                    error={excursionModel.fieldErrors.children ?? errors.children?.message}
                    {...register("children")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={es.reservations.form.fields.infants}
                    type="number"
                    min={0}
                    max={999}
                    required
                    error={excursionModel.fieldErrors.infants ?? errors.infants?.message}
                    {...register("infants")}
                  />
                </div>
              </div>

              <p className="help">
                {es.reservations.form.passengersExplanation(
                  draftValues.holder_name.trim(),
                  expectedCompanions,
                  totalPassengers,
                )}
              </p>

              {memberMatchesHolder && (
                <p className="status lab-notice" role="status">
                  {es.reservations.form.membersMatchesHolderNotice}
                </p>
              )}

              {nonEmptyMembers.length < expectedCompanions && (
                <p className="help">
                  {es.reservations.form.membersMissingCountHint(
                    nonEmptyMembers.length,
                    expectedCompanions,
                  )}
                </p>
              )}

              <div className="members-list">
                {draftValues.members.map((memberValue, index) => (
                  <div key={memberRowKeys[index] ?? `member-${index}`} className="member-row">
                    <FormField
                      label={es.reservations.form.memberLabel(index)}
                      value={memberValue}
                      maxLength={160}
                      placeholder={es.reservations.form.memberPlaceholder}
                      onChange={(event) => {
                        const next = [...draftValues.members];
                        next[index] = event.target.value;
                        setValue("members", next, { shouldDirty: true });
                      }}
                    />
                    <Button
                      aria-label={`${es.reservations.actions.removeMember} ${es.reservations.form.memberLabel(index)}`}
                      onClick={() => {
                        setMemberRowKeys((prev) => prev.filter((_, idx) => idx !== index));
                        const next = draftValues.members.filter((_, idx) => idx !== index);
                        setValue("members", next, { shouldDirty: true });
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                      {es.reservations.actions.removeMember}
                    </Button>
                  </div>
                ))}
                <div className="actions">
                  <Button
                    onClick={() => {
                      setMemberRowKeys((prev) => [...prev, crypto.randomUUID()]);
                      setValue("members", [...draftValues.members, ""], { shouldDirty: true });
                    }}
                  >
                    <Plus aria-hidden="true" />
                    {es.reservations.actions.addMember}
                  </Button>
                </div>
              </div>
            </fieldset>

            <fieldset className="editor catalog-editor" disabled={pending}>
              <legend>{blocks.attribution}</legend>
              <div
                className="source-selector-row"
                role="radiogroup"
                aria-label={es.reservations.form.fields.source}
              >
                {(["agency", "representative", "office"] as const).map((sourceOption) => (
                  <label key={sourceOption} className="catalog-checkbox">
                    <input
                      type="radio"
                      name="reservation_source"
                      value={sourceOption}
                      checked={draftValues.source === sourceOption}
                      onChange={() => handleSourceChange(sourceOption)}
                    />
                    <span>{es.reservations.sources[sourceOption]}</span>
                  </label>
                ))}
              </div>

              {sourceCleanupNotice && (
                <p className="status lab-notice" role="status">
                  {sourceCleanupNotice}
                </p>
              )}

              {draftValues.source === "agency" && (
                <div className="place-zone-subform">
                  <AgencyPicker
                    partiesApi={partiesApi}
                    membership={membership}
                    value={draftValues.agency_id}
                    emptyLabel={es.reservations.form.selectAgencyOption}
                    selectedAgency={
                      agencyDetailQuery.data?.id === draftValues.agency_id
                        ? agencyDetailQuery.data
                        : undefined
                    }
                    currentInactiveAgency={existingUnavailableAgency}
                    disabled={pending}
                    error={errors.agency_id?.message}
                    onChange={handleAgencySelectionChange}
                  />

                  {draftValues.agency_id && (
                    <div className="catalog-form-grid">
                      <div className="field">
                        <label htmlFor={contactSelectId}>
                          {es.reservations.form.fields.contact_id}
                        </label>
                        <select
                          id={contactSelectId}
                          className="input"
                          disabled={contactsQuery.isPending}
                          {...register("contact_id")}
                        >
                          <option value="">{es.reservations.form.noContactOption}</option>
                          {contactOptions.map((contact) => (
                            <option key={contact.id} value={contact.id}>
                              {contact.name}
                              {!contact.active ? ` (${es.catalog.contacts.statusInactive})` : ""}
                            </option>
                          ))}
                        </select>
                        {contactsQuery.isPending && (
                          <p className="help" role="status">
                            {es.reservations.form.contactsLoading}
                          </p>
                        )}
                        {contactsQuery.isError && (
                          <div className="zone-picker-error" role="alert">
                            <span>{es.reservations.form.contactsError}</span>
                            <Button onClick={() => void contactsQuery.refetch()}>
                              {es.catalog.actions.retry}
                            </Button>
                          </div>
                        )}
                      </div>

                      {resolvedAgencyPolicy === null ? (
                        <div className="field">
                          <span className="label">
                            {es.reservations.form.fields.agency_reference}
                          </span>
                          {agencyDetailQuery.isPending ? (
                            <p className="help" role="status">
                              {es.reservations.form.agencyPolicyLoading}
                            </p>
                          ) : (
                            <div className="zone-picker-error" role="alert">
                              <span>{es.reservations.form.agencyPolicyError}</span>
                              <Button onClick={() => void agencyDetailQuery.refetch()}>
                                {es.catalog.actions.retry}
                              </Button>
                            </div>
                          )}
                        </div>
                      ) : resolvedAgencyPolicy === "unused" ? (
                        <div className="field">
                          <p className="help" role="status">
                            {es.reservations.form.agencyReferenceUnusedNotice}
                          </p>
                        </div>
                      ) : (
                        <div className="field">
                          <label htmlFor={agencyRefInputId}>
                            {es.reservations.form.fields.agency_reference}
                            {resolvedAgencyPolicy === "required" ? " *" : ""}
                          </label>
                          <Input
                            id={agencyRefInputId}
                            maxLength={120}
                            aria-required={resolvedAgencyPolicy === "required"}
                            aria-invalid={errors.agency_reference ? "true" : undefined}
                            aria-describedby={
                              errors.agency_reference ? agencyRefErrorId : agencyRefHintId
                            }
                            {...register("agency_reference")}
                          />
                          {errors.agency_reference ? (
                            <p id={agencyRefErrorId} className="field-error" role="alert">
                              {errors.agency_reference.message}
                            </p>
                          ) : (
                            <p id={agencyRefHintId} className="help">
                              {resolvedAgencyPolicy === "required"
                                ? es.reservations.form.agencyReferenceRequiredHint
                                : es.reservations.form.agencyReferenceOptionalHint}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {draftValues.source === "representative" && (
                <div className="field">
                  <label htmlFor={repSelectId}>
                    {es.reservations.form.fields.representative_user_id}
                  </label>
                  <select
                    id={repSelectId}
                    className="input"
                    aria-invalid={errors.representative_user_id ? "true" : undefined}
                    aria-describedby={errors.representative_user_id ? repErrorId : undefined}
                    {...register("representative_user_id")}
                  >
                    <option value="">
                      {es.reservations.form.validation.representativeRequired}
                    </option>
                    {repMissingFromActiveList && editingRepId !== null && (
                      <option value={String(editingRepId)}>
                        {es.reservations.form.representativeUnavailable(editingRepId)}
                      </option>
                    )}
                    {representativesList.map((rep) => (
                      <option key={rep.id} value={String(rep.id)}>
                        {rep.name}
                      </option>
                    ))}
                  </select>
                  {representativesQuery.isPending && (
                    <p className="help" role="status">
                      {es.reservations.form.representativesLoading}
                    </p>
                  )}
                  {representativesQuery.isError && (
                    <div className="zone-picker-error" role="alert">
                      <span>{es.reservations.form.representativesError}</span>
                      <Button onClick={() => void representativesQuery.refetch()}>
                        {es.catalog.actions.retry}
                      </Button>
                    </div>
                  )}
                  {errors.representative_user_id && (
                    <p id={repErrorId} className="field-error" role="alert">
                      {errors.representative_user_id.message}
                    </p>
                  )}
                </div>
              )}
            </fieldset>

            <fieldset className="editor catalog-editor" disabled={pending}>
              <legend>{blocks.notes}</legend>
              <div className="catalog-form-grid">
                <div className="field">
                  <label htmlFor={publicNotesId}>{es.reservations.form.fields.public_notes}</label>
                  <textarea
                    id={publicNotesId}
                    className="input"
                    rows={3}
                    maxLength={2000}
                    {...register("public_notes")}
                  />
                </div>
                <div className="field">
                  <label htmlFor={internalNotesId}>
                    {es.reservations.form.fields.internal_notes}
                  </label>
                  <textarea
                    id={internalNotesId}
                    className="input"
                    rows={3}
                    maxLength={2000}
                    {...register("internal_notes")}
                  />
                </div>
              </div>
            </fieldset>

            <div className="actions catalog-form-actions">
              <Button
                type="submit"
                variant="primary"
                pending={pending || agencyPolicyLoading || checking}
                pendingLabel={pending ? es.patterns.form.submitting : undefined}
              >
                {reactivate ? es.reservations.lifecycle.reactivateSubmit : es.catalog.actions.save}
              </Button>
              {mode === "edit" && existingReservation ? (
                <Link
                  to="/app/reservaciones/$reservationId"
                  params={{ reservationId: existingReservation.id }}
                  className="button-link"
                >
                  {es.catalog.actions.cancelForm}
                </Link>
              ) : (
                <Link
                  to="/app/reservaciones"
                  search={{ view: "list" } as never}
                  className="button-link"
                >
                  {es.catalog.actions.cancelForm}
                </Link>
              )}
            </div>
          </>
        )}
      </ValidatedForm>

      {requestedType && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setRequestedType(null);
              if (type) window.requestAnimationFrame(() => typeRadioRefs.current[type]?.focus());
            }
          }}
          title={es.reservations.changeType}
          description={es.reservations.changeTypeDescription}
          confirmLabel={es.reservations.changeType}
          onConfirm={confirmTypeChange}
        />
      )}
      {blocker.status === "blocked" && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              blocker.reset();
            }
          }}
          title={es.patterns.unsavedChanges.title}
          description={es.patterns.unsavedChanges.description}
          confirmLabel={es.patterns.unsavedChanges.confirmLeave}
          cancelLabel={es.patterns.unsavedChanges.cancelStay}
          tone="danger"
          onConfirm={() => {
            unsaved.setDirty("reservation-form", false);
            blocker.proceed();
          }}
        />
      )}
    </div>
  );
}

function ReservationEditHost({
  reactivate = false,
  initialRecord,
  onSuccessSaved,
  reservationsApi,
  excursionsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  excursionRatesApi,
  membership,
  csrfToken,
  headingRef,
}: EditIntent & {
  initialRecord: Reservation;
  onSuccessSaved: (saved: Reservation) => void;
  reservationsApi: ReservationsApi;
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
  excursionRatesApi: ExcursionRatesApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  // Pin the edit base record on mount so background refetches preserve typed draft,
  // idempotency state, and expected_revision until "Cargar última versión" is requested.
  const [baseRecord, setBaseRecord] = useState(initialRecord);
  const [reloadSeq, setReloadSeq] = useState(0);

  if (reactivate ? baseRecord.status !== "suspended" : baseRecord.status === "cancelled") {
    return (
      <ReservationFormBlocked
        reservation={baseRecord}
        reactivate={reactivate}
        headingRef={headingRef}
      />
    );
  }

  return (
    <ReservationFormInner
      key={`edit:${baseRecord.id}:${reloadSeq}`}
      mode="edit"
      reactivate={reactivate}
      existingReservation={baseRecord}
      onReloadExisting={(fresh) => {
        setBaseRecord(fresh);
        setReloadSeq((n) => n + 1);
      }}
      onSuccessSaved={onSuccessSaved}
      reservationsApi={reservationsApi}
      excursionsApi={excursionsApi}
      catalogApi={catalogApi}
      partiesApi={partiesApi}
      ratesApi={ratesApi}
      excursionRatesApi={excursionRatesApi}
      membership={membership}
      csrfToken={csrfToken}
      headingRef={headingRef}
    />
  );
}

export function ReservationFormView({
  mode,
  reactivate = false,
  initialType,
  reservationId,
  reservationsApi,
  excursionsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  excursionRatesApi,
  membership,
  csrfToken,
  headingRef,
}: EditIntent & {
  mode: "create" | "edit";
  initialType?: Reservation["type"];
  reservationId?: string;
  reservationsApi: ReservationsApi;
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
  excursionRatesApi: ExcursionRatesApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formInstance, setFormInstance] = useState(0);
  const [createdReservation, setCreatedReservation] = useState<Reservation | null>(null);

  const existingQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "detail", reservationId ?? ""),
    queryFn: ({ signal }) =>
      reservationsApi.getReservation(membership, reservationId ?? "", signal),
    enabled: mode === "edit" && Boolean(reservationId),
  });
  // Opens with the first read that succeeds here, never with an old copy whose read failed.
  const editTarget = `${membership.id}:${reservationId ?? ""}`;
  const [openedTarget, setOpenedTarget] = useState<string | null>(null);
  if (openedTarget !== editTarget && existingQuery.isFetchedAfterMount && existingQuery.isSuccess) {
    setOpenedTarget(editTarget);
  }

  const handleSuccessSaved = useCallback(
    (saved: Reservation) => {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "reservations") });
      if (reactivate) {
        void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
      }
      queryClient.setQueryData(
        scopedQueryKey(membership, "reservations", "detail", saved.id),
        saved,
      );
      if (mode === "create") {
        setCreatedReservation(saved);
      } else {
        void navigate({
          to: "/app/reservaciones/$reservationId",
          params: { reservationId: saved.id },
        });
      }
    },
    [membership, mode, navigate, queryClient, reactivate],
  );

  if (mode === "create" && createdReservation) {
    const services =
      createdReservation.type === "excursion"
        ? [createdReservation.excursion]
        : createdReservation.routes;
    // One service without a price is enough for the whole reservation to be waiting for it.
    const undecided =
      services.find(({ rate_status }) => rate_status === "pending") ??
      services.find(({ total_status }) => total_status !== "calculated") ??
      services[0];
    return (
      <div className="business-page">
        <section className="editor home-card" role="status" aria-live="polite">
          <div className="voucher-header">
            <div>
              <p className="eyebrow">{es.reservations.eyebrow}</p>
              <h1>
                <CheckCircle2 aria-hidden="true" />{" "}
                {es.reservations.form.createdTitle(createdReservation.code)}
              </h1>
              <p className="muted">
                {es.reservations.form.createdDescriptionFor(
                  undecided?.rate_status,
                  undecided?.total_status,
                )}
              </p>
            </div>
          </div>
          <div className="actions">
            <Link
              to="/app/reservaciones/$reservationId"
              params={{ reservationId: createdReservation.id }}
              className="button-link primary"
            >
              {es.reservations.actions.view}
            </Link>
            <Button
              onClick={() => {
                setCreatedReservation(null);
                setFormInstance((n) => n + 1);
              }}
            >
              <Plus aria-hidden="true" />
              {es.reservations.actions.createAnother}
            </Button>
            <Link
              to="/app/reservaciones"
              search={{ view: "list" } as never}
              className="button-link"
            >
              {es.reservations.actions.backToList}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (mode === "edit") {
    // Keep ReservationEditHost mounted once an initial record has loaded: background refetch
    // failures (including 404) must never wipe the user's draft or in-flight save state.
    // A copy read by an earlier screen may already be old, and the form keeps the one it opens with.
    const initialRecord = openedTarget === editTarget ? existingQuery.data : undefined;
    if (!initialRecord) {
      if (!existingQuery.isFetchedAfterMount) {
        return (
          <div className="business-page">
            <StatePanel kind="loading" title={es.reservations.loadingTitle} />
          </div>
        );
      }
      if (existingQuery.isError) {
        const isNotFound =
          existingQuery.error instanceof ApiRequestError &&
          (existingQuery.error.status === 404 || existingQuery.error.code === "not_found");
        if (isNotFound) {
          return (
            <div className="business-page">
              <StatePanel
                kind="empty"
                pageTitle
                title={es.reservations.notFoundTitle}
                description={es.reservations.notFoundDescription}
              />
              <div className="actions">
                <Link
                  to="/app/reservaciones"
                  search={{ view: "list" } as never}
                  className="button-link"
                >
                  <ArrowLeft aria-hidden="true" />
                  {es.reservations.actions.backToList}
                </Link>
              </div>
            </div>
          );
        }
        return (
          <div className="business-page">
            <StatePanel
              kind="error"
              title={es.reservations.errors.loadDetailFailed}
              description={existingQuery.error.message}
              onRetry={() => void existingQuery.refetch()}
            />
          </div>
        );
      }
      return null;
    }

    return (
      <ReservationEditHost
        key={initialRecord.id}
        reactivate={reactivate}
        initialRecord={initialRecord}
        onSuccessSaved={handleSuccessSaved}
        reservationsApi={reservationsApi}
        excursionsApi={excursionsApi}
        catalogApi={catalogApi}
        partiesApi={partiesApi}
        ratesApi={ratesApi}
        excursionRatesApi={excursionRatesApi}
        membership={membership}
        csrfToken={csrfToken}
        headingRef={headingRef}
      />
    );
  }

  return (
    <ReservationFormInner
      key={`create:${formInstance}`}
      mode="create"
      initialType={initialType}
      existingReservation={null}
      onSuccessSaved={handleSuccessSaved}
      reservationsApi={reservationsApi}
      excursionsApi={excursionsApi}
      catalogApi={catalogApi}
      partiesApi={partiesApi}
      ratesApi={ratesApi}
      excursionRatesApi={excursionRatesApi}
      membership={membership}
      csrfToken={csrfToken}
      headingRef={headingRef}
    />
  );
}
