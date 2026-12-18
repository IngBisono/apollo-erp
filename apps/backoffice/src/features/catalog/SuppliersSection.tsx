import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Pencil, Plus, Power, Truck, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  PartiesApi,
  PartyService,
  PartySupplierCreateInput,
  PartySupplierProfile,
  PartySupplierRead,
} from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { SupplierHistoryPanel } from "./CatalogHistoryPanel";
import { formatPartyServiceLabel, formatPartyServicesList } from "./catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { CatalogImportPanel } from "./import/CatalogImportPanel";
import { createSupplierDuplicateVerifier } from "./import/duplicate-verifiers";
import {
  buildCanonicalConflictRows,
  buildCompanyPartnerPayload,
  didCompanyCanonicalChange,
  isTaxIdFormatOnlyChange,
  supplierPartnerFieldAliases,
} from "./parties-helpers";
import {
  hydrateWrittenParty,
  PartyCanonicalFields,
  PartyContactCell,
  PartyDuplicateBanner,
  PartyEditDuplicateNotice,
  PartyIdentityCell,
  PartyPartnerStatusNotice,
  PartyStatusBadges,
} from "./parties-shared";

type SupplierFormValues = {
  name: string;
  tax_id: string;
  email: string;
  phone: string;
  services: PartyService[];
  active: boolean;
};

type SupplierWriteResult = {
  record: PartySupplierRead;
  refreshFailed: boolean;
  noChangeNotice?: string;
};

type SupplierEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; supplier: PartySupplierRead; reloadSeq: number };

const ALL_SERVICES: readonly PartyService[] = ["transport", "excursion"];
const allowedSupplierFields = new Set<keyof SupplierFormValues>([
  "name",
  "tax_id",
  "email",
  "phone",
  "services",
  "active",
]);

function normalizeServices(services: readonly PartyService[]): PartyService[] {
  return [...new Set(services)].sort() as PartyService[];
}

function fallbackSupplierRead(
  profile: PartySupplierProfile,
  values: {
    name: string | null;
    tax_id: string | null;
    email: string | null;
    phone: string | null;
  },
  previous?: PartySupplierRead | null,
): PartySupplierRead {
  return {
    id: profile.id,
    partner_id: profile.partner_id,
    active: profile.active,
    revision: profile.revision,
    services: profile.services,
    name: values.name,
    tax_id: values.tax_id,
    email: values.email,
    phone: values.phone,
    partner_version: previous?.partner_version ?? null,
    partner_status: previous?.partner_status ?? "available",
    available: previous?.available ?? profile.active,
  };
}

