import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type CatalogApi, type CatalogPlace, loadOriginsDirectory } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartyContactRead } from "../../api/parties-api";
import type { RatesApi, TransferRateOption, TransferRateOptions } from "../../api/rates-api";
import type {
  Reservation,
  ReservationRateChoiceCreate,
  ReservationRateChoiceRevision,
  ReservationSource,
  ReservationsApi,
  TransferReservation,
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
import {
  ApiRequestError,
  isReservationRateConflictError,
  type ReservationRateConflictCode,
} from "../../lib/server-errors";
import { AgencyPicker, type AgencyPickerRef } from "../catalog/AgencyPicker";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import { LodgingPicker } from "./LodgingPicker";
import {
  attachOperationIdToCreateBody,
  attachOperationIdToRevisionBody,
  buildCreateReservationBody,
  buildReservationConflictComparison,
  buildReviseReservationBody,
  formatPreSaveOptionDisplay,
  formatReservationRateChoiceLabel,
  formatReservationRateSummary,
  formatReservationRouteTotal,
  haveReservationPricingInputsChanged,
  parsePassengerField,
  type ReservationCreateBody,
  type ReservationFormValues,
  type ReservationRevisionBody,
  reservationToFormValues,
  validateReservationFormDraft,
} from "./reservation-helpers";
import { resolvePlaceZoneOnDate, todayInSantoDomingo } from "./santo-domingo-time";

type PreparedReservationCommand =
  | { mode: "create"; body: ReservationCreateBody }
  | { mode: "edit"; reservationId: string; body: ReservationRevisionBody };

const allowedReservationFields = new Set<keyof ReservationFormValues>([
  "origin_id",
  "destination_id",
  "date",
  "time",
  "flight",
  "mode",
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
]);

function rateChoiceKey(option: Pick<TransferRateOption, "id" | "revision">): string {
  return `${option.id}:${option.revision}`;
}

function ReservationFormInner({
  mode,
  existingReservation,
  onReloadExisting,
  onSuccessSaved,
  reservationsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  membership,
  csrfToken,
  headingRef,
}: {
  mode: "create" | "edit";
  existingReservation: TransferReservation | null;
  onReloadExisting?: (fresh: TransferReservation) => void;
  onSuccessSaved: (saved: Reservation) => void;
  reservationsApi: ReservationsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const originSelectId = useId();
  const originHelpId = useId();
  const originErrorId = useId();
  const modeSelectId = useId();
  const contactSelectId = useId();
  const repSelectId = useId();
  const repErrorId = useId();
  const agencyRefInputId = useId();
  const agencyRefErrorId = useId();
  const agencyRefHintId = useId();
  const publicNotesId = useId();
  const internalNotesId = useId();

  const [selectedDestinationPlace, setSelectedDestinationPlace] = useState<CatalogPlace | null>(
    null,
  );
  const [selectedAgencyPolicy, setSelectedAgencyPolicy] = useState<
    "required" | "optional" | "unused" | null
  >(null);
  const [sourceCleanupNotice, setSourceCleanupNotice] = useState("");
  const [keepFrozenRate, setKeepFrozenRate] = useState(mode === "edit");
  const [selectedRateKey, setSelectedRateKey] = useState("");
  const [rateConflictCode, setRateConflictCode] = useState<ReservationRateConflictCode | null>(
    null,
  );
  const [rateSelectionError, setRateSelectionError] = useState("");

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
            origin_id: "",
            destination_id: "",
            date: todayInSantoDomingo(),
            time: "12:00",
            flight: "",
            mode: "private",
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
  });

  const existingRoute = existingReservation?.routes[0];
  const existingOriginId = existingRoute?.origin_id ?? "";
  const existingDestinationId = existingRoute?.destination_id ?? "";
  const existingAgencyId = existingReservation?.agency_id ?? "";
  const existingContactId = existingReservation?.contact_id ?? "";

  const originInDirectory = originsDirectoryQuery.data?.byId.get(existingOriginId);
  const fallbackOriginQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "place-detail", existingOriginId),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, existingOriginId, signal),
    enabled: Boolean(
      mode === "edit" && existingOriginId && !originsDirectoryQuery.isPending && !originInDirectory,
    ),
  });
  const effectiveOriginRecord = originInDirectory ?? fallbackOriginQuery.data;

  const destinationFallbackQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "place-detail", existingDestinationId),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, existingDestinationId, signal),
    enabled: Boolean(mode === "edit" && existingDestinationId),
  });

  const writeMutation = useMutation({
    mutationFn: async (vars: { prepared: PreparedReservationCommand; operationId: string }) => {
      if (vars.prepared.mode === "edit") {
        return reservationsApi.reviseReservation(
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

  const optionsQueryRefetchRef = useRef<(() => Promise<unknown>) | null>(null);
  const optionsStateRef = useRef<{
    isPending: boolean;
    isError: boolean;
    options: readonly TransferRateOption[];
    destinationZoneId: string | null;
    resolvedAgencyPolicy: "required" | "optional" | "unused" | null;
    agencyPolicyPending: boolean;
    agencyPolicyError: boolean;
    pricingInputsChanged: boolean;
  }>({
    isPending: false,
    isError: false,
    options: [],
    destinationZoneId: null,
    resolvedAgencyPolicy: null,
    agencyPolicyPending: false,
    agencyPolicyError: false,
    pricingInputsChanged: false,
  });
  const bypassBlockerRef = useRef(false);

  const originalSchedule = useMemo(
    () =>
      mode === "edit" && existingRoute
        ? {
            date: defaultFormValues.date,
            time: defaultFormValues.time,
            scheduledAt: existingRoute.scheduled_at,
          }
        : null,
    [defaultFormValues.date, defaultFormValues.time, existingRoute, mode],
  );

  const controller = useServerValidatedForm<
    ReservationFormValues,
    Reservation,
    PreparedReservationCommand
  >({
    defaultValues: defaultFormValues,
    allowedFields: allowedReservationFields,
    expectedRevision: mode === "edit" && existingReservation ? existingReservation.revision : 0,
    prepareCommandPayload: (values) => {
      setRateConflictCode(null);
      setRateSelectionError("");

      const latestOptionsState = optionsStateRef.current;
      if (values.source === "agency" && values.agency_id.trim()) {
        if (latestOptionsState.agencyPolicyPending) {
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.reservations.form.agencyPolicyLoading,
            {
              fieldErrors: { agency_id: es.reservations.form.agencyPolicyLoading },
              uncertain: false,
            },
          );
        }
        if (
          latestOptionsState.agencyPolicyError ||
          latestOptionsState.resolvedAgencyPolicy === null
        ) {
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.reservations.form.agencyPolicyError,
            {
              fieldErrors: { agency_id: es.reservations.form.agencyPolicyError },
              uncertain: false,
            },
          );
        }
      }

      const draftAgencyPolicy =
        values.source === "agency" ? latestOptionsState.resolvedAgencyPolicy : null;
      const check = validateReservationFormDraft(values, draftAgencyPolicy, originalSchedule);
      if (Object.keys(check.fieldErrors).length > 0 || !check.scheduledAt) {
        const firstMsg = Object.values(check.fieldErrors)[0] ?? es.patterns.form.validationSummary;
        throw new ApiRequestError(422, "validation_failed", firstMsg, {
          fieldErrors: check.fieldErrors,
          uncertain: false,
        });
      }

      // Resolve rate choice at attempt preparation time so retries reuse the exact frozen payload.
      let rateChoice: ReservationRateChoiceCreate | ReservationRateChoiceRevision;
      if (mode === "edit" && keepFrozenRate && !latestOptionsState.pricingInputsChanged) {
        rateChoice = { choice: "keep" };
      } else if (!latestOptionsState.destinationZoneId) {
        rateChoice = { choice: "pending" };
      } else if (latestOptionsState.isPending) {
        throw new ApiRequestError(422, "validation_failed", es.reservations.form.optionsLoading, {
          uncertain: false,
        });
      } else if (latestOptionsState.isError) {
        throw new ApiRequestError(422, "validation_failed", es.reservations.form.optionsError, {
          uncertain: false,
        });
      } else if (latestOptionsState.options.length === 0) {
        rateChoice = { choice: "pending" };
      } else {
        const matched = latestOptionsState.options.find(
          (opt) => rateChoiceKey(opt) === selectedRateKey,
        );
        if (!matched) {
          setRateSelectionError(es.reservations.form.rateSelectionRequiredError);
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.reservations.form.rateSelectionRequiredError,
            { uncertain: false },
          );
        }
        rateChoice = {
          choice: "authorized",
          id: matched.id,
          revision: matched.revision,
        };
      }

      if (mode === "edit" && existingReservation) {
        return {
          mode: "edit",
          reservationId: existingReservation.id,
          body: buildReviseReservationBody({
            expectedRevision: existingReservation.revision,
            route: existingReservation.routes[0],
            values,
            scheduledAt: check.scheduledAt,
            adults: check.adults,
            children: check.children,
            infants: check.infants,
            members: check.members,
            rateChoice: rateChoice as ReservationRateChoiceRevision,
            agencyPolicy: draftAgencyPolicy,
          }),
        };
      }

      return {
        mode: "create",
        body: buildCreateReservationBody({
          values,
          scheduledAt: check.scheduledAt,
          adults: check.adults,
          children: check.children,
          infants: check.infants,
          members: check.members,
          rateChoice: rateChoice as ReservationRateChoiceCreate,
          agencyPolicy: draftAgencyPolicy,
        }),
      };
    },
    onSubmitCommand: async (prepared, operationId) => {
      setRateConflictCode(null);
      setRateSelectionError("");
      try {
        return await writeMutation.mutateAsync({ prepared, operationId });
      } catch (error) {
        if (isReservationRateConflictError(error)) {
          setRateConflictCode(error.code);
          if (error.code !== "service_in_progress") {
            setSelectedRateKey("");
            if (error.code === "rate_selection_required") {
              setKeepFrozenRate(false);
            }
            void optionsQueryRefetchRef.current?.();
          }
          // Mark handled cleanly via rateConflictCode banner inside block 5 while preserving form inputs.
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
      watch,
      setValue,
      clearErrors,
      formState: { errors, isDirty },
    },
    pending,
    conflict,
  } = controller;

  const draftValues = watch();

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

  const effectiveDestinationPlace =
    selectedDestinationPlace?.id === draftValues.destination_id
      ? selectedDestinationPlace
      : destinationFallbackQuery.data?.id === draftValues.destination_id
        ? destinationFallbackQuery.data
        : null;

  const destinationZoneId = useMemo(() => {
    if (!draftValues.destination_id || !draftValues.date) return null;
    if (effectiveDestinationPlace) {
      const fromAssignments = resolvePlaceZoneOnDate(
        effectiveDestinationPlace.zone_assignments,
        draftValues.date,
      );
      if (fromAssignments !== null) return fromAssignments;
    }
    if (
      mode === "edit" &&
      existingRoute &&
      existingRoute.destination_id === draftValues.destination_id &&
      existingRoute.business_date === draftValues.date
    ) {
      return existingRoute.zone_id;
    }
    return null;
  }, [
    draftValues.date,
    draftValues.destination_id,
    effectiveDestinationPlace,
    existingRoute,
    mode,
  ]);

  const pricingInputsChanged = useMemo(() => {
    if (mode !== "edit" || !existingReservation) return false;
    return haveReservationPricingInputsChanged(existingReservation, draftValues);
  }, [draftValues, existingReservation, mode]);

  const pricingSignature = [
    draftValues.origin_id,
    draftValues.destination_id,
    destinationZoneId ?? "",
    draftValues.date,
    draftValues.mode,
    draftValues.adults,
    draftValues.children,
    draftValues.infants,
    draftValues.source === "agency" ? draftValues.agency_id : "",
  ].join("|");

  const prevPricingSignatureRef = useRef<string>(pricingSignature);
  const pricingChangedSinceMountRef = useRef(false);

  useEffect(() => {
    if (prevPricingSignatureRef.current !== pricingSignature) {
      prevPricingSignatureRef.current = pricingSignature;
      pricingChangedSinceMountRef.current = true;
      setSelectedRateKey("");
      setRateSelectionError("");
      setRateConflictCode(null);
      if (mode === "edit" && pricingInputsChanged) {
        setKeepFrozenRate(false);
      }
    }
  }, [mode, pricingInputsChanged, pricingSignature]);

  const totalPassengers =
    (parsePassengerField(draftValues.adults) ?? 0) +
    (parsePassengerField(draftValues.children) ?? 0) +
    (parsePassengerField(draftValues.infants) ?? 0);

  const shouldQueryOptions = Boolean(
    (!keepFrozenRate || mode === "create" || pricingInputsChanged) &&
      draftValues.origin_id &&
      draftValues.destination_id &&
      destinationZoneId &&
      draftValues.date &&
      draftValues.mode &&
      totalPassengers >= 1 &&
      (draftValues.source !== "agency" || draftValues.agency_id),
  );

  const optionsQuery = useQuery<TransferRateOptions>({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "rate-options",
      draftValues.origin_id,
      destinationZoneId ?? "",
      draftValues.mode,
      draftValues.date,
      totalPassengers,
      draftValues.source === "agency" ? draftValues.agency_id : "",
    ),
    queryFn: ({ signal }) =>
      ratesApi.getTransferRateOptions(
        membership,
        {
          origin_id: draftValues.origin_id,
          zone_id: destinationZoneId ?? "",
          mode: draftValues.mode,
          date: draftValues.date,
          passengers: totalPassengers,
          agency_id:
            draftValues.source === "agency" && draftValues.agency_id
              ? draftValues.agency_id
              : undefined,
        },
        signal,
      ),
    enabled: shouldQueryOptions,
  });

  optionsQueryRefetchRef.current = optionsQuery.refetch;
  const availableOptions = optionsQuery.data?.data ?? [];
  optionsStateRef.current = {
    isPending: optionsQuery.isPending,
    isError: optionsQuery.isError,
    options: availableOptions,
    destinationZoneId,
    resolvedAgencyPolicy,
    agencyPolicyPending:
      draftValues.source === "agency" &&
      Boolean(draftValues.agency_id) &&
      resolvedAgencyPolicy === null &&
      agencyDetailQuery.isPending,
    agencyPolicyError:
      draftValues.source === "agency" &&
      Boolean(draftValues.agency_id) &&
      resolvedAgencyPolicy === null &&
      agencyDetailQuery.isError,
    pricingInputsChanged,
  };

  // Origin options list (active + inactive current in edit)
  const rawOrigins = originsDirectoryQuery.data?.places ?? [];
  const originOptions = useMemo(() => {
    const activeOnly = rawOrigins.filter((item) => item.active);
    if (
      mode === "edit" &&
      effectiveOriginRecord &&
      !activeOnly.some((item) => item.id === effectiveOriginRecord.id)
    ) {
      return [effectiveOriginRecord, ...activeOnly];
    }
    return activeOnly;
  }, [effectiveOriginRecord, mode, rawOrigins]);

  const selectedOriginRecord =
    originOptions.find((item) => item.id === draftValues.origin_id) ??
    (effectiveOriginRecord?.id === draftValues.origin_id ? effectiveOriginRecord : undefined);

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
        originsDirectoryQuery.data?.byId.get(placeId)?.name ??
        (effectiveDestinationPlace?.id === placeId ? effectiveDestinationPlace.name : undefined) ??
        es.reservations.unavailableLabel,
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
      effectiveDestinationPlace,
      originsDirectoryQuery.data?.byId,
      representativesQuery.data,
      serverContactQuery.data,
      serverContactQuery.isPending,
      serverSnapshot?.agency_id,
      serverSnapshot?.agency_name,
    ],
  );

  const selectedRateOption = availableOptions.find(
    (option) => rateChoiceKey(option) === selectedRateKey,
  );
  const draftRateLabel =
    mode === "edit" && keepFrozenRate && !pricingInputsChanged
      ? formatReservationRateChoiceLabel(
          existingRoute?.rate_status === "authorized" ? existingRoute.rate : null,
        )
      : selectedRateOption
        ? formatReservationRateChoiceLabel(selectedRateOption)
        : shouldQueryOptions &&
            !optionsQuery.isPending &&
            !optionsQuery.isError &&
            availableOptions.length === 0
          ? es.reservations.pricing.ratePendingBadge
          : "—";

  const conflictComparison =
    conflict && serverSnapshot
      ? buildReservationConflictComparison(
          draftValues,
          serverSnapshot,
          conflictComparisonResolvers,
          { draftRateLabel },
        )
      : undefined;

  async function handleReloadLatest() {
    if (!existingReservation || !onReloadExisting) return;
    setReloadError("");
    try {
      const fresh =
        serverSnapshot ??
        (await reservationsApi.getReservation(membership, existingReservation.id));
      await queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "reservations") });
      if (fresh.type === "transfer") onReloadExisting(fresh);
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

  const existingInactivePlace: CatalogPlace | null =
    mode === "edit" && destinationFallbackQuery.data && !destinationFallbackQuery.data.active
      ? destinationFallbackQuery.data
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
      ? es.reservations.form.editHeading(existingReservation.code)
      : es.reservations.form.createHeading;

  return (
    <div className="business-page">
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
            <Link to="/app/reservaciones" className="button-link">
              <ArrowLeft aria-hidden="true" />
              {es.reservations.actions.backToList}
            </Link>
          )}
        </div>
      </div>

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
        <fieldset className="editor catalog-editor" disabled={pending}>
          <legend>{es.reservations.form.blocks.service}</legend>
          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={originSelectId}>{es.reservations.form.fields.origin_id}</label>
              <select
                id={originSelectId}
                className="input"
                aria-invalid={errors.origin_id ? "true" : undefined}
                aria-describedby={errors.origin_id ? originErrorId : originHelpId}
                {...register("origin_id")}
              >
                <option value="">{es.catalog.rates.originPickerEmptyOption}</option>
                {draftValues.origin_id &&
                  !originOptions.some((o) => o.id === draftValues.origin_id) && (
                    <option value={draftValues.origin_id}>
                      {originsDirectoryQuery.isPending || fallbackOriginQuery.isPending
                        ? es.catalog.rates.directoryLoadingLabel
                        : es.catalog.rates.directoryUnavailableName}
                    </option>
                  )}
                {originOptions.map((origin) => (
                  <option key={origin.id} value={origin.id}>
                    {origin.name}
                    {!origin.active ? ` (${es.catalog.places.statusInactive})` : ""}
                  </option>
                ))}
              </select>
              {errors.origin_id && (
                <p id={originErrorId} className="field-error" role="alert">
                  {errors.origin_id.message}
                </p>
              )}
              {originsDirectoryQuery.isError ? (
                <div id={originHelpId} className="zone-picker-error" role="alert">
                  <span>{es.catalog.rates.originPickerError}</span>
                  <Button onClick={() => void originsDirectoryQuery.refetch()}>
                    {es.catalog.actions.retry}
                  </Button>
                </div>
              ) : (
                !errors.origin_id && (
                  <p id={originHelpId} className="help">
                    {originsDirectoryQuery.isPending && originOptions.length === 0
                      ? es.catalog.rates.originPickerLoading
                      : selectedOriginRecord
                        ? selectedOriginRecord.type === "seaport"
                          ? es.catalog.places.types.seaport
                          : es.catalog.places.types.airport
                        : es.catalog.rates.originPickerHelp}
                  </p>
                )
              )}
            </div>

            <div className="field">
              <label htmlFor={modeSelectId}>{es.reservations.form.fields.mode}</label>
              <select id={modeSelectId} className="input" {...register("mode")}>
                <option value="private">{formatTransferModeLabel("private")}</option>
                <option value="shared">{formatTransferModeLabel("shared")}</option>
              </select>
            </div>
          </div>

          <div className="place-zone-subform">
            <LodgingPicker
              catalogApi={catalogApi}
              membership={membership}
              value={draftValues.destination_id}
              selectedPlace={effectiveDestinationPlace}
              currentInactivePlace={existingInactivePlace}
              disabled={pending}
              error={errors.destination_id?.message}
              onChange={(placeId) =>
                setValue("destination_id", placeId, { shouldDirty: true, shouldValidate: true })
              }
              onSelectPlace={setSelectedDestinationPlace}
            />
          </div>

          <div className="catalog-form-grid">
            <FormField
              label={es.reservations.form.fields.date}
              type="date"
              required
              error={errors.date?.message}
              {...register("date")}
            />
            <FormField
              label={es.reservations.form.fields.time}
              type="time"
              required
              hint={es.reservations.form.timeZoneHint}
              error={errors.time?.message}
              {...register("time")}
            />
            <FormField
              label={es.reservations.form.fields.flight}
              maxLength={20}
              hint={es.reservations.form.flightHint}
              error={errors.flight?.message}
              {...register("flight")}
            />
          </div>
        </fieldset>

        <fieldset className="editor catalog-editor" disabled={pending}>
          <legend>{es.reservations.form.blocks.holder}</legend>
          <div className="catalog-form-grid">
            <FormField
              label={es.reservations.form.fields.holder_name}
              required
              maxLength={160}
              error={errors.holder_name?.message}
              {...register("holder_name")}
            />
            <FormField
              label={es.reservations.form.fields.email}
              type="email"
              maxLength={254}
              error={errors.email?.message}
              {...register("email")}
            />
            <FormField
              label={es.reservations.form.fields.phone}
              type="tel"
              maxLength={40}
              error={errors.phone?.message}
              {...register("phone")}
            />
            <FormField
              label={es.reservations.form.fields.language}
              maxLength={2}
              placeholder="es"
              hint={es.reservations.form.languageHint}
              error={errors.language?.message}
              {...register("language")}
            />
          </div>
        </fieldset>

        <fieldset className="editor catalog-editor" disabled={pending}>
          <legend>{es.reservations.form.blocks.passengers}</legend>
          <div className="catalog-form-grid">
            <FormField
              label={es.reservations.form.fields.adults}
              type="number"
              min={0}
              max={999}
              required
              error={errors.adults?.message}
              {...register("adults")}
            />
            <FormField
              label={es.reservations.form.fields.children}
              type="number"
              min={0}
              max={999}
              required
              error={errors.children?.message}
              {...register("children")}
            />
            <FormField
              label={es.reservations.form.fields.infants}
              type="number"
              min={0}
              max={999}
              required
              error={errors.infants?.message}
              {...register("infants")}
            />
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
          <legend>{es.reservations.form.blocks.attribution}</legend>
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
                      <span className="label">{es.reservations.form.fields.agency_reference}</span>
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
                <option value="">{es.reservations.form.validation.representativeRequired}</option>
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
          <legend>{es.reservations.form.blocks.pricing}</legend>

          {rateConflictCode && (
            <div className="conflict-banner" role="alert">
              <div className="conflict-banner-body">
                <p>{es.reservations.form.conflicts[rateConflictCode]}</p>
              </div>
            </div>
          )}

          {mode === "edit" && keepFrozenRate && !pricingInputsChanged && existingRoute && (
            <div className="rate-frozen-box">
              <p className="status lab-notice" role="status">
                {existingRoute.rate_status === "pending"
                  ? es.reservations.form.keepPendingNotice
                  : es.reservations.form.keepFrozenNotice}
              </p>
              <dl className="context-details">
                <dt>{es.reservations.detail.appliedRateLabel}</dt>
                <dd>
                  {existingRoute.rate
                    ? `${existingRoute.rate.vehicle} · ${formatReservationRateSummary(existingRoute.rate)}`
                    : es.reservations.pricing.ratePendingBadge}
                </dd>
                <dt>{es.reservations.detail.totalLabel}</dt>
                <dd>
                  <strong>{formatReservationRouteTotal(existingRoute)}</strong>
                </dd>
              </dl>
              <div className="actions">
                <Button onClick={() => setKeepFrozenRate(false)}>
                  {es.reservations.actions.consultCurrentRates}
                </Button>
              </div>
            </div>
          )}

          {(!keepFrozenRate || mode === "create" || pricingInputsChanged) && (
            <div className="rate-options-box">
              {mode === "edit" && pricingInputsChanged && (
                <p className="status lab-notice" role="status">
                  {es.reservations.form.rateChangedParamsNotice}
                </p>
              )}

              {mode === "edit" && !pricingInputsChanged && !keepFrozenRate && (
                <div className="actions">
                  <Button
                    onClick={() => {
                      setKeepFrozenRate(true);
                      setSelectedRateKey("");
                      setRateSelectionError("");
                    }}
                  >
                    {existingRoute?.rate_status === "pending"
                      ? es.reservations.actions.keepPendingRate
                      : es.reservations.actions.keepFrozenRate}
                  </Button>
                </div>
              )}

              {draftValues.destination_id && draftValues.date && !destinationZoneId && (
                <p className="status lab-notice" role="status">
                  {es.reservations.form.lodgingNoZoneNotice}
                </p>
              )}

              {shouldQueryOptions && optionsQuery.isPending && (
                <p className="help" role="status">
                  {es.reservations.form.optionsLoading}
                </p>
              )}

              {shouldQueryOptions && optionsQuery.isError && (
                <div className="zone-picker-error" role="alert">
                  <span>{es.reservations.form.optionsError}</span>
                  <Button onClick={() => void optionsQuery.refetch()}>
                    {es.catalog.actions.retry}
                  </Button>
                </div>
              )}

              {shouldQueryOptions &&
                !optionsQuery.isPending &&
                !optionsQuery.isError &&
                availableOptions.length === 0 && (
                  <div className="status lab-notice" role="status">
                    <strong>{es.reservations.pricing.ratePendingBadge}:</strong>{" "}
                    {es.reservations.form.optionsEmptyPendingNotice}
                  </div>
                )}

              {shouldQueryOptions &&
                !optionsQuery.isPending &&
                !optionsQuery.isError &&
                availableOptions.length > 0 && (
                  <div className="rate-options-list">
                    <p>{es.reservations.form.optionsPromptNotice}</p>
                    <p className="help">{es.reservations.form.noPreselectedHint}</p>
                    {availableOptions.map((option) => {
                      const key = rateChoiceKey(option);
                      return (
                        <label key={key} className="rate-option-card">
                          <input
                            type="radio"
                            name="transfer_rate_option"
                            value={key}
                            checked={selectedRateKey === key}
                            onChange={() => {
                              setSelectedRateKey(key);
                              setRateSelectionError("");
                              setRateConflictCode(null);
                            }}
                          />
                          <span>{formatPreSaveOptionDisplay(option)}</span>
                        </label>
                      );
                    })}
                    {selectedRateOption && (
                      <p className="status lab-notice" role="status">
                        {es.reservations.form.preSaveRateDisplay(
                          `${selectedRateOption.amount} ${selectedRateOption.currency} ${
                            selectedRateOption.charge_unit === "service"
                              ? es.catalog.rates.units.serviceLong
                              : es.catalog.rates.units.personLong
                          }`,
                        )}
                      </p>
                    )}
                    {rateSelectionError && (
                      <p className="field-error" role="alert">
                        {rateSelectionError}
                      </p>
                    )}
                  </div>
                )}
            </div>
          )}
        </fieldset>

        <fieldset className="editor catalog-editor" disabled={pending}>
          <legend>{es.reservations.form.blocks.notes}</legend>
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
              <label htmlFor={internalNotesId}>{es.reservations.form.fields.internal_notes}</label>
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
            pending={pending}
            pendingLabel={es.patterns.form.submitting}
          >
            {es.catalog.actions.save}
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
            <Link to="/app/reservaciones" className="button-link">
              {es.catalog.actions.cancelForm}
            </Link>
          )}
        </div>
      </ValidatedForm>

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

