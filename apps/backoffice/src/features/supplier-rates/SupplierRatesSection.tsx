import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, CalendarPlus, History, Pencil, Plus, Power } from "lucide-react";
import { useRef, useState } from "react";
import type { CatalogApi } from "../../api/catalog-api";
import type { ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import type {
  SupplierRate,
  SupplierRateFilters,
  SupplierRateKind,
  SupplierRatesApi,
} from "../../api/supplier-rates-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isRateOverlapError, isRevisionConflictError } from "../../lib/server-errors";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { todayInSantoDomingo } from "../catalog/catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "../catalog/catalog-shared";
import { RateOverlapBanner, RateStatusBadge, RateValidOnFilter } from "../catalog/rate-shared";
import { formatTransferValidityWindow } from "../catalog/rates-helpers";
import { SupplierRateEditor } from "./SupplierRateEditor";
import { SupplierRateNewValidity } from "./SupplierRateNewValidity";
import {
  agesWithoutAmount,
  describeSupplierRate,
  EXCURSION_UNITS,
  formatSupplierAgeAmount,
  formatSupplierAmount,
  formatSupplierCapacity,
  SUPPLIER_RATE_CURRENCIES,
  type SupplierRateDraft,
  summarizeSupplierRateChange,
  supplierRateLabel,
} from "./supplier-rate-model";
import {
  offersService,
  type SupplierRateDirectories,
  useSupplierRateDirectories,
} from "./use-supplier-rate-directories";

const copy = es.catalog.supplierRates;
const saleCopy = es.catalog.rates;
const excursionCopy = es.catalog.excursionRates;

type EditorState =
  | { mode: "form"; rate: SupplierRate | null; key: string }
  | { mode: "new_validity"; rate: SupplierRate; key: string }
  | null;

function rateFilters(search: CatalogUrlSearch, kind: SupplierRateKind): SupplierRateFilters {
  const chosen = (value: string) => (value === "all" ? undefined : value);
  const shared = {
    supplier_id: search.supplier_id,
    active:
      search.status === "all"
        ? undefined
        : search.status === "active"
          ? "true"
          : ("false" as const),
    valid_on: search.valid_on || undefined,
  } as const;
  return kind === "transfer"
    ? {
        kind,
        ...shared,
        origin_id: chosen(search.origin_id),
        zone_id: chosen(search.zone_id),
        mode: search.mode === "all" ? undefined : search.mode,
      }
    : {
        kind,
        ...shared,
        excursion_id: search.excursion_id,
        shift_id: search.shift_id,
        charge_unit: search.charge_unit,
        currency: SUPPLIER_RATE_CURRENCIES.find((item) => item === search.currency),
      };
}

/** The filters of the service that sent the user here, as the start of a rate that would cover it. */
function presetFromService(search: CatalogUrlSearch): Partial<SupplierRateDraft> {
  const today = todayInSantoDomingo();
  const chosen = (value: string) => (value === "all" ? "" : value);
  return {
    supplier_id: search.supplier_id ?? "",
    origin_id: chosen(search.origin_id),
    zone_id: chosen(search.zone_id),
    mode: search.mode === "shared" ? "shared" : "private",
    applies_both_directions: search.return_departure === 1,
    excursion_id: search.excursion_id ?? "",
    shift_id: search.shift_id ?? "",
    // The rate has to be in force on the day of the service, which may be past.
    starts_on: search.valid_on && search.valid_on < today ? search.valid_on : today,
  };
}

/** Why a new validity would be refused after closing the current rate. */
function retiredReasons(rate: SupplierRate, directories: SupplierRateDirectories): string[] {
  const reasons = copy.newValidity.reasons;
  const supplier = directories.suppliers?.byId.get(rate.supplier_id);
  const found: string[] = [];
  if (supplier && !offersService(supplier, rate.kind)) found.push(reasons.supplier);
  if (rate.kind === "transfer") {
    if (directories.origins?.byId.get(rate.origin_id)?.active === false) found.push(reasons.origin);
    if (directories.zones?.byId.get(rate.zone_id)?.active === false) found.push(reasons.zone);
    return found;
  }
  const excursion = directories.excursions?.byId.get(rate.excursion_id);
  const shift = excursion?.shifts.find((item) => item.id === rate.shift_id);
  if (excursion?.active === false || shift?.active === false) found.push(reasons.excursion);
  return found;
}

export function SupplierRatesSection({
  ratesApi,
  catalogApi,
  partiesApi,
  excursionsApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  ratesApi: SupplierRatesApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  excursionsApi: ExcursionsApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "operations.costs");
  const returnService = hasCapability(membership, "operations.view")
    ? search.return_service
    : undefined;
  const kind: SupplierRateKind = search.service === "excursion" ? "excursion" : "transfer";
  const [editor, setEditor] = useState<EditorState>(null);
  const [historyRate, setHistoryRate] = useState<SupplierRate | null>(null);
  const [feedback, setFeedback] = useState("");
  const [toggleOverlapId, setToggleOverlapId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const unsaved = useUnsavedChangesController();
  const blocker = useCatalogUnsavedBlocker();

  const directories = useSupplierRateDirectories(
    { partiesApi, catalogApi, excursionsApi },
    membership,
    kind,
  );
  const { names } = directories;

  const filters = rateFilters(search, kind);
  const { kind: _kind, ...chosenFilters } = filters;
  const hasFilters = Object.values(chosenFilters).some(Boolean);
  const pageKey = scopedQueryKey(
    membership,
    "supplier-rates",
    kind,
    ...Object.values(chosenFilters).map((value) => String(value ?? "")),
    search.page,
  );
  const ratesQuery = useQuery({
    queryKey: pageKey,
    queryFn: ({ signal }) => ratesApi.list(membership, { ...filters, page: search.page }, signal),
  });
  const rows = ratesQuery.data?.data ?? [];

  function invalidateRates(updated?: SupplierRate) {
    // A second edit or renewal can start before the filtered list finishes refreshing.
    if (updated) {
      queryClient.setQueryData<typeof ratesQuery.data>(
        pageKey,
        (known) =>
          known && {
            ...known,
            data: known.data.map((row) =>
              row.id === updated.id && row.revision < updated.revision ? updated : row,
            ),
          },
      );
    }
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "supplier-rates") });
  }

  const toggle = useCatalogActivationToggle<SupplierRate>({
    executeToggle: (rate, active, operationId) =>
      ratesApi.revise(membership, csrfToken, rate, { ...rate, active }, operationId),
    activeOf: (rate) => rate.active,
    onSuccess: (updated) => {
      setToggleOverlapId(null);
      setFeedback(copy.updatedNotice);
      // Keep a draft on its original revision so that saving it requires a comparison.
      if (!unsaved.hasUnsavedChanges()) {
        setEditor((current) =>
          current?.rate?.id === updated.id
            ? { mode: "form", rate: updated, key: crypto.randomUUID() }
            : current,
        );
      }
      invalidateRates(updated);
    },
    onError: (error) => {
      setToggleOverlapId(isRateOverlapError(error) ? error.existingId : null);
      if (isRevisionConflictError(error)) {
        setFeedback(copy.toggleConflict);
        invalidateRates();
      }
    },
  });

  function open(next: NonNullable<EditorState>, message = "") {
    const opener = document.activeElement;
    unsaved.requestLeaveConfirmation(() => {
      if (opener instanceof HTMLElement) openerRef.current = opener;
      setToggleOverlapId(null);
      setFeedback(message);
      setEditor(next);
    });
  }

  const openForm = (rate: SupplierRate | null, message?: string) =>
    open({ mode: "form", rate, key: crypto.randomUUID() }, message);

  function closeEditor() {
    setEditor(null);
    // The form unmounts with the focus inside it, so return it to where the user came from.
    window.setTimeout(() => openerRef.current?.focus(), 0);
  }

  function finish(message: string, updated?: SupplierRate) {
    closeEditor();
    setFeedback(message);
    invalidateRates(updated);
  }

  async function openRateById(id: string) {
    try {
      openForm(await ratesApi.get(membership, kind, id), saleCopy.reloadedNotice);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : copy.errorTitle);
    }
  }

  const change = (patch: Partial<CatalogUrlSearch>) =>
    onSearchChange({ ...search, ...patch, page: 1 });

  function changeKind(service: string) {
    // The editor belongs to one kind, so changing it leaves the form.
    unsaved.requestLeaveConfirmation(() => {
      setEditor(null);
      setHistoryRate(null);
      setFeedback("");
      setToggleOverlapId(null);
      change({ service: service === "excursion" ? "excursion" : "all" });
    });
  }

  const select = (
    key: keyof CatalogUrlSearch,
    label: string,
    allLabel: string,
    options: readonly { value: string; label: string }[],
    none: "all" | undefined,
    extra: Partial<CatalogUrlSearch> = {},
  ): FilterSelectConfig => {
    const value = String(search[key] ?? "all");
    return {
      key,
      label,
      value,
      options: [{ value: "all", label: allLabel }, ...options],
      onChange: (next) => change({ ...extra, [key]: next === "all" ? none : next }),
    };
  };
  const selectedExcursion = directories.excursions?.byId.get(search.excursion_id ?? "");
  const extraSelects: readonly FilterSelectConfig[] = [
    {
      key: "service",
      label: copy.service,
      value: kind,
      // Choosing the kind of rate is not a filter to clear.
      defaultValue: kind,
      options: (["transfer", "excursion"] as const).map((item) => ({
        value: item,
        label: copy.kinds[item],
      })),
      onChange: changeKind,
    },
    select(
      "supplier_id",
      copy.fields.supplier_id,
      copy.allSuppliers,
      (directories.suppliers?.suppliers ?? []).map((item) => ({
        value: item.id,
        label: names.supplier(item.id),
      })),
      undefined,
    ),
    ...(kind === "transfer"
      ? [
          select(
            "origin_id",
            saleCopy.fields.origin_id,
            saleCopy.allOrigins,
            (directories.origins?.places ?? []).map((item) => ({
              value: item.id,
              label: names.origin(item.id),
            })),
            "all",
          ),
          select(
            "zone_id",
            es.catalog.filters.zoneLabel,
            es.catalog.filters.allZones,
            (directories.zones?.zones ?? []).map((item) => ({
              value: item.id,
              label: names.zone(item.id),
            })),
            "all",
          ),
          select(
            "mode",
            saleCopy.fields.mode,
            saleCopy.allModes,
            (["private", "shared"] as const).map((mode) => ({
              value: mode,
              label: saleCopy.modes[mode],
            })),
            "all",
          ),
        ]
      : [
          select(
            "excursion_id",
            excursionCopy.fields.excursion_id,
            excursionCopy.allExcursions,
            (directories.excursions?.excursions ?? []).map((item) => ({
              value: item.id,
              label: names.excursion(item.id),
            })),
            undefined,
            { shift_id: undefined },
          ),
          select(
            "shift_id",
            excursionCopy.fields.shift_id,
            search.excursion_id ? excursionCopy.anyShift : excursionCopy.shiftNeedsExcursion,
            (selectedExcursion?.shifts ?? []).map((item) => ({
              value: item.id,
              label: names.shift(selectedExcursion?.id ?? "", item.id),
            })),
            undefined,
          ),
          select(
            "charge_unit",
            copy.fields.charge_unit,
            excursionCopy.allUnits,
            EXCURSION_UNITS.map((unit) => ({ value: unit, label: copy.units[unit] })),
            undefined,
          ),
          select(
            "currency",
            saleCopy.fields.currency,
            excursionCopy.allCurrencies,
            SUPPLIER_RATE_CURRENCIES.map((item) => ({ value: item, label: item })),
            undefined,
          ),
        ]),
  ];

  const columns: readonly DataTableColumn<SupplierRate>[] = [
    {
      key: "supplier",
      header: copy.fields.supplier_id,
      isRowHeader: true,
      render: (rate) => names.supplier(rate.supplier_id),
    },
    {
      key: "service",
      header: copy.fields.service,
      render: (rate) => (
        <div className="place-name-cell">
          {rate.kind === "transfer" ? (
            <>
              <span>
                {names.origin(rate.origin_id)} → {names.zone(rate.zone_id)}
              </span>
              <span className="help">
                {saleCopy.modes[rate.mode]} · {rate.vehicle} ·{" "}
                {saleCopy.maxPassengersInline(rate.max_passengers)}
              </span>
              <span className="help">{saleCopy.directionLabel(rate.applies_both_directions)}</span>
            </>
          ) : (
            <>
              <span>{names.excursion(rate.excursion_id)}</span>
              <span className="help">{names.shift(rate.excursion_id, rate.shift_id ?? "")}</span>
            </>
          )}
        </div>
      ),
    },
    {
      key: "amount",
      header: copy.fields.amount,
      align: "right",
      render: (rate) => {
        const capacity = formatSupplierCapacity(rate);
        return (
          <div className="place-name-cell rate-amount-cell">
            <span>{formatSupplierAmount(rate)}</span>
            {capacity && <span className="help">{capacity}</span>}
            {rate.charge_unit === "person" && (
              <>
                <span className="help">
                  {copy.age.childInline(formatSupplierAgeAmount(rate.child_amount, rate.currency))}
                </span>
                <span className="help">
                  {copy.age.infantInline(
                    formatSupplierAgeAmount(rate.infant_amount, rate.currency),
                  )}
                </span>
                {agesWithoutAmount(rate) && (
                  <span className="badge badge-attention-warn">{copy.age.listWarning}</span>
                )}
              </>
            )}
          </div>
        );
      },
    },
    {
      key: "validity",
      header: saleCopy.columns.validity,
      render: (rate) => formatTransferValidityWindow(rate.starts_on, rate.ends_on),
    },
    {
      key: "status",
      header: saleCopy.columns.status,
      render: (rate) => <RateStatusBadge active={rate.active} />,
    },
    {
      key: "actions",
      header: saleCopy.columns.actions,
      align: "right",
      render: (rate) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              <Button onClick={() => openForm(rate)}>
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              {rate.active && (
                <Button
                  onClick={() => open({ mode: "new_validity", rate, key: crypto.randomUUID() })}
                >
                  <CalendarPlus aria-hidden="true" />
                  {es.catalog.actions.newValidity}
                </Button>
              )}
              <Button
                onClick={() => {
                  setToggleOverlapId(null);
                  setFeedback("");
                  toggle.requestToggle(rate);
                }}
              >
                <Power aria-hidden="true" />
                {rate.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button onClick={() => setHistoryRate(rate)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="catalog-section supplier-filters">
      {returnService && (
        <div className="status lab-notice">
          <p>{copy.returnToService.notice}</p>
          <Link
            to="/app/operaciones/$serviceId"
            params={{ serviceId: returnService }}
            className="button-link"
          >
            <ArrowLeft aria-hidden="true" />
            {copy.returnToService.action}
          </Link>
        </div>
      )}
      <p className="help">{copy.notice}</p>

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={[
          { value: "all", label: es.catalog.statuses.all },
          { value: "active", label: saleCopy.statusActive },
          { value: "inactive", label: saleCopy.statusInactive },
        ]}
        extraSelects={extraSelects}
        extraActiveCount={search.valid_on ? 1 : 0}
        extraFields={
          <RateValidOnFilter
            value={search.valid_on}
            onChange={(valid_on) => change({ valid_on })}
          />
        }
        onChange={(next) =>
          onSearchChange({
            ...search,
            status: next.status as CatalogUrlSearch["status"],
            page: next.page,
          })
        }
        onClearAll={() =>
          change({
            status: "all",
            supplier_id: undefined,
            origin_id: "all",
            zone_id: "all",
            mode: "all",
            excursion_id: undefined,
            shift_id: undefined,
            charge_unit: undefined,
            currency: undefined,
            valid_on: "",
          })
        }
        disabled={ratesQuery.isPending}
      />

      {directories.failed && (
        <div className="zone-picker-error" role="alert">
          <span>{copy.directoriesError}</span>
          <Button onClick={directories.retry}>{es.catalog.actions.retry}</Button>
        </div>
      )}
      {directories.truncated && (
        <p className="status lab-notice" role="status">
          {saleCopy.directoryTruncatedNotice}
        </p>
      )}
      {feedback && (
        <p className="status lab-notice" role="status">
          {feedback}
        </p>
      )}
      {toggle.command.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={toggle.command.blockedByUncertain}
          pending={toggle.command.pending}
          onRetryOriginal={() => void toggle.retryToggle()}
          onDiscard={() => {
            toggle.command.discardUncertain();
            invalidateRates();
          }}
        />
      )}
      {toggle.errorMessage && feedback !== copy.toggleConflict && (
        <p className="error" role="alert">
          {toggle.errorMessage}
        </p>
      )}
      {toggleOverlapId && (
        <RateOverlapBanner
          resource="supplier-rates"
          membership={membership}
          existingId={toggleOverlapId}
          initialRate={rows.find((item) => item.id === toggleOverlapId) ?? null}
          fetchExisting={(id, signal) => ratesApi.get(membership, kind, id, signal)}
          describe={(rate) => describeSupplierRate(rate, names)}
          onOpenExisting={(id) => void openRateById(id)}
        />
      )}

      {editor?.mode === "form" && canWrite && (
        <SupplierRateEditor
          key={editor.key}
          kind={kind}
          ratesApi={ratesApi}
          catalogApi={catalogApi}
          membership={membership}
          csrfToken={csrfToken}
          editingRate={editor.rate}
          preset={returnService ? presetFromService(search) : undefined}
          directories={directories}
          onSaved={(rate) => finish(editor.rate ? copy.updatedNotice : copy.createdNotice, rate)}
          onCancel={() => unsaved.requestLeaveConfirmation(closeEditor)}
          onReloadRate={(rate) => {
            setFeedback(saleCopy.reloadedNotice);
            setEditor({ mode: "form", rate, key: crypto.randomUUID() });
            invalidateRates(rate);
          }}
          onOpenExisting={(id) => void openRateById(id)}
        />
      )}
      {editor?.mode === "new_validity" && canWrite && (
        <SupplierRateNewValidity
          key={editor.key}
          ratesApi={ratesApi}
          membership={membership}
          csrfToken={csrfToken}
          rate={editor.rate}
          blockedReasons={retiredReasons(editor.rate, directories)}
          names={names}
          onChanged={invalidateRates}
          onCompleted={finish}
          onCancel={() => unsaved.requestLeaveConfirmation(closeEditor)}
          onOpenExisting={(id) => void openRateById(id)}
        />
      )}

      <DataTable
        title={copy.tableTitles[kind]}
        caption={copy.tableCaption}
        scrollLabel={copy.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(rate) => rate.id}
        status={ratesQuery.isPending ? "loading" : ratesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loadingTitle}
        emptyTitle={hasFilters ? copy.emptyFilteredTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? copy.emptyFilteredDescription : copy.emptyDescription}
        errorTitle={copy.errorTitle}
        onRetry={() => void ratesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <Button variant="primary" onClick={() => openForm(null)}>
              <Plus aria-hidden="true" />
              {copy.create}
            </Button>
          ) : undefined
        }
        pagination={
          ratesQuery.data
            ? {
                page: ratesQuery.data.page,
                hasMore: ratesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: ratesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyRate && (
        <CatalogHistoryPanel
          key={historyRate.id}
          recordName={supplierRateLabel(historyRate, names)}
          queryKeyPrefix={scopedQueryKey(membership, "supplier-rates", "history", historyRate.id)}
          fetchPage={(page, signal) =>
            ratesApi.history(membership, historyRate.kind, historyRate.id, page, signal)
          }
          formatEntryChanges={(entry) => summarizeSupplierRateChange(entry, names)}
          onClose={() => setHistoryRate(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(rate) => copy.confirmToggleTitle(rate.active)}
        description={(rate) =>
          copy.confirmToggleDescription(supplierRateLabel(rate, names), rate.active)
        }
        confirmLabel={(rate) => saleCopy.confirmToggleAction(rate.active)}
      />
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
