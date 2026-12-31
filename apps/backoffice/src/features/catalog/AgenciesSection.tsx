import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, History, Pencil, Plus, Power, Upload, Users } from "lucide-react";
import { useId, useState } from "react";
import type { Membership } from "../../api/identity-response";
import {
  loadAgenciesDirectory,
  type PartiesApi,
  type PartyAgencyCreateInput,
  type PartyAgencyProfile,
  type PartyAgencyRead,
  type PartyReferencePolicy,
} from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController, useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { AgencyHistoryPanel } from "./CatalogHistoryPanel";
import { ContactsPanel } from "./ContactsPanel";
import { formatPartyReferencePolicyLabel } from "./catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { CatalogImportPanel } from "./import/CatalogImportPanel";
import {
  createAgencyDuplicateVerifier,
  createContactDuplicateVerifier,
} from "./import/duplicate-verifiers";
import {
  agencyPartnerFieldAliases,
  buildCanonicalConflictRows,
  buildCompanyPartnerPayload,
  didCompanyCanonicalChange,
  isTaxIdFormatOnlyChange,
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

type AgencyFormValues = {
  name: string;
  tax_id: string;
  email: string;
  phone: string;
  reference_policy: PartyReferencePolicy;
  active: boolean;
};

type AgencyWriteResult = {
  record: PartyAgencyRead;
  refreshFailed: boolean;
  noChangeNotice?: string;
};

type AgencyEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; agency: PartyAgencyRead; reloadSeq: number };

const AGENCY_POLICIES: readonly PartyReferencePolicy[] = ["required", "optional", "unused"];
const allowedAgencyFields = new Set<keyof AgencyFormValues>([
  "name",
  "tax_id",
  "email",
  "phone",
  "reference_policy",
  "active",
]);

function fallbackAgencyRead(
  profile: PartyAgencyProfile,
  values: {
    name: string | null;
    tax_id: string | null;
    email: string | null;
    phone: string | null;
  },
  previous?: PartyAgencyRead | null,
): PartyAgencyRead {
  return {
    id: profile.id,
    partner_id: profile.partner_id,
    active: profile.active,
    revision: profile.revision,
    reference_policy: profile.reference_policy,
    name: values.name,
    tax_id: values.tax_id,
    email: values.email,
    phone: values.phone,
    partner_version: previous?.partner_version ?? null,
    partner_status: previous?.partner_status ?? "available",
    available: previous?.available ?? profile.active,
  };
}