function ReservationReadOnlyPanel({
  reservation,
  headingRef,
}: {
  reservation: Reservation;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.reservations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.reservations.form.editHeading(reservation.code)}
          </h1>
        </div>
      </div>
      <StatePanel
        kind="empty"
        title={
          reservation.type === "excursion"
            ? es.reservations.excursion.editUnavailable
            : es.reservations.detail.multipleRoutesEditNotice
        }
      />
      <div className="actions">
        <Link
          to="/app/reservaciones/$reservationId"
          params={{ reservationId: reservation.id }}
          className="button-link primary"
        >
          {es.reservations.actions.view}
        </Link>
        <Link to="/app/reservaciones" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {es.reservations.actions.backToList}
        </Link>
      </div>
    </div>
  );
}

function ReservationEditHost({
  initialRecord,
  onSuccessSaved,
  reservationsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  membership,
  csrfToken,
  headingRef,
}: {
  initialRecord: TransferReservation;
  onSuccessSaved: (saved: Reservation) => void;
  reservationsApi: ReservationsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  // Pin the edit base record on mount so background refetches preserve typed draft,
  // idempotency state, and expected_revision until "Cargar última versión" is requested.
  const [baseRecord, setBaseRecord] = useState<TransferReservation>(initialRecord);
  const [reloadSeq, setReloadSeq] = useState(0);

  if (baseRecord.routes.length > 1) {
    return <ReservationReadOnlyPanel reservation={baseRecord} headingRef={headingRef} />;
  }

  return (
    <ReservationFormInner
      key={`edit:${baseRecord.id}:${reloadSeq}`}
      mode="edit"
      existingReservation={baseRecord}
      onReloadExisting={(fresh) => {
        setBaseRecord(fresh);
        setReloadSeq((n) => n + 1);
      }}
      onSuccessSaved={onSuccessSaved}
      reservationsApi={reservationsApi}
      catalogApi={catalogApi}
      partiesApi={partiesApi}
      ratesApi={ratesApi}
      membership={membership}
      csrfToken={csrfToken}
      headingRef={headingRef}
    />
  );
}

export function ReservationFormView({
  mode,
  reservationId,
  reservationsApi,
  catalogApi,
  partiesApi,
  ratesApi,
  membership,
  csrfToken,
  headingRef,
}: {
  mode: "create" | "edit";
  reservationId?: string;
  reservationsApi: ReservationsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  ratesApi: RatesApi;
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

  const handleSuccessSaved = useCallback(
    (saved: Reservation) => {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "reservations") });
      if (mode === "create") {
        setCreatedReservation(saved);
      } else {
        void navigate({
          to: "/app/reservaciones/$reservationId",
          params: { reservationId: saved.id },
        });
      }
    },
    [membership, mode, navigate, queryClient],
  );

  if (mode === "create" && createdReservation) {
    const createdRoute =
      createdReservation.type === "transfer" ? createdReservation.routes[0] : undefined;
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
                  createdRoute?.rate_status,
                  createdRoute?.total_status,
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
            <Link to="/app/reservaciones" className="button-link">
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
    const initialRecord = existingQuery.data;
    if (!initialRecord) {
      if (existingQuery.isPending) {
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
                title={es.reservations.notFoundTitle}
                description={es.reservations.notFoundDescription}
              />
              <div className="actions">
                <Link to="/app/reservaciones" className="button-link">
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

    if (initialRecord.type === "excursion" || initialRecord.routes.length > 1) {
      return <ReservationReadOnlyPanel reservation={initialRecord} headingRef={headingRef} />;
    }

    return (
      <ReservationEditHost
        key={initialRecord.id}
        initialRecord={initialRecord}
        onSuccessSaved={handleSuccessSaved}
        reservationsApi={reservationsApi}
        catalogApi={catalogApi}
        partiesApi={partiesApi}
        ratesApi={ratesApi}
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
      existingReservation={null}
      onSuccessSaved={handleSuccessSaved}
      reservationsApi={reservationsApi}
      catalogApi={catalogApi}
      partiesApi={partiesApi}
      ratesApi={ratesApi}
      membership={membership}
      csrfToken={csrfToken}
      headingRef={headingRef}
    />
  );
}
