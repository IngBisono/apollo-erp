import { useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Clock } from "lucide-react";
import { Fragment, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { CatalogApi, CatalogPlace, CatalogPlaceType } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import type { OperationsApi, OperationUnplannedService } from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { LodgingPicker } from "../reservations/LodgingPicker";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { extractSantoDomingoDateTime } from "../reservations/santo-domingo-time";
import {
  formatOperationDateTime,
  formatOperationLanguage,
  formatOperationModeSummary,
} from "./operations-helpers";
import {
  buildUnplannedCommand,
  EVIDENCE_KINDS,
  emptyUnplannedForm,
  formatEvidence,
  type UnplannedCommandBody,
  type UnplannedFormValues,
} from "./unplanned-helpers";
import { useErrorFocus } from "./use-error-focus";

const copy = es.operations.unplanned;
const texts = copy.register;
const fields = es.reservations.form.fields;
const placeTypes = ["airport", "seaport", "lodging", "point_of_interest"] as const;
const DIRTY_SOURCE = "unplanned-register";

function PlaceField({
  catalogApi,
  membership,
  legend,
  label,
  value,
  place,
  initialType,
  error,
  onPlace,
  onChange,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  legend: string;
  label: string;
  value: string;
  place: CatalogPlace | null;
  initialType: CatalogPlaceType;
  error?: string;
  onPlace: (place: CatalogPlace | null) => void;
  onChange: (placeId: string) => void;
}) {
  const typeId = useId();
  const [type, setType] = useState<CatalogPlaceType>(place?.type ?? initialType);
  return (
    <fieldset className="rate-options-box">
      <legend>{legend}</legend>
      <div className="field">
        <label htmlFor={typeId}>{texts.placeType}</label>
        <select
          id={typeId}
          className="input"
          value={type}
          onChange={(event) => {
            setType(event.target.value as CatalogPlaceType);
            onPlace(null);
            onChange("");
          }}
        >
          {placeTypes.map((item) => (
            <option key={item} value={item}>
              {es.catalog.places.types[item]}
            </option>
          ))}
        </select>
      </div>
      <LodgingPicker
        catalogApi={catalogApi}
        membership={membership}
        value={value}
        placeType={type}
        selectedPlace={place}
        label={label}
        error={error}
        onSelectPlace={onPlace}
        onChange={onChange}
      />
    </fieldset>
  );
}

function ReviewSummary({
  body,
  originName,
  destinationName,
}: {
  body: UnplannedCommandBody;
  originName: string;
  destinationName: string;
}) {
  const empty = es.operations.detail.emptyValue;
  const rows: readonly (readonly [string, string])[] = [
    [texts.originLegend, copy.origins[body.origin]],
    [texts.leadName, body.lead_name],
    [
      es.operations.columns.passengers,
      formatPassengersCompact(body.adults, body.children, body.infants),
    ],
    [es.operations.detail.phoneLabel, body.phone ?? empty],
    [es.operations.detail.languageLabel, formatOperationLanguage(body.language)],
    [texts.originPlaceLegend, originName],
    [texts.destinationPlaceLegend, destinationName],
    [es.operations.detail.scheduledAtLabel, formatOperationDateTime(body.scheduled_at)],
    [es.operations.columns.mode, formatOperationModeSummary(body.mode)],
    [es.operations.columns.flight, body.flight ?? empty],
    [
      copy.detail.claimedAgencyLabel,
      body.claimed_agency_name ? copy.detail.unverified(body.claimed_agency_name) : empty,
    ],
    [copy.detail.internalNoteLabel, body.internal_note ?? empty],
    [texts.authorizedBy, body.authorized_by],
    [texts.authorizationReason, body.authorization_reason],
    [copy.detail.evidenceLabel, formatEvidence(body.evidence)],
    [copy.detail.evidenceNoteLabel, body.evidence.note ?? empty],
  ];
  return (
    <div className="reservation-detail-grid">
      {[rows.slice(0, 5), rows.slice(5, 10), rows.slice(10)].map((group) => (
        <dl key={group[0]?.[0]} className="context-details">
          {group.map(([label, value]) => (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      ))}
    </div>
  );
}

export function UnplannedRegisterView({
  operationsApi,
  catalogApi,
  membership,
  csrfToken,
  headingRef,
}: {
  operationsApi: OperationsApi;
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const [reviewing, setReviewing] = useState<UnplannedCommandBody | null>(null);
  const [invalidAttempts, setInvalidAttempts] = useState(0);
  const [originPlace, setOriginPlace] = useState<CatalogPlace | null>(null);
  const [destinationPlace, setDestinationPlace] = useState<CatalogPlace | null>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const formTopRef = useRef<HTMLParagraphElement>(null);
  const savedRef = useRef(false);

  const controller = useServerValidatedForm<
    UnplannedFormValues,
    OperationUnplannedService,
    UnplannedCommandBody
  >({
    defaultValues: emptyUnplannedForm,
    prepareCommandPayload: (values) => {
      const { errors, body } = buildUnplannedCommand(values);
      if (body) return body;
      // Only time can invalidate reviewed data: the admitted dates move with the clock.
      setReviewing(null);
      throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
        fieldErrors: errors as Record<string, string>,
        uncertain: false,
      });
    },
    onSubmitCommand: async (body, operationId) => {
      try {
        return await operationsApi.registerUnplannedService(membership, csrfToken, {
          operation_id: operationId,
          ...body,
        });
      } catch (error) {
        if (error instanceof ApiRequestError && !error.uncertain && !error.fieldErrors) {
          const message =
            error.status === 422
              ? texts.rejected422
              : error.status === 403
                ? texts.deniedDescription
                : null;
          if (message) {
            throw new ApiRequestError(error.status, error.code, message, { uncertain: false });
          }
        }
        throw error;
      }
    },
    onSuccess: (service) => {
      savedRef.current = true;
      queryClient.setQueryData(
        scopedQueryKey(membership, "operations", "detail", service.id),
        service,
      );
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
      void navigate({
        to: "/app/operaciones/$serviceId",
        params: { serviceId: service.id },
        replace: true,
      });
    },
  });

  const { form, pending } = controller;
  const { errors, isDirty, submitCount } = form.formState;
  const { register, setValue, setError, clearErrors, getValues, watch } = form;
  const values = watch();
  const containerRef = useErrorFocus<HTMLDivElement>(invalidAttempts + submitCount);

  const unsaved = useUnsavedChangesRegistry(DIRTY_SOURCE, isDirty);
  const blocker = useBlocker({
    shouldBlockFn: () => isDirty && !savedRef.current,
    withResolver: true,
    enableBeforeUnload: isDirty,
  });

  useEffect(() => {
    const subscription = watch((_, { name }) => {
      if (name) clearErrors(name);
    });
    return () => subscription.unsubscribe();
  }, [clearErrors, watch]);

  const isReviewing = reviewing !== null;
  useEffect(() => {
    if (isReviewing) reviewHeadingRef.current?.focus();
  }, [isReviewing]);

  function openReview() {
    clearErrors();
    controller.resetFeedback();
    const result = buildUnplannedCommand(getValues());
    if (result.body) {
      setReviewing(result.body);
      return;
    }
    for (const [field, message] of Object.entries(result.errors)) {
      setError(field as keyof UnplannedFormValues, { type: "validate", message });
    }
    setInvalidAttempts((count) => count + 1);
  }

  function backToEdit() {
    setReviewing(null);
    window.requestAnimationFrame(() => formTopRef.current?.focus());
  }

  function fillNow() {
    const now = extractSantoDomingoDateTime(new Date().toISOString());
    if (!now) return;
    setValue("date", now.date, { shouldDirty: true });
    setValue("time", now.time, { shouldDirty: true });
  }

  const groupError = (field: "origin" | "evidence" | "evidence_kinds") =>
    errors[field] && (
      <p id={`${id}-${field}-error`} className="field-error" role="alert">
        {errors[field]?.message}
      </p>
    );
  const groupProps = (field: "origin" | "evidence" | "evidence_kinds") => ({
    "data-invalid": errors[field] ? "true" : undefined,
    "aria-describedby": errors[field] ? `${id}-${field}-error` : undefined,
  });
  const textArea = (
    field: "internal_note" | "authorization_reason" | "evidence_note",
    label: string,
    maxLength: number,
    required = false,
  ) => (
    <div className="field">
      <label htmlFor={`${id}-${field}`}>{label}</label>
      <textarea
        id={`${id}-${field}`}
        className="input"
        rows={2}
        maxLength={maxLength}
        aria-required={required}
        aria-invalid={errors[field] ? "true" : undefined}
        aria-describedby={errors[field] ? `${id}-${field}-error` : undefined}
        {...register(field)}
      />
      {errors[field] && (
        <p id={`${id}-${field}-error`} className="field-error" role="alert">
          {errors[field]?.message}
        </p>
      )}
    </div>
  );
  const input = (
    field: Exclude<
      keyof UnplannedFormValues,
      "origin" | "origin_id" | "destination_id" | "mode" | "evidence" | "evidence_kinds"
    >,
    props: Omit<Parameters<typeof FormField>[0], "error">,
  ) => (
    <div className="field">
      <FormField {...props} error={errors[field]?.message} {...register(field)} />
    </div>
  );

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {texts.title}
          </h1>
          <p className="muted">{texts.subtitle}</p>
        </div>
        <div className="actions">
          <Link to="/app/operaciones" className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.operations.actions.backToBoard}
          </Link>
        </div>
      </div>

      <p ref={formTopRef} tabIndex={-1} className="status lab-notice">
        {texts.permanentNotice}
      </p>

      <div ref={containerRef}>
        <ValidatedForm
          controller={controller}
          className="reservation-form-stack"
          aria-label={texts.title}
          conflictTitle={texts.conflictTitle}
          conflictDescription={texts.conflictDescription}
        >
          {reviewing ? (
            <section className="editor catalog-editor" aria-labelledby={`${id}-review`}>
              <h2 id={`${id}-review`} ref={reviewHeadingRef} tabIndex={-1}>
                {texts.reviewHeading}
              </h2>
              <p>{texts.reviewDescription}</p>
              <ReviewSummary
                body={reviewing}
                originName={originPlace?.name ?? es.reservations.unavailableLabel}
                destinationName={destinationPlace?.name ?? es.reservations.unavailableLabel}
              />
              <div className="actions">
                <Button disabled={pending} onClick={backToEdit}>
                  {texts.backToEdit}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  pending={pending}
                  pendingLabel={es.patterns.form.submitting}
                >
                  {texts.confirm}
                </Button>
              </div>
            </section>
          ) : (
            <>
              <fieldset className="editor catalog-editor" {...groupProps("origin")}>
                <legend>{texts.originLegend}</legend>
                {(["go_show", "agency_urgent"] as const).map((origin) => (
                  <label key={origin} className="rate-option-card">
                    <input type="radio" value={origin} {...register("origin")} />
                    <span>
                      <strong>{copy.origins[origin]}</strong>
                      <span className="rate-option-terms">{texts.originHints[origin]}</span>
                    </span>
                  </label>
                ))}
                {groupError("origin")}
              </fieldset>

              <fieldset className="editor catalog-editor">
                <legend>{texts.peopleLegend}</legend>
                <div className="catalog-form-grid">
                  {input("lead_name", { label: texts.leadName, required: true, maxLength: 160 })}
                  {input("phone", { label: fields.phone, type: "tel", maxLength: 40 })}
                  {input("language", {
                    label: fields.language,
                    maxLength: 2,
                    placeholder: "es",
                    hint: es.reservations.form.languageHint,
                  })}
                </div>
                <div className="catalog-form-grid">
                  {(["adults", "children", "infants"] as const).map((field) => (
                    <div key={field}>
                      {input(field, {
                        label: fields[field],
                        type: "number",
                        min: 0,
                        max: 999,
                        required: true,
                      })}
                    </div>
                  ))}
                </div>
              </fieldset>

              <fieldset className="editor catalog-editor">
                <legend>{texts.routeLegend}</legend>
                <div className="catalog-form-grid">
                  <PlaceField
                    catalogApi={catalogApi}
                    membership={membership}
                    legend={texts.originPlaceLegend}
                    label={es.reservations.routes.origin}
                    value={values.origin_id}
                    place={originPlace}
                    initialType="airport"
                    error={errors.origin_id?.message}
                    onPlace={setOriginPlace}
                    onChange={(value) => setValue("origin_id", value, { shouldDirty: true })}
                  />
                  <PlaceField
                    catalogApi={catalogApi}
                    membership={membership}
                    legend={texts.destinationPlaceLegend}
                    label={es.reservations.routes.destination}
                    value={values.destination_id}
                    place={destinationPlace}
                    initialType="lodging"
                    error={errors.destination_id?.message}
                    onPlace={setDestinationPlace}
                    onChange={(value) => setValue("destination_id", value, { shouldDirty: true })}
                  />
                </div>
                <div className="no-show-datetime-row">
                  {input("date", { label: texts.dateLabel, type: "date", required: true })}
                  {input("time", {
                    label: texts.timeLabel,
                    type: "time",
                    required: true,
                    hint: es.reservations.form.timeZoneHint,
                  })}
                  <div className="no-show-now-action">
                    <Button
                      aria-label={es.operations.noShow.nowButtonAria(texts.nowField)}
                      onClick={fillNow}
                    >
                      <Clock size={14} aria-hidden="true" />
                      <span>{es.operations.noShow.nowButton}</span>
                    </Button>
                  </div>
                </div>
                <div className="catalog-form-grid">
                  <div className="field">
                    <label htmlFor={`${id}-mode`}>{fields.mode}</label>
                    <select id={`${id}-mode`} className="input" {...register("mode")}>
                      <option value="private">{formatOperationModeSummary("private")}</option>
                      <option value="shared">{formatOperationModeSummary("shared")}</option>
                    </select>
                  </div>
                  {input("flight", { label: fields.flight, maxLength: 20 })}
                </div>
              </fieldset>

              <fieldset className="editor catalog-editor">
                <legend>{texts.authorizationLegend}</legend>
                {input("authorized_by", {
                  label: texts.authorizedBy,
                  hint: texts.authorizedByHint,
                  required: true,
                  maxLength: 160,
                })}
                {textArea("authorization_reason", texts.authorizationReason, 500, true)}
              </fieldset>

              <fieldset className="editor catalog-editor" {...groupProps("evidence")}>
                <legend>{texts.evidenceLegend}</legend>
                <div className="source-selector-row">
                  <label className="catalog-checkbox">
                    <input type="radio" value="available" {...register("evidence")} />
                    <span>{texts.evidenceAvailable}</span>
                  </label>
                  <label className="catalog-checkbox">
                    <input type="radio" value="none" {...register("evidence")} />
                    <span>{texts.evidenceNone}</span>
                  </label>
                </div>
                {groupError("evidence")}
                {values.evidence === "available" && (
                  <fieldset className="rate-options-box" {...groupProps("evidence_kinds")}>
                    <legend>{texts.evidenceKindsLegend}</legend>
                    <div className="party-services-options">
                      {EVIDENCE_KINDS.map((kind) => (
                        <label key={kind} className="catalog-checkbox">
                          <input type="checkbox" value={kind} {...register("evidence_kinds")} />
                          <span>{copy.evidenceKinds[kind]}</span>
                        </label>
                      ))}
                    </div>
                    {groupError("evidence_kinds")}
                  </fieldset>
                )}
                {textArea("evidence_note", texts.evidenceNote, 500)}
              </fieldset>

              <fieldset className="editor catalog-editor">
                <legend>{texts.claimLegend}</legend>
                {input("claimed_agency_name", {
                  label: texts.claimedAgency,
                  hint: texts.claimedAgencyHint,
                  maxLength: 160,
                })}
                {textArea("internal_note", texts.internalNote, 2000)}
              </fieldset>

              <div className="actions">
                <Button variant="primary" disabled={pending} onClick={openReview}>
                  {texts.review}
                </Button>
                <Link to="/app/operaciones" className="button-link">
                  {es.catalog.actions.cancelForm}
                </Link>
              </div>
            </>
          )}
        </ValidatedForm>
      </div>

      {blocker.status === "blocked" && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) blocker.reset();
          }}
          title={es.patterns.unsavedChanges.title}
          description={es.patterns.unsavedChanges.description}
          confirmLabel={es.patterns.unsavedChanges.confirmLeave}
          cancelLabel={es.patterns.unsavedChanges.cancelStay}
          tone="danger"
          onConfirm={() => {
            unsaved.setDirty(DIRTY_SOURCE, false);
            blocker.proceed();
          }}
        />
      )}
    </div>
  );
}
