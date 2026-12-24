import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import type { CatalogApi } from "../../api/catalog-api";
import type { ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { ExcursionReservation } from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { es } from "../../i18n/es";
import type { useExcursionReservation } from "./excursion-reservation";
import { LodgingPicker } from "./LodgingPicker";
import { formatReservationRouteTotal, type ReservationFormValues } from "./reservation-helpers";

const copy = es.reservations.excursion;

export function ExcursionReservationFields({
  api,
  catalogApi,
  membership,
  form,
  draft,
  existing,
  model,
  pending,
}: {
  api: ExcursionsApi;
  catalogApi: CatalogApi;
  membership: Membership;
  form: UseFormReturn<ReservationFormValues>;
  draft: ReservationFormValues["excursion"];
  existing?: ExcursionReservation;
  model: ReturnType<typeof useExcursionReservation>;
  pending: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [committedSearch, setCommittedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [supplierNotice, setSupplierNotice] = useState(false);
  const {
    register,
    setValue,
    clearErrors,
    formState: { errors },
  } = form;
  const saved = existing?.excursion;
  const editValues = { shouldDirty: true } as const;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setCommittedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const list = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "active-excursions",
      committedSearch,
      page,
    ),
    queryFn: ({ signal }) =>
      api.listExcursions(
        membership,
        {
          active: "true",
          name: committedSearch,
          page,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });
  const entries = list.data?.data.filter((excursion) => excursion.active) ?? [];
  const currentName =
    draft.excursion_id === saved?.excursion_id
      ? saved.excursion_name
      : model.excursionQuery.data?.name;
  const currentMissing =
    draft.excursion_id && !entries.some((entry) => entry.id === draft.excursion_id);
  const shifts = model.availability.data?.shifts ?? [];
  // Keeps the chosen shift readable while availability reloads or once it is no longer offered.
  const configuredShift = model.excursionQuery.data?.shifts.find(
    (shift) => shift.id === draft.shift_id,
  );
  const unlistedShift = shifts.some((shift) => shift.id === draft.shift_id)
    ? undefined
    : draft.excursion_id === saved?.excursion_id && draft.shift_id === saved?.shift_id
      ? { name: saved.shift_name, time: saved.shift_time }
      : configuredShift && { name: configuredShift.name, time: configuredShift.departure_time };

  useEffect(() => {
    if (model.supplierCleared) {
      setValue("excursion.supplier_id", "", { shouldDirty: true });
      setSupplierNotice(true);
    }
  }, [model.supplierCleared, setValue]);

  const fieldError = (
    field: "excursion_id" | "service_date" | "shift_id" | "supplier_id" | "details",
  ) => model.fieldErrors[`excursion.${field}`] ?? errors.excursion?.[field]?.message;

  return (
    <>
      <fieldset className="editor catalog-editor" disabled={pending}>
        <legend>{copy.blocks.service}</legend>
        <div className="zone-picker">
          <div className="field">
            <FormField
              label={copy.search}
              type="search"
              value={search}
              maxLength={160}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-product`}>{copy.label}</label>
            <select
              id={`${id}-product`}
              className="input"
              required
              value={draft.excursion_id}
              aria-invalid={!!fieldError("excursion_id")}
              aria-describedby={fieldError("excursion_id") ? `${id}-product-error` : undefined}
              {...register("excursion.excursion_id", {
                onChange: () => {
                  setValue("excursion.shift_id", "", editValues);
                  setValue("excursion.pendingSignature", "", editValues);
                  setSupplierNotice(false);
                  clearErrors("excursion");
                },
              })}
            >
              <option value="">{copy.select}</option>
              {currentMissing && (
                <option value={draft.excursion_id}>
                  {currentName ?? es.reservations.unavailableLabel}
                </option>
              )}
              {entries.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.id === saved?.excursion_id ? saved.excursion_name : entry.name}
                </option>
              ))}
            </select>
            {fieldError("excursion_id") && (
              <p id={`${id}-product-error`} className="field-error">
                {fieldError("excursion_id")}
              </p>
            )}
            {list.isPending && (
              <p className="help" role="status">
                {es.reservations.loadingTitle}
              </p>
            )}
            {list.isError && (
              <div className="zone-picker-error" role="alert">
                <span>{es.catalog.excursions.errorTitle}</span>
                <Button onClick={() => void list.refetch()}>{es.catalog.actions.retry}</Button>
              </div>
            )}
            {list.isSuccess && !entries.length && <p className="help">{copy.noResults}</p>}
            {(page > 1 || list.data?.has_more) && (
              <div className="actions">
                <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  {es.catalog.places.zonePickerPrev}
                </Button>
                <Button disabled={!list.data?.has_more} onClick={() => setPage(page + 1)}>
                  {es.catalog.places.zonePickerNext}
                </Button>
              </div>
            )}
          </div>
        </div>
        <div className="catalog-form-grid">
          <div className="field">
            <FormField
              label={copy.date}
              type="date"
              min="2000-01-01"
              max="2099-12-31"
              required
              error={fieldError("service_date")}
              {...register("excursion.service_date")}
            />
            {model.canCheck && model.availabilityChanged && model.availability.isPending && (
              <p className="help" role="status">
                {copy.checking}
              </p>
            )}
            {model.canCheck && model.availabilityChanged && model.availability.isError && (
              <div className="zone-picker-error" role="alert">
                <span>{es.catalog.excursions.checker.availabilityErrorTitle}</span>
                <Button onClick={() => void model.availability.refetch()}>
                  {es.catalog.actions.retry}
                </Button>
              </div>
            )}
          </div>
          <div className="field">
            <label htmlFor={`${id}-shift`}>{copy.shift}</label>
            <select
              id={`${id}-shift`}
              className="input"
              required
              value={draft.shift_id}
              aria-invalid={!!fieldError("shift_id")}
              aria-describedby={fieldError("shift_id") ? `${id}-shift-error` : undefined}
              {...register("excursion.shift_id")}
            >
              <option value="">{copy.selectShift}</option>
              {unlistedShift && (
                <option value={draft.shift_id} disabled={model.availabilityChanged}>
                  {unlistedShift.name} · {unlistedShift.time}
                </option>
              )}
              {shifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {shift.name} · {shift.departure_time}
                </option>
              ))}
            </select>
            {fieldError("shift_id") && (
              <p id={`${id}-shift-error`} className="field-error">
                {fieldError("shift_id")}
              </p>
            )}
          </div>
          {model.canReadSuppliers && (
            <div className="field">
              <label htmlFor={`${id}-supplier`}>{copy.supplier}</label>
              <select
                id={`${id}-supplier`}
                className="input"
                value={model.supplier}
                aria-invalid={!!fieldError("supplier_id")}
                aria-describedby={`${id}-supplier-help${fieldError("supplier_id") ? ` ${id}-supplier-error` : ""}`}
                {...register("excursion.supplier_id", { onChange: () => setSupplierNotice(false) })}
              >
                <option value="">{copy.unassigned}</option>
                {draft.supplier_id &&
                  !model.suppliers.some((item) => item.id === draft.supplier_id) && (
                    <option value={draft.supplier_id} disabled>
                      {model.excursionQuery.isPending
                        ? es.catalog.rates.directoryLoadingLabel
                        : es.reservations.unavailableLabel}
                    </option>
                  )}
                {model.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name ?? es.reservations.unavailableLabel}
                  </option>
                ))}
              </select>
              <p className="help" id={`${id}-supplier-help`}>
                {copy.supplierHelp}
              </p>
              {supplierNotice && (
                <p role="status" className="help">
                  {copy.supplierCleared}
                </p>
              )}
              {model.excursionQuery.isError && (
                <div className="zone-picker-error" role="alert">
                  <span>{es.catalog.excursions.errorTitle}</span>
                  <Button onClick={() => void model.excursionQuery.refetch()}>
                    {es.catalog.actions.retry}
                  </Button>
                </div>
              )}
              {fieldError("supplier_id") && (
                <p id={`${id}-supplier-error`} className="field-error">
                  {fieldError("supplier_id")}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="field">
          <label htmlFor={`${id}-details`}>{copy.details}</label>
          <textarea
            id={`${id}-details`}
            className="input"
            rows={3}
            maxLength={2000}
            aria-invalid={!!fieldError("details")}
            aria-describedby={`${id}-details-help${fieldError("details") ? ` ${id}-details-error` : ""}`}
            {...register("excursion.details")}
          />
          <p className="help" id={`${id}-details-help`}>
            {copy.detailsHelp}
          </p>
          {fieldError("details") && (
            <p id={`${id}-details-error`} className="field-error">
              {fieldError("details")}
            </p>
          )}
        </div>
      </fieldset>
      <fieldset className="editor catalog-editor" disabled={pending}>
        <legend>{copy.blocks.pickup}</legend>
        <LodgingPicker
          catalogApi={catalogApi}
          membership={membership}
          label={copy.lodging}
          value={draft.lodging_id}
          onChange={(value) => {
            setValue("excursion.lodging_id", value, editValues);
            clearErrors("excursion.lodging_id");
          }}
          error={errors.excursion?.lodging_id?.message}
        />
        {model.pickupDeferred ? (
          <p className="help" role="status">
            {copy.recalculated}
          </p>
        ) : model.pickupEnabled && model.pickup.isPending ? (
          <p className="help" role="status">
            {es.reservations.loadingTitle}
          </p>
        ) : model.pickupEnabled && model.pickup.isError ? (
          <div className="zone-picker-error" role="alert">
            <span>{es.catalog.excursions.checker.pickupErrorTitle}</span>
            <Button onClick={() => void model.pickup.refetch()}>{es.catalog.actions.retry}</Button>
          </div>
        ) : (
          (!model.time || !model.location) && (
            <p className="help" role="status">
              {copy.pickupPending}
            </p>
          )
        )}
        <div className="catalog-form-grid excursion-pickup-grid">
          <div className="field">
            {draft.modifyTime ? (
              <FormField
                key="manual-time"
                label={copy.pickupTime}
                type="time"
                hint={copy.manual}
                error={errors.excursion?.pickup?.time?.message}
                {...register("excursion.pickup.time")}
              />
            ) : (
              <FormField
                key="configured-time"
                label={copy.pickupTime}
                value={model.time}
                readOnly
              />
            )}
            <label className="catalog-checkbox">
              <input
                type="checkbox"
                {...register("excursion.modifyTime", {
                  onChange: (event) => {
                    setValue(
                      "excursion.pickup.time",
                      event.target.checked ? model.time : "",
                      editValues,
                    );
                    clearErrors("excursion.pickup.time");
                  },
                })}
              />{" "}
              {copy.modifyTime}
            </label>
          </div>
          <div className="field">
            {draft.modifyLocation ? (
              <FormField
                key="manual-location"
                label={copy.pickupLocation}
                maxLength={200}
                hint={copy.manual}
                error={errors.excursion?.pickup?.location?.message}
                {...register("excursion.pickup.location")}
              />
            ) : (
              <FormField
                key="configured-location"
                label={copy.pickupLocation}
                value={model.location}
                readOnly
              />
            )}
            <label className="catalog-checkbox">
              <input
                type="checkbox"
                {...register("excursion.modifyLocation", {
                  onChange: (event) => {
                    setValue(
                      "excursion.pickup.location",
                      event.target.checked ? model.location : "",
                      editValues,
                    );
                    clearErrors("excursion.pickup.location");
                  },
                })}
              />{" "}
              {copy.modifyLocation}
            </label>
          </div>
          {model.configured?.instructions && (
            <div className="field">
              <FormField
                label={copy.pickupInstructions}
                value={model.configured.instructions}
                readOnly
              />
            </div>
          )}
        </div>
      </fieldset>
      <fieldset className="editor catalog-editor" disabled={pending}>
        <legend>{copy.blocks.rate}</legend>
        {model.keepsPrice && existing ? (
          <p>
            <span className="badge badge-active">{es.reservations.pricing.rateAuthorized}</span>{" "}
            <strong>{formatReservationRouteTotal(existing.excursion)}</strong>
          </p>
        ) : (
          <>
            <p className="badge badge-inactive">{es.reservations.pricing.ratePendingBadge}</p>
            <label className="catalog-checkbox" htmlFor={`${id}-pending`}>
              <input
                id={`${id}-pending`}
                type="checkbox"
                checked={draft.pendingSignature === model.rateSignature}
                aria-invalid={!!errors.excursion?.pendingSignature}
                aria-describedby={
                  errors.excursion?.pendingSignature ? `${id}-pending-error` : undefined
                }
                onChange={(event) =>
                  setValue(
                    "excursion.pendingSignature",
                    event.target.checked ? model.rateSignature : "",
                    editValues,
                  )
                }
              />
              {copy.pendingConfirm}
            </label>
            {errors.excursion?.pendingSignature && (
              <p id={`${id}-pending-error`} className="field-error">
                {errors.excursion.pendingSignature.message}
              </p>
            )}
          </>
        )}
      </fieldset>
    </>
  );
}