function SupplierEditorForm({
  partiesApi,
  membership,
  csrfToken,
  mode,
  canToggleActive,
  editingSupplier,
  onSaved,
  onCancel,
  onReloadSupplier,
  onSearchExisting,
  onDirtyChange,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  canToggleActive: boolean;
  editingSupplier: PartySupplierRead | null;
  onSaved: (result: SupplierWriteResult, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadSupplier: (supplier: PartySupplierRead) => void;
  onSearchExisting: (suggestedNameQuery: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const isRestrictedPartner =
    mode === "edit" && editingSupplier !== null && editingSupplier.partner_status !== "available";
  const missingPartnerVersion =
    mode === "edit" && editingSupplier !== null && editingSupplier.partner_version === null;

  const writeMutation = useMutation({
    mutationFn: async (vars: {
      values: SupplierFormValues;
      operationId: string;
    }): Promise<PartySupplierProfile> => {
      const services = normalizeServices(vars.values.services);
      const activeValue = canToggleActive ? vars.values.active : (editingSupplier?.active ?? true);
      if (mode === "edit" && editingSupplier) {
        const canonicalChanged = didCompanyCanonicalChange(vars.values, editingSupplier);
        if (canonicalChanged) {
          if (isRestrictedPartner || !editingSupplier.partner_version) {
            throw new ApiRequestError(
              409,
              "partner_version_missing",
              es.catalog.parties.partnerMissingVersionNotice,
              { uncertain: false },
            );
          }
          return partiesApi.reviseSupplier(membership, csrfToken, editingSupplier.id, {
            operation_id: vars.operationId,
            expected_revision: editingSupplier.revision,
            active: activeValue,
            services,
            partner: buildCompanyPartnerPayload(vars.values),
            expected_partner_version: editingSupplier.partner_version,
          });
        }
        return partiesApi.reviseSupplier(membership, csrfToken, editingSupplier.id, {
          operation_id: vars.operationId,
          expected_revision: editingSupplier.revision,
          active: activeValue,
          services,
        });
      }

      const payload: PartySupplierCreateInput = {
        operation_id: vars.operationId,
        expected_revision: 0,
        active: activeValue,
        services,
        partner: buildCompanyPartnerPayload(vars.values),
      };
      return partiesApi.createSupplier(membership, csrfToken, payload);
    },
  });

  const controller = useServerValidatedForm<SupplierFormValues, SupplierWriteResult>({
    defaultValues: {
      name: editingSupplier?.name ?? "",
      tax_id: editingSupplier?.tax_id ?? "",
      email: editingSupplier?.email ?? "",
      phone: editingSupplier?.phone ?? "",
      services: editingSupplier ? [...editingSupplier.services] : [],
      active: editingSupplier?.active ?? true,
    },
    allowedFields: allowedSupplierFields,
    fieldAliases: supplierPartnerFieldAliases,
    expectedRevision: mode === "edit" && editingSupplier ? editingSupplier.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      if (mode === "edit" && editingSupplier) {
        const canonicalChanged = didCompanyCanonicalChange(values, editingSupplier);
        const nextServices = normalizeServices(values.services);
        const prevServices = normalizeServices(editingSupplier.services);
        const servicesChanged =
          nextServices.length !== prevServices.length ||
          nextServices.some((service, idx) => service !== prevServices[idx]);
        const operationalChanged = values.active !== editingSupplier.active || servicesChanged;
        if (!canonicalChanged && !operationalChanged) {
          const displayName = editingSupplier.name ?? es.catalog.parties.emptyText;
          return {
            record: editingSupplier,
            refreshFailed: false,
            noChangeNotice: isTaxIdFormatOnlyChange(values, editingSupplier)
              ? es.catalog.parties.taxIdFormatOnlyNotice(displayName)
              : es.catalog.parties.noChangesNotice(displayName),
          };
        }
      }
      const profile = await writeMutation.mutateAsync({ values, operationId });
      const partnerPayload = buildCompanyPartnerPayload(values);
      return hydrateWrittenParty(
        profile,
        (id) => partiesApi.getSupplier(membership, id),
        () =>
          fallbackSupplierRead(
            profile,
            {
              name: partnerPayload.name,
              tax_id: partnerPayload.tax_id ?? null,
              email: partnerPayload.email ?? null,
              phone: partnerPayload.phone ?? null,
            },
            editingSupplier,
          ),
      );
    },
    onSuccess: (result) => {
      onSaved(result, mode === "edit");
    },
  });

  const {
    form: {
      register,
      watch,
      setValue,
      setError,
      clearErrors,
      formState: { errors, isDirty },
    },
    pending,
    duplicateExistingPartnerId,
  } = controller;

  const draftValues = watch();
  const selectedServices = draftValues.services ?? [];

  useEffect(() => {
    register("services", {
      validate: (val) =>
        Array.isArray(val) && val.length > 0 ? true : es.catalog.parties.serviceRequired,
    });
  }, [register]);

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const heading =
    mode === "edit" && editingSupplier
      ? es.catalog.suppliers.editHeading(editingSupplier.name ?? es.catalog.parties.emptyText)
      : es.catalog.suppliers.createHeading;

  const canonicalFieldsDisabled = isRestrictedPartner || missingPartnerVersion;

  function toggleService(service: PartyService, checked: boolean) {
    const next = checked
      ? normalizeServices([...selectedServices, service])
      : selectedServices.filter((item) => item !== service);
    setValue("services", next, { shouldDirty: true, shouldValidate: true });
    if (next.length > 0) {
      clearErrors("services");
    }
  }

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingSupplier}
      controller={controller}
      errorFallback={es.catalog.suppliers.errorTitle}
      fetchLatest={(id, signal) => partiesApi.getSupplier(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        ...buildCanonicalConflictRows(serverSnapshot, draftValues, true),
        {
          label: es.catalog.parties.fields.services,
          serverValue: formatPartyServicesList(serverSnapshot.services),
          draftValue: formatPartyServicesList(draftValues.services ?? []),
        },
        {
          label: es.catalog.parties.fields.active,
          serverValue: serverSnapshot.active
            ? es.catalog.suppliers.statusActive
            : es.catalog.suppliers.statusInactive,
          draftValue: draftValues.active
            ? es.catalog.suppliers.statusActive
            : es.catalog.suppliers.statusInactive,
        },
      ]}
      onReloadRecord={onReloadSupplier}
      extraFeedback={
        mode === "create" ? (
          <PartyDuplicateBanner
            key={duplicateExistingPartnerId ?? "none"}
            partnerId={duplicateExistingPartnerId}
            typedName={draftValues.name ?? ""}
            linkPayload={{
              active: draftValues.active ?? true,
              services: normalizeServices(selectedServices),
            }}
            validateBeforeLink={() => {
              if (selectedServices.length === 0) {
                setError("services", {
                  type: "manual",
                  message: es.catalog.parties.serviceRequired,
                });
                return es.catalog.parties.serviceRequired;
              }
              return null;
            }}
            onExecuteLink={async ({ partnerId, extra }, operationId) => {
              const profile = await partiesApi.createSupplier(membership, csrfToken, {
                operation_id: operationId,
                expected_revision: 0,
                active: extra.active,
                services: extra.services,
                partner_id: partnerId,
              });
              return hydrateWrittenParty(
                profile,
                (id) => partiesApi.getSupplier(membership, id),
                () =>
                  fallbackSupplierRead(profile, {
                    name: null,
                    tax_id: null,
                    email: null,
                    phone: null,
                  }),
              );
            }}
            onLinkedSuccess={(result) => onSaved(result, false)}
            onSearchExisting={onSearchExisting}
          />
        ) : (
          <PartyEditDuplicateNotice visible={duplicateExistingPartnerId !== null} />
        )
      }
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          {editingSupplier && <PartyPartnerStatusNotice status={editingSupplier.partner_status} />}
          {missingPartnerVersion && !isRestrictedPartner && (
            <p className="status lab-notice" role="status">
              {es.catalog.parties.partnerMissingVersionNotice}
            </p>
          )}
          <div className="catalog-form-grid">
            <PartyCanonicalFields
              register={register}
              errors={errors}
              includeTaxId
              disabled={canonicalFieldsDisabled}
            />
          </div>

          <fieldset className="party-services-fieldset" disabled={isRestrictedPartner}>
            <legend>{es.catalog.suppliers.servicesLabel}</legend>
            <p className="help">{es.catalog.suppliers.servicesHint}</p>
            <div className="party-services-options">
              {ALL_SERVICES.map((service) => (
                <label key={service} className="catalog-checkbox">
                  <input
                    type="checkbox"
                    checked={selectedServices.includes(service)}
                    onChange={(event) => toggleService(service, event.target.checked)}
                  />
                  <span>{formatPartyServiceLabel(service)}</span>
                </label>
              ))}
            </div>
            {errors.services?.message && (
              <p className="field-error" role="alert">
                {errors.services.message}
              </p>
            )}
          </fieldset>

          {canToggleActive && (
            <label className="catalog-checkbox">
              <input type="checkbox" disabled={isRestrictedPartner} {...register("active")} />
              <span>{es.catalog.suppliers.activeCheckboxLabel}</span>
            </label>
          )}

          <div className="actions catalog-form-actions">
            {!isRestrictedPartner && (
              <Button
                type="submit"
                variant="primary"
                pending={pending}
                pendingLabel={es.patterns.form.submitting}
              >
                {es.catalog.actions.save}
              </Button>
            )}
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}

export function SuppliersSection({
  partiesApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const canCreate =
    hasCapability(membership, "operations.dispatch") ||
    hasCapability(membership, "configuration.manage");
  const canEdit = canCreate || hasCapability(membership, "reservations.write");
  const canToggleActive = canCreate;
  const queryClient = useQueryClient();

  const [editorState, setEditorState] = useState<SupplierEditorState>({ mode: "closed" });
  const [historySupplier, setHistorySupplier] = useState<PartySupplierRead | null>(null);
  const [notice, setNotice] = useState("");
  const [formDirty, setFormDirty] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importDirty, setImportDirty] = useState(false);

  const isDirty = (editorState.mode !== "closed" && formDirty) || (importOpen && importDirty);
  const unsaved = useUnsavedChangesRegistry("catalog-suppliers", isDirty);
  const blocker = useCatalogUnsavedBlocker(isDirty);

  const activeFilter =
    search.status === "active" ? "true" : search.status === "inactive" ? "false" : undefined;
  const serviceFilter = search.service === "all" ? undefined : search.service;

  const suppliersQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "suppliers", "list", {
      q: search.q,
      active: activeFilter ?? "all",
      service: serviceFilter ?? "all",
      page: search.page,
    }),
    queryFn: ({ signal }) =>
      partiesApi.listSuppliers(
        membership,
        {
          q: search.q,
          active: activeFilter,
          service: serviceFilter,
          page: search.page,
        },
        signal,
      ),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      supplier: PartySupplierRead;
      nextActive: boolean;
      operationId: string;
    }): Promise<PartySupplierRead> => {
      const profile = await partiesApi.reviseSupplier(membership, csrfToken, vars.supplier.id, {
        operation_id: vars.operationId,
        expected_revision: vars.supplier.revision,
        active: vars.nextActive,
        services: normalizeServices(vars.supplier.services),
      });
      const { record } = await hydrateWrittenParty(
        profile,
        (id) => partiesApi.getSupplier(membership, id),
        () =>
          fallbackSupplierRead(
            profile,
            {
              name: vars.supplier.name,
              tax_id: vars.supplier.tax_id,
              email: vars.supplier.email,
              phone: vars.supplier.phone,
            },
            vars.supplier,
          ),
      );
      return record;
    },
  });

  async function invalidateSuppliersCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "suppliers"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "supplier-history", targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<PartySupplierRead>({
    executeToggle: (supplier, nextActive, operationId) =>
      toggleMutation.mutateAsync({ supplier, nextActive, operationId }),
    activeOf: (supplier) => supplier.active,
    onSuccess: (updated) => {
      setNotice(es.catalog.suppliers.updatedNotice(updated.name ?? es.catalog.parties.emptyText));
      void invalidateSuppliersCache(updated.id);
    },
  });

  function handleSaved(result: SupplierWriteResult, wasEdit: boolean) {
    setFormDirty(false);
    setEditorState({ mode: "closed" });
    if (result.noChangeNotice) {
      setNotice(result.noChangeNotice);
      return;
    }
    const displayName = result.record.name ?? es.catalog.parties.emptyText;
    const baseNotice = wasEdit
      ? es.catalog.suppliers.updatedNotice(displayName)
      : es.catalog.suppliers.createdNotice(displayName);
    setNotice(
      result.refreshFailed ? `${baseNotice} ${es.catalog.parties.postSaveFetchFailed}` : baseNotice,
    );
    void invalidateSuppliersCache(result.record.id);
  }

  function handleReloadSupplier(fresh: PartySupplierRead) {
    setFormDirty(false);
    setEditorState((prev) => ({
      mode: "edit",
      supplier: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.catalog.suppliers.reloadedNotice(fresh.name ?? es.catalog.parties.emptyText));
  }

  function handleSearchExisting(suggestedNameQuery: string) {
    const applySearch = () => {
      setFormDirty(false);
      setEditorState({ mode: "closed" });
      onSearchChange({
        ...search,
        q: suggestedNameQuery.slice(0, 100),
        status: "all",
        service: "all",
        page: 1,
      });
    };
    if (editorState.mode === "edit") {
      unsaved.requestLeaveConfirmation(applySearch);
      return;
    }
    applySearch();
  }

  const extraSelects: readonly FilterSelectConfig[] = [
    {
      key: "service",
      label: es.catalog.suppliers.serviceFilterLabel,
      value: search.service,
      options: [
        { value: "all", label: es.catalog.suppliers.serviceFilterAll },
        { value: "transport", label: es.catalog.parties.services.transport },
        { value: "excursion", label: es.catalog.parties.services.excursion },
      ],
      onChange: (value) =>
        onSearchChange({
          ...search,
          service: value as CatalogUrlSearch["service"],
          page: 1,
        }),
    },
  ];

  const columns: readonly DataTableColumn<PartySupplierRead>[] = [
    {
      key: "name",
      header: es.catalog.suppliers.columns.name,
      isRowHeader: true,
      render: (row) => <PartyIdentityCell name={row.name} taxId={row.tax_id} />,
    },
    {
      key: "contact",
      header: es.catalog.suppliers.columns.contact,
      render: (row) => <PartyContactCell email={row.email} phone={row.phone} />,
    },
    {
      key: "services",
      header: es.catalog.suppliers.columns.services,
      render: (row) => formatPartyServicesList(row.services),
    },
    {
      key: "status",
      header: es.catalog.suppliers.columns.status,
      render: (row) => (
        <PartyStatusBadges
          active={row.active}
          activeLabel={es.catalog.suppliers.statusActive}
          inactiveLabel={es.catalog.suppliers.statusInactive}
          partnerStatus={row.partner_status}
          available={row.available}
        />
      ),
    },
    {
      key: "actions",
      header: es.catalog.suppliers.columns.actions,
      align: "right",
      render: (row) => {
        const isAvailablePartner = row.partner_status === "available";
        return (
          <div className="catalog-row-actions">
            {canEdit && isAvailablePartner && (
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportDirty(false);
                    setImportOpen(false);
                    setEditorState({ mode: "edit", supplier: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
            )}
            {canToggleActive && (row.active || isAvailablePartner) && (
              <Button onClick={() => toggle.requestToggle(row)}>
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            )}
            <Button onClick={() => setHistorySupplier(row)}>
              <History aria-hidden="true" />
              {es.catalog.actions.history}
            </Button>
          </div>
        );
      },
    },
  ];

  const hasActiveFilter =
    Boolean(search.q.trim()) || search.status !== "all" || search.service !== "all";
  const listStatus = suppliersQuery.isPending
    ? "loading"
    : suppliersQuery.isError
      ? "error"
      : "ready";
  const rows = suppliersQuery.data?.data ?? [];

  return (
    <div className="catalog-section">
      {!canEdit && (
        <p className="status lab-notice" role="status">
          {es.catalog.readOnlyNotice}
        </p>
      )}

      {notice && (
        <p className="status lab-notice" role="status">
          {notice}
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

      {importOpen && canCreate && (
        <CatalogImportPanel
          kind="suppliers"
          executeCreate={(payload, operationId, signal) =>
            partiesApi.createSupplier(
              membership,
              csrfToken,
              { ...payload, operation_id: operationId },
              signal,
            )
          }
          verifyDuplicate={createSupplierDuplicateVerifier(partiesApi, membership)}
          onAnyCreated={() => void invalidateSuppliersCache()}
          onDirtyChange={setImportDirty}
          onRequestClose={() =>
            unsaved.requestLeaveConfirmation(() => {
              setImportDirty(false);
              setImportOpen(false);
            })
          }
        />
      )}

      {editorState.mode !== "closed" &&
        ((editorState.mode === "create" && canCreate) ||
          (editorState.mode === "edit" && canEdit)) && (
          <SupplierEditorForm
            key={
              editorState.mode === "edit"
                ? `edit:${editorState.supplier.id}:${editorState.supplier.revision}:${editorState.reloadSeq}`
                : `create:${editorState.instanceKey}`
            }
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            mode={editorState.mode}
            canToggleActive={canToggleActive}
            editingSupplier={editorState.mode === "edit" ? editorState.supplier : null}
            onSaved={handleSaved}
            onCancel={() =>
              unsaved.requestLeaveConfirmation(() => {
                setFormDirty(false);
                setEditorState({ mode: "closed" });
              })
            }
            onReloadSupplier={handleReloadSupplier}
            onSearchExisting={handleSearchExisting}
            onDirtyChange={setFormDirty}
          />
        )}

      <FilterBar
        values={{ q: search.q, status: search.status, page: search.page }}
        searchPlaceholder={es.catalog.parties.searchPlaceholder}
        extraSelects={extraSelects}
        onChange={(next) =>
          onSearchChange({
            ...search,
            q: next.q,
            status: next.status as CatalogUrlSearch["status"],
            page: next.page,
          })
        }
        onClearAll={() =>
          onSearchChange({
            ...search,
            q: "",
            status: "all",
            service: "all",
            page: 1,
          })
        }
      />

      <DataTable
        title={es.catalog.suppliers.tableTitle}
        icon={<Truck aria-hidden="true" />}
        caption={es.catalog.suppliers.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.catalog.suppliers.loadingTitle}
        emptyTitle={
          hasActiveFilter
            ? es.catalog.suppliers.emptyFilteredTitle
            : es.catalog.suppliers.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.catalog.suppliers.emptyFilteredDescription
            : es.catalog.suppliers.emptyDescription
        }
        errorTitle={es.catalog.suppliers.errorTitle}
        errorDescription={
          suppliersQuery.error instanceof Error ? suppliersQuery.error.message : undefined
        }
        onRetry={() => void suppliersQuery.refetch()}
        toolbarActions={
          canCreate ? (
            <div className="actions">
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setFormDirty(false);
                    setEditorState({ mode: "closed" });
                    setImportOpen(true);
                  })
                }
              >
                <Upload aria-hidden="true" />
                {es.catalog.actions.importAction}
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportDirty(false);
                    setImportOpen(false);
                    setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                  })
                }
              >
                <Plus aria-hidden="true" />
                {es.catalog.actions.createSupplier}
              </Button>
            </div>
          ) : undefined
        }
        pagination={
          suppliersQuery.data
            ? {
                page: suppliersQuery.data.page,
                hasMore: suppliersQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: suppliersQuery.isFetching,
              }
            : undefined
        }
      />

      {historySupplier && (
        <SupplierHistoryPanel
          partiesApi={partiesApi}
          membership={membership}
          supplierId={historySupplier.id}
          supplierName={historySupplier.name ?? es.catalog.parties.emptyText}
          onClose={() => setHistorySupplier(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.catalog.suppliers.confirmToggleTitle(record.active)}
        description={(record) =>
          es.catalog.suppliers.confirmToggleDescription(
            record.name ?? es.catalog.parties.emptyText,
            record.active,
          )
        }
        confirmLabel={(record) => es.catalog.suppliers.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
