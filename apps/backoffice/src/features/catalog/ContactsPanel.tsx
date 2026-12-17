import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, History, Pencil, Plus, Power, Users } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  PartiesApi,
  PartyAgencyRead,
  PartyContactCreateInput,
  PartyContactProfile,
  PartyContactRead,
} from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { UrlListFilters } from "../../lib/url-filters";
import { ContactHistoryPanel } from "./CatalogHistoryPanel";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  useCatalogActivationToggle,
} from "./catalog-shared";
import {
  buildCanonicalConflictRows,
  buildContactPartnerPayload,
  contactPartnerFieldAliases,
  didContactCanonicalChange,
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

type ContactFormValues = {
  name: string;
  email: string;
  phone: string;
  active: boolean;
};

type ContactWriteResult = {
  record: PartyContactRead;
  refreshFailed: boolean;
};

type ContactEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; contact: PartyContactRead; reloadSeq: number };

const allowedContactFields = new Set<keyof ContactFormValues>(["name", "email", "phone", "active"]);

function fallbackContactRead(
  agencyId: string,
  profile: PartyContactProfile,
  values: { name: string | null; email: string | null; phone: string | null },
  previous?: PartyContactRead | null,
): PartyContactRead {
  return {
    id: profile.id,
    partner_id: profile.partner_id,
    active: profile.active,
    revision: profile.revision,
    agency_id: agencyId,
    name: values.name,
    email: values.email,
    phone: values.phone,
    partner_version: previous?.partner_version ?? null,
    partner_status: previous?.partner_status ?? "available",
    available: previous?.available ?? profile.active,
  };
}

