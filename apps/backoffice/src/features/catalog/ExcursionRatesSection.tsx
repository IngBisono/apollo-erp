import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Pencil, Plus, Power, SearchCheck } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import type { ExcursionRate, ExcursionRatesApi } from "../../api/excursion-rates-api";
import { type ExcursionsApi, loadExcursionsDirectory } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isRateOverlapError } from "../../lib/server-errors";
import {
  type CatalogUrlSearch,
  EXCURSION_CHARGE_UNITS,
  RATE_CURRENCIES,
} from "../../lib/url-filters";
import { ExcursionRateHistoryPanel } from "./CatalogHistoryPanel";
import {
  CatalogActivationConfirmDialog,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { ExcursionRateChecker } from "./ExcursionRateChecker";
import { ExcursionRateEditorForm } from "./ExcursionRateEditorForm";
import {
  createExcursionNameResolvers,
  type ExcursionRateNameResolvers,
  formatExcursionAmount,
  formatExcursionCapacity,
  pickExcursionRateTerms,
} from "./excursion-rates-helpers";
import {
  AgeAmountLines,
  RateOverlapBanner,
  RateStatusBadge,
  RateValidOnFilter,
  useAgencyNames,
} from "./rate-shared";
import { formatTransferValidityWindow } from "./rates-helpers";

const copy = es.catalog.excursionRates;
const shared = es.catalog.rates;

type EditorState = { rate: ExcursionRate | null; key: string } | null;

export function ExcursionRatesSection({
  ratesApi,
  excursionsApi,
  partiesApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  ratesApi: ExcursionRatesApi;
  excursionsApi: ExcursionsApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "configuration.manage");
  const checkerId = useId();
  const [editor, setEditor] = useState<EditorState>(null);
  const [historyRate, setHistoryRate] = useState<ExcursionRate | null>(null);
  const [checkerOpen, setCheckerOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [toggleOverlapId, setToggleOverlapId] = useState<string | null>(null);
  const editorOpenerRef = useRef<HTMLElement | null>(null);
  const checkerButtonRef = useRef<HTMLButtonElement>(null);
  const unsaved = useUnsavedChangesController();
  const blocker = useCatalogUnsavedBlocker();

  const filters = {
    excursion_id: search.excursion_id,
    shift_id: search.shift_id,
    agency_id: search.agency_id !== "all" ? search.agency_id : undefined,
    charge_unit: search.charge_unit,
    currency: search.currency,
    active:
      search.status === "all"
        ? undefined
        : search.status === "active"
          ? ("true" as const)
          : ("false" as const),
    valid_on: search.valid_on || undefined,
  };
  const hasFilters = Object.values(filters).some(Boolean);

  const ratesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "rates",
      "excursions",
      ...Object.values(filters).map((value) => value ?? ""),
      search.page,
    ),
    queryFn: ({ signal }) =>
      ratesApi.listExcursionRates(membership, { ...filters, page: search.page }, signal),
  });
  const excursionsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "excursions-directory"),
    queryFn: ({ signal }) => loadExcursionsDirectory(excursionsApi, membership, signal),
  });
  const { query: agenciesQuery, resolveAgencyName } = useAgencyNames(partiesApi, membership);
  const directory = excursionsQuery.data;

  const resolvers = useMemo<ExcursionRateNameResolvers>(
    () => ({
      ...createExcursionNameResolvers(directory, excursionsQuery.isPending),
      resolveAgencyName,
    }),
    [directory, excursionsQuery.isPending, resolveAgencyName],
  );

  function rateLabel(rate: ExcursionRate): string {
    return [
      resolvers.resolveExcursionName(rate.excursion_id),
      resolvers.resolveShiftName(rate.excursion_id, rate.shift_id),
      formatExcursionAmount(rate),
    ].join(" · ");
  }

  function describeRate(rate: ExcursionRate): string {
    return [
      rateLabel(rate),
      formatExcursionCapacity(rate),
      formatTransferValidityWindow(rate.starts_on, rate.ends_on),
      resolveAgencyName(rate.agency_id),
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function invalidateRates() {
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "rates") });
  }

  const toggle = useCatalogActivationToggle<ExcursionRate>({
    executeToggle: (rate, nextActive, operationId) =>
      ratesApi.reviseExcursionRate(membership, csrfToken, rate.id, {
        ...pickExcursionRateTerms(rate),
        active: nextActive,
        operation_id: operationId,
        expected_revision: rate.revision,
      }),
    activeOf: (rate) => rate.active,
    onSuccess: (updated) => {
      setToggleOverlapId(null);
      setFeedback(shared.updatedNotice);
      setEditor((prev) =>
        prev?.rate?.id === updated.id ? { rate: updated, key: crypto.randomUUID() } : prev,
      );
      invalidateRates();
    },
    onError: (error) => {
      setToggleOverlapId(isRateOverlapError(error) ? error.existingId : null);
    },
  });

  function openEditor(rate: ExcursionRate | null, message = "") {
    const opener = document.activeElement;
    unsaved.requestLeaveConfirmation(() => {
      if (opener instanceof HTMLElement) editorOpenerRef.current = opener;
      setToggleOverlapId(null);
      setFeedback(message);
      setEditor({ rate, key: crypto.randomUUID() });
    });
  }

  function closeEditor() {
    setEditor(null);
    // The form unmounts with the focus inside it, so return it to where the user came from.
    window.setTimeout(() => editorOpenerRef.current?.focus(), 0);
  }

  async function openRateById(id: string) {
    try {
      openEditor(await ratesApi.getExcursionRate(membership, id), shared.reloadedNotice);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : shared.errorTitle);
    }
  }

  const change = (patch: Partial<CatalogUrlSearch>) =>
    onSearchChange({ ...search, ...patch, page: 1 });
  const selectedExcursion = search.excursion_id
    ? directory?.byId.get(search.excursion_id)
    : undefined;

  const extraSelects: readonly FilterSelectConfig[] = [
    {
      key: "excursion_id",
      label: copy.fields.excursion_id,
      value: search.excursion_id ?? "all",
      options: [
        { value: "all", label: copy.allExcursions },
        ...(search.excursion_id && !selectedExcursion
          ? [
              {
                value: search.excursion_id,
                label: resolvers.resolveExcursionName(search.excursion_id),
              },
            ]
          : []),
        ...(directory?.excursions ?? []).map((item) => ({
          value: item.id,
          label: resolvers.resolveExcursionName(item.id),
        })),
      ],
      onChange: (value) =>
        change({ excursion_id: value === "all" ? undefined : value, shift_id: undefined }),
    },
    {
      key: "shift_id",
      label: copy.fields.shift_id,
      value: search.shift_id ?? "all",
      options: [
        { value: "all", label: search.excursion_id ? copy.anyShift : copy.shiftNeedsExcursion },
        ...(search.excursion_id && search.shift_id && !selectedExcursion
          ? [
              {
                value: search.shift_id,
                label: resolvers.resolveShiftName(search.excursion_id, search.shift_id),
              },
            ]
          : []),
        ...(selectedExcursion?.shifts ?? []).map((item) => ({
          value: item.id,
          label: copy.shiftLabel(item.name, item.departure_time, item.active),
        })),
      ],
      onChange: (value) => change({ shift_id: value === "all" ? undefined : value }),
    },
    {
      key: "agency_id",
      label: shared.fields.agency_id,
      value: search.agency_id,
      options: [
        { value: "all", label: shared.allAgencies },
        ...(agenciesQuery.data?.agencies ?? []).map((item) => ({
          value: item.id,
          label: resolveAgencyName(item.id),
        })),
      ],
      onChange: (agency_id) => change({ agency_id }),
    },
    {
      key: "charge_unit",
      label: copy.fields.charge_unit,
      value: search.charge_unit ?? "all",
      options: [
        { value: "all", label: copy.allUnits },
        ...EXCURSION_CHARGE_UNITS.map((unit) => ({ value: unit, label: copy.units[unit] })),
      ],
      onChange: (value) =>
        change({ charge_unit: EXCURSION_CHARGE_UNITS.find((unit) => unit === value) }),
    },
    {
      key: "currency",
      label: shared.fields.currency,
      value: search.currency ?? "all",
      options: [
        { value: "all", label: copy.allCurrencies },
        ...RATE_CURRENCIES.map((currency) => ({ value: currency, label: currency })),
      ],
      onChange: (value) => change({ currency: RATE_CURRENCIES.find((item) => item === value) }),
    },
  ];

  const columns: readonly DataTableColumn<ExcursionRate>[] = [
    {
      key: "excursion",
      header: copy.fields.excursion_id,
      isRowHeader: true,
      render: (rate) => resolvers.resolveExcursionName(rate.excursion_id),
    },
    {
      key: "shift",
      header: copy.fields.shift_id,
      render: (rate) => resolvers.resolveShiftName(rate.excursion_id, rate.shift_id),
    },
    {
      key: "buyer",
      header: copy.fields.buyer,
      render: (rate) => resolveAgencyName(rate.agency_id),
    },
    {
      key: "unit",
      header: copy.fields.charge_unit,
      render: (rate) => {
        const capacity = formatExcursionCapacity(rate);
        return (
          <div className="place-name-cell">
            <span>{copy.units[rate.charge_unit]}</span>
            {capacity && (
              <span className="help">{capacity.charAt(0).toUpperCase() + capacity.slice(1)}</span>
            )}
          </div>
        );
      },
    },
    {
      key: "amount",
      header: shared.columns.amount,
      align: "right",
      render: (rate) => (
        <div className="place-name-cell rate-amount-cell">
          <span>{formatExcursionAmount(rate)}</span>
          {rate.charge_unit === "person" && <AgeAmountLines rate={rate} />}
        </div>
      ),
    },
    {
      key: "validity",
      header: shared.columns.validity,
      render: (rate) => formatTransferValidityWindow(rate.starts_on, rate.ends_on),
    },
    {
      key: "status",
      header: shared.columns.status,
      render: (rate) => <RateStatusBadge active={rate.active} />,
    },
    {
      key: "actions",
      header: shared.columns.actions,
      align: "right",
      render: (rate) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              <Button onClick={() => openEditor(rate)}>
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              <Button
                onClick={() => {
                  setToggleOverlapId(null);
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

  const rows = ratesQuery.data?.data ?? [];

  return (
    <div className="catalog-section">
      <p className="help">{shared.bookingPricePolicyNotice}</p>

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={[
          { value: "all", label: es.catalog.statuses.all },
          { value: "active", label: shared.statusActive },
          { value: "inactive", label: shared.statusInactive },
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
            excursion_id: undefined,
            shift_id: undefined,
            agency_id: "all",
            charge_unit: undefined,
            currency: undefined,
            valid_on: "",
          })
        }
        disabled={ratesQuery.isPending}
      />

      {(excursionsQuery.isError || agenciesQuery.isError) && (
        <div className="zone-picker-error" role="alert">
          <span>{copy.directoriesErrorNotice}</span>
          <Button
            onClick={() => {
              if (excursionsQuery.isError) void excursionsQuery.refetch();
              if (agenciesQuery.isError) void agenciesQuery.refetch();
            }}
          >
            {es.catalog.actions.retry}
          </Button>
        </div>
      )}
      {(directory?.truncated || agenciesQuery.data?.truncated) && (
        <p className="status lab-notice" role="status">
          {shared.directoryTruncatedNotice}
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
          onDiscard={toggle.command.discardUncertain}
        />
      )}
      {toggle.errorMessage && (
        <p className="error" role="alert">
          {toggle.errorMessage}
        </p>
      )}
      {toggleOverlapId && (
        <RateOverlapBanner
          membership={membership}
          existingId={toggleOverlapId}
          initialRate={rows.find((item) => item.id === toggleOverlapId) ?? null}
          fetchExisting={(id, signal) => ratesApi.getExcursionRate(membership, id, signal)}
          describe={describeRate}
          onOpenExisting={(id) => void openRateById(id)}
        />
      )}

      {checkerOpen && (
        <ExcursionRateChecker
          id={checkerId}
          ratesApi={ratesApi}
          partiesApi={partiesApi}
          membership={membership}
          directory={directory}
          directoryLoading={excursionsQuery.isPending}
          resolvers={resolvers}
          onClose={() => {
            setCheckerOpen(false);
            checkerButtonRef.current?.focus();
          }}
        />
      )}

      {editor && canWrite && (
        <ExcursionRateEditorForm
          key={editor.key}
          ratesApi={ratesApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          editingRate={editor.rate}
          excursions={{ directory, loading: excursionsQuery.isPending }}
          agenciesById={agenciesQuery.data?.byId}
          resolvers={resolvers}
          describeRate={describeRate}
          onSaved={(wasEdit) => {
            closeEditor();
            setFeedback(wasEdit ? shared.updatedNotice : shared.createdNotice);
            invalidateRates();
          }}
          onCancel={() => unsaved.requestLeaveConfirmation(closeEditor)}
          onReloadRate={(rate) => {
            setFeedback(shared.reloadedNotice);
            setEditor({ rate, key: crypto.randomUUID() });
            invalidateRates();
          }}
          onOpenExisting={(id) => void openRateById(id)}
        />
      )}

      <DataTable
        title={copy.tableTitle}
        caption={copy.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(rate) => rate.id}
        status={ratesQuery.isPending ? "loading" : ratesQuery.isError ? "error" : "ready"}
        loadingTitle={shared.loadingTitle}
        emptyTitle={hasFilters ? shared.emptyFilteredTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? copy.emptyFilteredDescription : copy.emptyDescription}
        errorTitle={shared.errorTitle}
        onRetry={() => void ratesQuery.refetch()}
        toolbarActions={
          <>
            <Button
              ref={checkerButtonRef}
              aria-expanded={checkerOpen}
              aria-controls={checkerOpen ? checkerId : undefined}
              onClick={() => setCheckerOpen((open) => !open)}
            >
              <SearchCheck aria-hidden="true" />
              {copy.checker.open}
            </Button>
            {canWrite && (
              <Button variant="primary" onClick={() => openEditor(null)}>
                <Plus aria-hidden="true" />
                {es.catalog.actions.createRate}
              </Button>
            )}
          </>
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
        <ExcursionRateHistoryPanel
          key={historyRate.id}
          ratesApi={ratesApi}
          membership={membership}
          rateId={historyRate.id}
          rateLabel={rateLabel(historyRate)}
          resolvers={resolvers}
          onClose={() => setHistoryRate(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(rate) => shared.confirmToggleTitle(rate.active)}
        description={(rate) => shared.confirmToggleDescription(rateLabel(rate), rate.active)}
        confirmLabel={(rate) => shared.confirmToggleAction(rate.active)}
      />
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