function AgencyEditorForm({
  partiesApi,
  membership,
  csrfToken,
  mode,
  editingAgency,
  onSaved,
  onCancel,
  onReloadAgency,
  onSearchExisting,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingAgency: PartyAgencyRead | null;
  onSaved: (result: AgencyWriteResult, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadAgency: (agency: PartyAgencyRead) => void;
  onSearchExisting: (suggestedNameQuery: string) => void;
}) {
  const policyId = useId();
  const policyHelpId = useId();

  const isRestrictedPartner =
    mode === "edit" && editingAgency !== null && editingAgency.partner_status !== "available";
  const missingPartnerVersion =
    mode === "edit" && editingAgency !== null && editingAgency.partner_version === null;

  const writeMutation = useMutation({
    mutationFn: async (vars: {
      values: AgencyFormValues;
      operationId: string;
    }): Promise<PartyAgencyProfile> => {
      if (mode === "edit" && editingAgency) {
        const canonicalChanged = didCompanyCanonicalChange(vars.values, editingAgency);
        if (canonicalChanged) {
          if (isRestrictedPartner || !editingAgency.partner_version) {
            throw new ApiRequestError(
              409,
              "partner_version_missing",
              es.catalog.parties.partnerMissingVersionNotice,
              { uncertain: false },
            );
          }
          return partiesApi.reviseAgency(membership, csrfToken, editingAgency.id, {
            operation_id: vars.operationId,
            expected_revision: editingAgency.revision,
            active: vars.values.active,
            reference_policy: vars.values.reference_policy,
            partner: buildCompanyPartnerPayload(vars.values),
            expected_partner_version: editingAgency.partner_version,
          });
        }
        return partiesApi.reviseAgency(membership, csrfToken, editingAgency.id, {
          operation_id: vars.operationId,
          expected_revision: editingAgency.revision,
          active: vars.values.active,
          reference_policy: vars.values.reference_policy,
        });
      }

      const payload: PartyAgencyCreateInput = {
        operation_id: vars.operationId,
        expected_revision: 0,
        active: vars.values.active,
        reference_policy: vars.values.reference_policy,
        partner: buildCompanyPartnerPayload(vars.values),
      };
      return partiesApi.createAgency(membership, csrfToken, payload);
    },
  });

  const controller = useServerValidatedForm<AgencyFormValues, AgencyWriteResult>({
    defaultValues: {
      name: editingAgency?.name ?? "",
      tax_id: editingAgency?.tax_id ?? "",
      email: editingAgency?.email ?? "",
      phone: editingAgency?.phone ?? "",
      reference_policy: editingAgency?.reference_policy ?? "optional",
      active: editingAgency?.active ?? true,
    },
    allowedFields: allowedAgencyFields,
    fieldAliases: agencyPartnerFieldAliases,
    expectedRevision: mode === "edit" && editingAgency ? editingAgency.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      if (mode === "edit" && editingAgency) {
        const canonicalChanged = didCompanyCanonicalChange(values, editingAgency);
        const operationalChanged =
          values.active !== editingAgency.active ||
          values.reference_policy !== editingAgency.reference_policy;
        if (!canonicalChanged && !operationalChanged) {
          const displayName = editingAgency.name ?? es.catalog.parties.emptyText;
          return {
            record: editingAgency,
            refreshFailed: false,
            noChangeNotice: isTaxIdFormatOnlyChange(values, editingAgency)
              ? es.catalog.parties.taxIdFormatOnlyNotice(displayName)
              : es.catalog.parties.noChangesNotice(displayName),
          };
        }
      }
      const profile = await writeMutation.mutateAsync({ values, operationId });
      const partnerPayload = buildCompanyPartnerPayload(values);
      return hydrateWrittenParty(
        profile,
        (id) => partiesApi.getAgency(membership, id),
        () =>
          fallbackAgencyRead(
            profile,
            {
              name: partnerPayload.name,
              tax_id: partnerPayload.tax_id ?? null,
              email: partnerPayload.email ?? null,
              phone: partnerPayload.phone ?? null,
            },
            editingAgency,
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
      formState: { errors, isDirty },
    },
    pending,
    duplicateExistingPartnerId,
  } = controller;

  const draftValues = watch();

  useUnsavedChangesRegistry("catalog-agencies-editor", isDirty);

  const heading =
    mode === "edit" && editingAgency
      ? es.catalog.agencies.editHeading(editingAgency.name ?? es.catalog.parties.emptyText)
      : es.catalog.agencies.createHeading;

  const canonicalFieldsDisabled = isRestrictedPartner || missingPartnerVersion;

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingAgency}
      controller={controller}
      errorFallback={es.catalog.agencies.errorTitle}
      fetchLatest={(id, signal) => partiesApi.getAgency(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        ...buildCanonicalConflictRows(serverSnapshot, draftValues, true),
        {
          label: es.catalog.parties.fields.reference_policy,
          serverValue: formatPartyReferencePolicyLabel(serverSnapshot.reference_policy),
          draftValue: formatPartyReferencePolicyLabel(draftValues.reference_policy ?? "optional"),
        },
        {
          label: es.catalog.parties.fields.active,
          serverValue: serverSnapshot.active
            ? es.catalog.agencies.statusActive
            : es.catalog.agencies.statusInactive,
          draftValue: draftValues.active
            ? es.catalog.agencies.statusActive
            : es.catalog.agencies.statusInactive,
        },
      ]}
      onReloadRecord={onReloadAgency}
      extraFeedback={
        mode === "create" ? (
          <PartyDuplicateBanner
            key={duplicateExistingPartnerId ?? "none"}
            partnerId={duplicateExistingPartnerId}
            typedName={draftValues.name ?? ""}
            linkPayload={{
              active: draftValues.active ?? true,
              reference_policy: draftValues.reference_policy ?? "optional",
            }}
            onExecuteLink={async ({ partnerId, extra }, operationId) => {
              const profile = await partiesApi.createAgency(membership, csrfToken, {
                operation_id: operationId,
                expected_revision: 0,
                active: extra.active,
                reference_policy: extra.reference_policy,
                partner_id: partnerId,
              });
              return hydrateWrittenParty(
                profile,
                (id) => partiesApi.getAgency(membership, id),
                () =>
                  fallbackAgencyRead(profile, {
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
          {editingAgency && <PartyPartnerStatusNotice status={editingAgency.partner_status} />}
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

            <div className="field">
              <label htmlFor={policyId}>{es.catalog.agencies.policyLabel}</label>
              <p id={policyHelpId} className="help">
                {es.catalog.agencies.policyHint}
              </p>
              <select
                id={policyId}
                className="input"
                aria-describedby={policyHelpId}
                disabled={isRestrictedPartner}
                {...register("reference_policy")}
              >
                {AGENCY_POLICIES.map((policy) => (
                  <option key={policy} value={policy}>
                    {formatPartyReferencePolicyLabel(policy)}
                  </option>
                ))}
              </select>
              {errors.reference_policy?.message && (
                <p className="field-error" role="alert">
                  {errors.reference_policy.message}
                </p>
              )}
            </div>
          </div>

          <label className="catalog-checkbox">
            <input type="checkbox" disabled={isRestrictedPartner} {...register("active")} />
            <span>{es.catalog.agencies.activeCheckboxLabel}</span>
          </label>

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

export function AgenciesSection({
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
  const canWrite = hasCapability(membership, "configuration.manage");
  const queryClient = useQueryClient();

  const [editorState, setEditorState] = useState<AgencyEditorState>({ mode: "closed" });
  const [selectedAgency, setSelectedAgency] = useState<PartyAgencyRead | null>(null);
  const [historyAgency, setHistoryAgency] = useState<PartyAgencyRead | null>(null);
  const [notice, setNotice] = useState("");
  const [importKind, setImportKind] = useState<"closed" | "agencies" | "contacts">("closed");

  const unsaved = useUnsavedChangesController();
  const blocker = useCatalogUnsavedBlocker();

  const agenciesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agencies-directory"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
    enabled: importKind === "contacts" && canWrite,
  });

  const activeFilter =
    search.status === "active" ? "true" : search.status === "inactive" ? "false" : undefined;
  const policyFilter = search.reference_policy === "all" ? undefined : search.reference_policy;

  const agenciesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agencies", "list", {
      q: search.q,
      active: activeFilter ?? "all",
      reference_policy: policyFilter ?? "all",
      page: search.page,
    }),
    queryFn: ({ signal }) =>
      partiesApi.listAgencies(
        membership,
        {
          q: search.q,
          active: activeFilter,
          reference_policy: policyFilter,
          page: search.page,
        },
        signal,
      ),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      agency: PartyAgencyRead;
      nextActive: boolean;
      operationId: string;
    }): Promise<PartyAgencyRead> => {
      const profile = await partiesApi.reviseAgency(membership, csrfToken, vars.agency.id, {
        operation_id: vars.operationId,
        expected_revision: vars.agency.revision,
        active: vars.nextActive,
        reference_policy: vars.agency.reference_policy,
      });
      const { record } = await hydrateWrittenParty(
        profile,
        (id) => partiesApi.getAgency(membership, id),
        () =>
          fallbackAgencyRead(
            profile,
            {
              name: vars.agency.name,
              tax_id: vars.agency.tax_id,
              email: vars.agency.email,
              phone: vars.agency.phone,
            },
            vars.agency,
          ),
      );
      return record;
    },
  });

  async function invalidateAgenciesCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "agencies"),
    });
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "agencies-directory"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "agency-history", targetId),
      });
    }
  }

  async function invalidateContactsCache() {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "contacts"),
    });
  }

  const toggle = useCatalogActivationToggle<PartyAgencyRead>({
    executeToggle: (agency, nextActive, operationId) =>
      toggleMutation.mutateAsync({ agency, nextActive, operationId }),
    activeOf: (agency) => agency.active,
    onSuccess: (updated) => {
      setNotice(es.catalog.agencies.updatedNotice(updated.name ?? es.catalog.parties.emptyText));
      if (selectedAgency?.id === updated.id) {
        setSelectedAgency(updated);
      }
      void invalidateAgenciesCache(updated.id);
    },
  });

  function handleSaved(result: AgencyWriteResult, wasEdit: boolean) {
    setEditorState({ mode: "closed" });
    if (result.noChangeNotice) {
      setNotice(result.noChangeNotice);
      return;
    }
    const displayName = result.record.name ?? es.catalog.parties.emptyText;
    const baseNotice = wasEdit
      ? es.catalog.agencies.updatedNotice(displayName)
      : es.catalog.agencies.createdNotice(displayName);
    setNotice(
      result.refreshFailed ? `${baseNotice} ${es.catalog.parties.postSaveFetchFailed}` : baseNotice,
    );
    if (selectedAgency?.id === result.record.id) {
      setSelectedAgency(result.record);
    }
    void invalidateAgenciesCache(result.record.id);
  }

  function handleReloadAgency(fresh: PartyAgencyRead) {
    setEditorState((prev) => ({
      mode: "edit",
      agency: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.catalog.agencies.reloadedNotice(fresh.name ?? es.catalog.parties.emptyText));
  }

  function handleSearchExisting(suggestedNameQuery: string) {
    const applySearch = () => {
      setEditorState({ mode: "closed" });
      onSearchChange({
        ...search,
        q: suggestedNameQuery.slice(0, 100),
        status: "all",
        reference_policy: "all",
        page: 1,
      });
    };
    if (editorState.mode === "edit") {
      unsaved.requestLeaveConfirmation(applySearch);
      return;
    }
    applySearch();
  }

  if (selectedAgency) {
    const freshSelected =
      agenciesQuery.data?.data.find((item) => item.id === selectedAgency.id) ?? selectedAgency;
    return (
      <>
        <ContactsPanel
          key={freshSelected.id}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          agency={freshSelected}
          onClose={() => {
            setSelectedAgency(null);
          }}
        />
        <CatalogUnsavedBlockerDialog blocker={blocker} />
      </>
    );
  }

  const extraSelects: readonly FilterSelectConfig[] = [
    {
      key: "reference_policy",
      label: es.catalog.agencies.policyFilterLabel,
      value: search.reference_policy,
      options: [
        { value: "all", label: es.catalog.agencies.policyFilterAll },
        { value: "required", label: es.catalog.parties.policies.required },
        { value: "optional", label: es.catalog.parties.policies.optional },
        { value: "unused", label: es.catalog.parties.policies.unused },
      ],
      onChange: (value) =>
        onSearchChange({
          ...search,
          reference_policy: value as CatalogUrlSearch["reference_policy"],
          page: 1,
        }),
    },
  ];

  const columns: readonly DataTableColumn<PartyAgencyRead>[] = [
    {
      key: "name",
      header: es.catalog.agencies.columns.name,
      isRowHeader: true,
      render: (row) => <PartyIdentityCell name={row.name} taxId={row.tax_id} />,
    },
    {
      key: "contact",
      header: es.catalog.agencies.columns.contact,
      render: (row) => <PartyContactCell email={row.email} phone={row.phone} />,
    },
    {
      key: "policy",
      header: es.catalog.agencies.columns.policy,
      render: (row) => formatPartyReferencePolicyLabel(row.reference_policy),
    },
    {
      key: "status",
      header: es.catalog.agencies.columns.status,
      render: (row) => (
        <PartyStatusBadges
          active={row.active}
          activeLabel={es.catalog.agencies.statusActive}
          inactiveLabel={es.catalog.agencies.statusInactive}
          partnerStatus={row.partner_status}
          available={row.available}
        />
      ),
    },
    {
      key: "actions",
      header: es.catalog.agencies.columns.actions,
      align: "right",
      render: (row) => {
        const isAvailablePartner = row.partner_status === "available";
        return (
          <div className="catalog-row-actions">
            <Button
              onClick={() =>
                unsaved.requestLeaveConfirmation(() => {
                  setNotice("");
                  setImportKind("closed");
                  setEditorState({ mode: "closed" });
                  setSelectedAgency(row);
                })
              }
            >
              <Users aria-hidden="true" />
              {es.catalog.actions.contacts}
            </Button>
            {canWrite && isAvailablePartner && (
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportKind("closed");
                    setEditorState({ mode: "edit", agency: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
            )}
            {canWrite && (row.active || isAvailablePartner) && (
              <Button onClick={() => toggle.requestToggle(row)}>
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            )}
            <Button onClick={() => setHistoryAgency(row)}>
              <History aria-hidden="true" />
              {es.catalog.actions.history}
            </Button>
          </div>
        );
      },
    },
  ];

  const hasActiveFilter =
    Boolean(search.q.trim()) || search.status !== "all" || search.reference_policy !== "all";
  const listStatus = agenciesQuery.isPending
    ? "loading"
    : agenciesQuery.isError
      ? "error"
      : "ready";
  const rows = agenciesQuery.data?.data ?? [];

  return (
    <div className="catalog-section">
      {!canWrite && (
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

      {importKind === "agencies" && canWrite && (
        <CatalogImportPanel
          key="agencies"
          kind="agencies"
          executeCreate={(payload, operationId, signal) =>
            partiesApi.createAgency(
              membership,
              csrfToken,
              { ...payload, operation_id: operationId },
              signal,
            )
          }
          verifyDuplicate={createAgencyDuplicateVerifier(partiesApi, membership)}
          onAnyCreated={() => void invalidateAgenciesCache()}
          onRequestClose={() =>
            unsaved.requestLeaveConfirmation(() => {
              setImportKind("closed");
            })
          }
        />
      )}

      {importKind === "contacts" && canWrite && (
        <CatalogImportPanel
          key="contacts"
          kind="contacts"
          agencyDirectoryState={{
            agencies: agenciesDirectoryQuery.data?.agencies ?? [],
            status: agenciesDirectoryQuery.isPending
              ? "loading"
              : agenciesDirectoryQuery.isError
                ? "error"
                : "ready",
            truncated: agenciesDirectoryQuery.data?.truncated ?? false,
            onRetry: () => {
              void agenciesDirectoryQuery.refetch();
            },
          }}
          executeCreate={(payload, operationId, signal) =>
            partiesApi.createContact(
              membership,
              csrfToken,
              payload.agencyId,
              { ...payload.body, operation_id: operationId },
              signal,
            )
          }
          verifyDuplicate={createContactDuplicateVerifier(partiesApi, membership)}
          onAnyCreated={() => void invalidateContactsCache()}
          onRequestClose={() =>
            unsaved.requestLeaveConfirmation(() => {
              setImportKind("closed");
            })
          }
        />
      )}

      {editorState.mode !== "closed" && canWrite && (
        <AgencyEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.agency.id}:${editorState.agency.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingAgency={editorState.mode === "edit" ? editorState.agency : null}
          onSaved={handleSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
            })
          }
          onReloadAgency={handleReloadAgency}
          onSearchExisting={handleSearchExisting}
        />
      )}

      <FilterBar
        values={{ q: search.q, status: search.status, page: search.page }}
        searchPlaceholder={es.catalog.parties.searchPlaceholder}
        statusOptions={[
          { value: "all", label: es.catalog.agencies.statusFilterAll },
          { value: "active", label: es.catalog.agencies.statusFilterActive },
          { value: "inactive", label: es.catalog.agencies.statusFilterInactive },
        ]}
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
            reference_policy: "all",
            page: 1,
          })
        }
      />

      <DataTable
        title={es.catalog.agencies.tableTitle}
        icon={<Building2 aria-hidden="true" />}
        caption={es.catalog.agencies.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.catalog.agencies.loadingTitle}
        emptyTitle={
          hasActiveFilter ? es.catalog.agencies.emptyFilteredTitle : es.catalog.agencies.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.catalog.agencies.emptyFilteredDescription
            : es.catalog.agencies.emptyDescription
        }
        errorTitle={es.catalog.agencies.errorTitle}
        errorDescription={
          agenciesQuery.error instanceof Error ? agenciesQuery.error.message : undefined
        }
        onRetry={() => void agenciesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <div className="actions">
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setEditorState({ mode: "closed" });
                    setImportKind("agencies");
                  })
                }
              >
                <Upload aria-hidden="true" />
                {es.catalog.actions.importAction}
              </Button>
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setEditorState({ mode: "closed" });
                    setImportKind("contacts");
                  })
                }
              >
                <Upload aria-hidden="true" />
                {es.catalog.actions.importContactsAction}
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportKind("closed");
                    setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                  })
                }
              >
                <Plus aria-hidden="true" />
                {es.catalog.actions.createAgency}
              </Button>
            </div>
          ) : undefined
        }
        pagination={
          agenciesQuery.data
            ? {
                page: agenciesQuery.data.page,
                hasMore: agenciesQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: agenciesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyAgency && (
        <AgencyHistoryPanel
          partiesApi={partiesApi}
          membership={membership}
          agencyId={historyAgency.id}
          agencyName={historyAgency.name ?? es.catalog.parties.emptyText}
          onClose={() => setHistoryAgency(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.catalog.agencies.confirmToggleTitle(record.active)}
        description={(record) =>
          es.catalog.agencies.confirmToggleDescription(
            record.name ?? es.catalog.parties.emptyText,
            record.active,
          )
        }
        confirmLabel={(record) => es.catalog.agencies.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