function ContactEditorForm({
  partiesApi,
  membership,
  csrfToken,
  agencyId,
  mode,
  editingContact,
  onSaved,
  onCancel,
  onReloadContact,
  onSearchExisting,
  onDirtyChange,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  agencyId: string;
  mode: "create" | "edit";
  editingContact: PartyContactRead | null;
  onSaved: (result: ContactWriteResult, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadContact: (contact: PartyContactRead) => void;
  onSearchExisting: (suggestedNameQuery: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const isRestrictedPartner =
    mode === "edit" && editingContact !== null && editingContact.partner_status !== "available";
  const missingPartnerVersion =
    mode === "edit" && editingContact !== null && editingContact.partner_version === null;

  const writeMutation = useMutation({
    mutationFn: async (vars: {
      values: ContactFormValues;
      operationId: string;
    }): Promise<PartyContactProfile> => {
      if (mode === "edit" && editingContact) {
        const canonicalChanged = didContactCanonicalChange(vars.values, editingContact);
        if (canonicalChanged) {
          if (isRestrictedPartner || !editingContact.partner_version) {
            throw new ApiRequestError(
              409,
              "partner_version_missing",
              es.catalog.parties.partnerMissingVersionNotice,
              { uncertain: false },
            );
          }
          return partiesApi.reviseContact(membership, csrfToken, agencyId, editingContact.id, {
            operation_id: vars.operationId,
            expected_revision: editingContact.revision,
            active: vars.values.active,
            partner: buildContactPartnerPayload(vars.values),
            expected_partner_version: editingContact.partner_version,
          });
        }
        return partiesApi.reviseContact(membership, csrfToken, agencyId, editingContact.id, {
          operation_id: vars.operationId,
          expected_revision: editingContact.revision,
          active: vars.values.active,
        });
      }

      const payload: PartyContactCreateInput = {
        operation_id: vars.operationId,
        expected_revision: 0,
        active: vars.values.active,
        partner: buildContactPartnerPayload(vars.values),
      };
      return partiesApi.createContact(membership, csrfToken, agencyId, payload);
    },
  });

  const controller = useServerValidatedForm<ContactFormValues, ContactWriteResult>({
    defaultValues: {
      name: editingContact?.name ?? "",
      email: editingContact?.email ?? "",
      phone: editingContact?.phone ?? "",
      active: editingContact?.active ?? true,
    },
    allowedFields: allowedContactFields,
    fieldAliases: contactPartnerFieldAliases,
    expectedRevision: mode === "edit" && editingContact ? editingContact.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      const profile = await writeMutation.mutateAsync({ values, operationId });
      const partnerPayload = buildContactPartnerPayload(values);
      return hydrateWrittenParty(
        profile,
        (id) => partiesApi.getContact(membership, agencyId, id),
        () => fallbackContactRead(agencyId, profile, partnerPayload, editingContact),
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

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const heading =
    mode === "edit" && editingContact
      ? es.catalog.contacts.editHeading(editingContact.name ?? es.catalog.parties.emptyText)
      : es.catalog.contacts.createHeading;

  const canonicalFieldsDisabled = isRestrictedPartner || missingPartnerVersion;

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingContact}
      controller={controller}
      errorFallback={es.catalog.contacts.errorTitle}
      fetchLatest={(id, signal) => partiesApi.getContact(membership, agencyId, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        ...buildCanonicalConflictRows(serverSnapshot, draftValues, false),
        {
          label: es.catalog.parties.fields.active,
          serverValue: serverSnapshot.active
            ? es.catalog.contacts.statusActive
            : es.catalog.contacts.statusInactive,
          draftValue: draftValues.active
            ? es.catalog.contacts.statusActive
            : es.catalog.contacts.statusInactive,
        },
      ]}
      onReloadRecord={onReloadContact}
      extraFeedback={
        mode === "create" ? (
          <PartyDuplicateBanner
            key={duplicateExistingPartnerId ?? "none"}
            partnerId={duplicateExistingPartnerId}
            typedName={draftValues.name ?? ""}
            linkPayload={{ active: draftValues.active ?? true }}
            onExecuteLink={async ({ partnerId, extra }, operationId) => {
              const profile = await partiesApi.createContact(membership, csrfToken, agencyId, {
                operation_id: operationId,
                expected_revision: 0,
                active: extra.active,
                partner_id: partnerId,
              });
              return hydrateWrittenParty(
                profile,
                (id) => partiesApi.getContact(membership, agencyId, id),
                () =>
                  fallbackContactRead(agencyId, profile, { name: null, email: null, phone: null }),
              );
            }}
            onLinkedSuccess={(result) => onSaved(result, false)}
            onSearchExisting={onSearchExisting}
          />
        ) : (
          <PartyEditDuplicateNotice
            visible={duplicateExistingPartnerId !== null}
            includeTaxId={false}
          />
        )
      }
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          {editingContact && <PartyPartnerStatusNotice status={editingContact.partner_status} />}
          {missingPartnerVersion && !isRestrictedPartner && (
            <p className="status lab-notice" role="status">
              {es.catalog.parties.partnerMissingVersionNotice}
            </p>
          )}
          <div className="catalog-form-grid">
            <PartyCanonicalFields
              register={register}
              errors={errors}
              includeTaxId={false}
              disabled={canonicalFieldsDisabled}
            />
          </div>

          <label className="catalog-checkbox">
            <input type="checkbox" disabled={isRestrictedPartner} {...register("active")} />
            <span>{es.catalog.contacts.activeCheckboxLabel}</span>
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

export function ContactsPanel({
  partiesApi,
  membership,
  csrfToken,
  agency,
  onClose,
  onDirtyChange,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  agency: PartyAgencyRead;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const canWrite = hasCapability(membership, "configuration.manage");
  const agencyAvailable = agency.available;
  const queryClient = useQueryClient();
  const headingId = useId();

  const [filters, setFilters] = useState<UrlListFilters>({ q: "", status: "all", page: 1 });
  const [editorState, setEditorState] = useState<ContactEditorState>({ mode: "closed" });
  const [historyContact, setHistoryContact] = useState<PartyContactRead | null>(null);
  const [notice, setNotice] = useState("");
  const [localDirty, setLocalDirty] = useState(false);

  const unsaved = useUnsavedChangesRegistry(
    "catalog-contacts",
    editorState.mode !== "closed" && localDirty,
  );

  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      setLocalDirty(dirty);
      onDirtyChange(dirty);
    },
    [onDirtyChange],
  );

  const activeFilter =
    filters.status === "active" ? "true" : filters.status === "inactive" ? "false" : undefined;

  const contactsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "contacts", agency.id, {
      q: filters.q,
      active: activeFilter ?? "all",
      page: filters.page,
    }),
    queryFn: ({ signal }) =>
      partiesApi.listContacts(
        membership,
        agency.id,
        {
          q: filters.q,
          active: activeFilter,
          page: filters.page,
        },
        signal,
      ),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      contact: PartyContactRead;
      nextActive: boolean;
      operationId: string;
    }): Promise<PartyContactRead> => {
      const profile = await partiesApi.reviseContact(
        membership,
        csrfToken,
        agency.id,
        vars.contact.id,
        {
          operation_id: vars.operationId,
          expected_revision: vars.contact.revision,
          active: vars.nextActive,
        },
      );
      const { record } = await hydrateWrittenParty(
        profile,
        (id) => partiesApi.getContact(membership, agency.id, id),
        () =>
          fallbackContactRead(
            agency.id,
            profile,
            {
              name: vars.contact.name,
              email: vars.contact.email,
              phone: vars.contact.phone,
            },
            vars.contact,
          ),
      );
      return record;
    },
  });

  async function invalidateContactsCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "contacts", agency.id),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "contact-history", agency.id, targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<PartyContactRead>({
    executeToggle: (contact, nextActive, operationId) =>
      toggleMutation.mutateAsync({ contact, nextActive, operationId }),
    activeOf: (contact) => contact.active,
    onSuccess: (updated) => {
      setNotice(es.catalog.contacts.updatedNotice(updated.name ?? es.catalog.parties.emptyText));
      void invalidateContactsCache(updated.id);
    },
  });

  function handleSaved(result: ContactWriteResult, wasEdit: boolean) {
    handleDirtyChange(false);
    setEditorState({ mode: "closed" });
    const displayName = result.record.name ?? es.catalog.parties.emptyText;
    const baseNotice = wasEdit
      ? es.catalog.contacts.updatedNotice(displayName)
      : es.catalog.contacts.createdNotice(displayName);
    setNotice(
      result.refreshFailed ? `${baseNotice} ${es.catalog.parties.postSaveFetchFailed}` : baseNotice,
    );
    void invalidateContactsCache(result.record.id);
  }

  function handleReloadContact(fresh: PartyContactRead) {
    handleDirtyChange(false);
    setEditorState((prev) => ({
      mode: "edit",
      contact: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.catalog.contacts.reloadedNotice(fresh.name ?? es.catalog.parties.emptyText));
  }

  function handleSearchExisting(suggestedNameQuery: string) {
    const applySearch = () => {
      handleDirtyChange(false);
      setEditorState({ mode: "closed" });
      setFilters({ q: suggestedNameQuery.slice(0, 100), status: "all", page: 1 });
    };
    if (editorState.mode === "edit") {
      unsaved.requestLeaveConfirmation(applySearch);
      return;
    }
    applySearch();
  }

  const columns: readonly DataTableColumn<PartyContactRead>[] = [
    {
      key: "name",
      header: es.catalog.contacts.columns.name,
      isRowHeader: true,
      render: (row) => <PartyIdentityCell name={row.name} />,
    },
    {
      key: "contact",
      header: es.catalog.contacts.columns.contact,
      render: (row) => <PartyContactCell email={row.email} phone={row.phone} />,
    },
    {
      key: "status",
      header: es.catalog.contacts.columns.status,
      render: (row) => (
        <PartyStatusBadges
          active={row.active}
          activeLabel={es.catalog.contacts.statusActive}
          inactiveLabel={es.catalog.contacts.statusInactive}
          partnerStatus={row.partner_status}
          available={row.available}
        />
      ),
    },
    {
      key: "actions",
      header: es.catalog.contacts.columns.actions,
      align: "right",
      render: (row) => {
        const canEditRow = canWrite && agencyAvailable && row.partner_status === "available";
        const canToggleRow =
          canWrite && (row.active ? true : agencyAvailable && row.partner_status === "available");
        return (
          <div className="catalog-row-actions">
            {canEditRow && (
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setEditorState({ mode: "edit", contact: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
            )}
            {canToggleRow && (
              <Button onClick={() => toggle.requestToggle(row)}>
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            )}
            <Button onClick={() => setHistoryContact(row)}>
              <History aria-hidden="true" />
              {es.catalog.actions.history}
            </Button>
          </div>
        );
      },
    },
  ];

  const hasActiveFilter = Boolean(filters.q.trim()) || filters.status !== "all";
  const listStatus = contactsQuery.isPending
    ? "loading"
    : contactsQuery.isError
      ? "error"
      : "ready";
  const rows = contactsQuery.data?.data ?? [];
  const agencyTitleName = agency.name ?? es.catalog.parties.emptyText;

  return (
    <section className="catalog-section" aria-labelledby={headingId}>
      <div className="catalog-editor-header">
        <h2 id={headingId}>{es.catalog.contacts.sectionTitle(agencyTitleName)}</h2>
        <Button onClick={() => unsaved.requestLeaveConfirmation(onClose)}>
          <ArrowLeft aria-hidden="true" />
          {es.catalog.actions.backToAgencies}
        </Button>
      </div>

      {!agencyAvailable && (
        <p className="status lab-notice" role="status">
          {es.catalog.contacts.agencyInactiveNotice}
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

      {editorState.mode !== "closed" && canWrite && (
        <ContactEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.contact.id}:${editorState.contact.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          agencyId={agency.id}
          mode={editorState.mode}
          editingContact={editorState.mode === "edit" ? editorState.contact : null}
          onSaved={handleSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              handleDirtyChange(false);
              setEditorState({ mode: "closed" });
            })
          }
          onReloadContact={handleReloadContact}
          onSearchExisting={handleSearchExisting}
          onDirtyChange={handleDirtyChange}
        />
      )}

      <FilterBar
        values={filters}
        searchPlaceholder={es.catalog.parties.searchPlaceholder}
        onChange={setFilters}
        onClearAll={() => setFilters({ q: "", status: "all", page: 1 })}
      />

      <DataTable
        title={es.catalog.contacts.tableTitle}
        icon={<Users aria-hidden="true" />}
        caption={es.catalog.contacts.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.catalog.contacts.loadingTitle}
        emptyTitle={
          hasActiveFilter ? es.catalog.contacts.emptyFilteredTitle : es.catalog.contacts.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.catalog.contacts.emptyFilteredDescription
            : es.catalog.contacts.emptyDescription
        }
        errorTitle={es.catalog.contacts.errorTitle}
        errorDescription={
          contactsQuery.error instanceof Error ? contactsQuery.error.message : undefined
        }
        onRetry={() => void contactsQuery.refetch()}
        toolbarActions={
          canWrite && agencyAvailable ? (
            <Button
              variant="primary"
              onClick={() =>
                unsaved.requestLeaveConfirmation(() => {
                  setNotice("");
                  setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                })
              }
            >
              <Plus aria-hidden="true" />
              {es.catalog.actions.createContact}
            </Button>
          ) : undefined
        }
        pagination={
          contactsQuery.data
            ? {
                page: contactsQuery.data.page,
                hasMore: contactsQuery.data.has_more,
                onPageChange: (nextPage) => setFilters((prev) => ({ ...prev, page: nextPage })),
                disabled: contactsQuery.isFetching,
              }
            : undefined
        }
      />

      {historyContact && (
        <ContactHistoryPanel
          partiesApi={partiesApi}
          membership={membership}
          agencyId={agency.id}
          contactId={historyContact.id}
          contactName={historyContact.name ?? es.catalog.parties.emptyText}
          onClose={() => setHistoryContact(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.catalog.contacts.confirmToggleTitle(record.active)}
        description={(record) =>
          es.catalog.contacts.confirmToggleDescription(
            record.name ?? es.catalog.parties.emptyText,
            record.active,
          )
        }
        confirmLabel={(record) => es.catalog.contacts.confirmToggleAction(record.active)}
      />
    </section>
  );
}
