import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, History, Plus, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type {
  FinanceApi,
  FinancePaymentTermsChange,
  FinancePaymentTermsInput,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { createPartiesApi, loadAgenciesDirectory } from "../../api/parties-api";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { StatePanel } from "../../components/StatePanel";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { ApiRequestError, isRevisionConflictError } from "../../lib/server-errors";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { canChangeFinance } from "./finance-helpers";
import { FinancePageFrame, useFinanceBlocker } from "./finance-shared";
import {
  canonicalTermsFingerprint,
  draftFromPaymentTerms,
  formatPaymentTermsChanges,
  isAvailableAgency,
  type PaymentTermAgencyDraft,
  type PaymentTermsDraft,
  parseOptionalTermDays,
  parseTermDays,
} from "./payment-terms-helpers";
import { SelectField } from "./SelectField";

const copy = es.finance.receivable.paymentTerms;
const WRITE = ["finance.receivable"] as const;
const EMPTY_DIRECTORY = new Map();

export function PaymentTermsView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const canEdit = canChangeFinance(membership, ...WRITE);
  const partiesApi = useMemo(() => createPartiesApi(), []);
  const blocker = useFinanceBlocker();
  const noticeRef = useRef<HTMLParagraphElement>(null);

  const [historyPage, setHistoryPage] = useState(1);
  const [draft, setDraft] = useState<PaymentTermsDraft | null>(null);
  const [loadedRevision, setLoadedRevision] = useState<number | null>(null);
  const [defaultError, setDefaultError] = useState("");
  const [agencyErrors, setAgencyErrors] = useState<Record<string, string>>({});
  const [selectedAgencyId, setSelectedAgencyId] = useState("");
  const [newAgencyDays, setNewAgencyDays] = useState("");
  const [addError, setAddError] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const termsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "payment-terms"),
    queryFn: ({ signal }) => financeApi.getPaymentTerms(membership, signal),
    staleTime: 0,
  });
  const agenciesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance-agencies"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
    staleTime: 60_000,
  });
  const historyQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "payment-terms-history", historyPage),
    queryFn: ({ signal }) => financeApi.getPaymentTermsHistory(membership, historyPage, signal),
    staleTime: 0,
  });

  const directoryById = agenciesQuery.data?.byId ?? EMPTY_DIRECTORY;
  const terms = termsQuery.data;

  useEffect(() => {
    if (!terms) return;
    if (loadedRevision === terms.revision && draft !== null) return;
    setDraft(draftFromPaymentTerms(terms, directoryById));
    setLoadedRevision(terms.revision);
    setDefaultError("");
    setAgencyErrors({});
  }, [terms, directoryById, loadedRevision, draft]);

  useEffect(() => {
    if (loadedRevision === null || directoryById.size === 0) return;
    setDraft((prev) => {
      if (!prev) return prev;
      let changed = false;
      const agencies = prev.agencies.map((entry) => {
        const dir = directoryById.get(entry.agency_id);
        const deactivated = !isAvailableAgency(dir);
        const agencyName = entry.agency_name ?? dir?.name ?? null;
        if (entry.deactivated === deactivated && entry.agency_name === agencyName) {
          return entry;
        }
        changed = true;
        return {
          ...entry,
          agency_name: agencyName,
          deactivated,
        };
      });
      return changed ? { ...prev, agencies } : prev;
    });
  }, [directoryById, loadedRevision]);

  useEffect(() => {
    if (notice || errorMessage) noticeRef.current?.focus();
  }, [notice, errorMessage]);

  const dirty = useMemo(() => {
    if (!terms || !draft) return false;
    const saved = draftFromPaymentTerms(terms, directoryById);
    return (
      canonicalTermsFingerprint(draft) !== canonicalTermsFingerprint(saved) ||
      selectedAgencyId !== "" ||
      newAgencyDays.trim() !== ""
    );
  }, [terms, draft, directoryById, selectedAgencyId, newAgencyDays]);

  useUnsavedChangesRegistry("finance.payment-terms", canEdit && dirty);

  const command = useIdempotentCommand<FinancePaymentTermsInput, typeof terms>(
    (payload, _operationId) => financeApi.savePaymentTerms(membership, csrfToken, payload),
  );

  async function refreshAfterWrite() {
    await queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  }

  function addAgencyOverride() {
    if (!draft) return;
    setAddError("");
    if (!selectedAgencyId) {
      setAddError(copy.validation.agencyMissing);
      return;
    }
    if (draft.agencies.some((entry) => entry.agency_id === selectedAgencyId)) {
      setAddError(copy.validation.duplicate);
      return;
    }
    const parsedDays = parseTermDays(newAgencyDays);
    if (parsedDays === "invalid") {
      setAddError(copy.validation.agencyRange);
      return;
    }
    const dir = directoryById.get(selectedAgencyId);
    setDraft({
      ...draft,
      agencies: [
        ...draft.agencies,
        {
          agency_id: selectedAgencyId,
          agency_name: dir?.name ?? selectedAgencyId,
          days: String(parsedDays),
          deactivated: false,
        },
      ],
    });
    setSelectedAgencyId("");
    setNewAgencyDays("");
  }

  function buildPayload(): FinancePaymentTermsInput | null {
    if (!draft) return null;
    setDefaultError("");
    setAgencyErrors({});
    setAddError("");
    setErrorMessage("");
    setNotice("");

    if (selectedAgencyId !== "" || newAgencyDays.trim() !== "") {
      setAddError(copy.validation.pendingAgency);
      return null;
    }

    const defaultDays = parseOptionalTermDays(draft.defaultDays);
    let valid = defaultDays !== "invalid";
    if (!valid) {
      setDefaultError(copy.validation.defaultRange);
    }

    const nextAgencyErrors: Record<string, string> = {};
    const agencies: { agency_id: string; days: number }[] = [];
    for (const entry of draft.agencies) {
      const parsed = parseTermDays(entry.days);
      if (parsed === "invalid") {
        nextAgencyErrors[entry.agency_id] = copy.validation.agencyRange;
        valid = false;
      } else {
        agencies.push({ agency_id: entry.agency_id, days: parsed });
      }
    }
    if (!valid) {
      setAgencyErrors(nextAgencyErrors);
      return null;
    }

    return {
      operation_id: "",
      expected_revision: draft.revision,
      default_days: defaultDays === "invalid" ? null : defaultDays,
      agencies,
    };
  }

  async function dispatchSave(basePayload: FinancePaymentTermsInput) {
    try {
      const outcome = await command.submit(basePayload);
      if (outcome.status === "succeeded" && outcome.result) {
        const saved = outcome.result;
        setDraft(draftFromPaymentTerms(saved, directoryById));
        setLoadedRevision(saved.revision);
        setNotice(copy.saved);
        await refreshAfterWrite();
      }
    } catch (error) {
      if (isRevisionConflictError(error)) {
        setErrorMessage(copy.conflict);
        setLoadedRevision(null);
        await refreshAfterWrite();
        return;
      }
      if (!isUncertainWriteOutcome(error)) {
        setErrorMessage(error instanceof ApiRequestError ? error.message : es.finance.errors.write);
      }
    }
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!canEdit || command.pending) return;
    const basePayload = buildPayload();
    if (!basePayload) return;
    await dispatchSave({ ...basePayload, operation_id: crypto.randomUUID() });
  }

  const assignedIds = new Set(draft?.agencies.map((entry) => entry.agency_id) ?? []);
  const availableAgencies = (agenciesQuery.data?.agencies ?? []).filter(
    (agency) => isAvailableAgency(agency) && !assignedIds.has(agency.id),
  );

  const agencyColumns: readonly DataTableColumn<PaymentTermAgencyDraft>[] = [
    {
      key: "agency",
      header: copy.agencyColumn,
      isRowHeader: true,
      render: (entry) => (
        <div className="place-name-cell">
          <span>
            {entry.deactivated
              ? copy.deactivatedLabel(entry.agency_name ?? entry.agency_id)
              : (entry.agency_name ?? entry.agency_id)}
          </span>
          {entry.deactivated && <span className="help">{copy.deactivatedHelp}</span>}
        </div>
      ),
    },
    {
      key: "days",
      header: copy.daysColumn,
      render: (entry) => {
        const label = entry.agency_name ?? entry.agency_id;
        if (!canEdit || entry.deactivated) {
          return copy.historyChanges.days(Number(entry.days));
        }
        return (
          <div>
            <Input
              type="text"
              inputMode="numeric"
              aria-label={`${copy.daysColumn}: ${label}`}
              aria-invalid={Boolean(agencyErrors[entry.agency_id]) || undefined}
              value={entry.days}
              onChange={(event) => {
                const value = event.target.value;
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        agencies: prev.agencies.map((item) =>
                          item.agency_id === entry.agency_id ? { ...item, days: value } : item,
                        ),
                      }
                    : prev,
                );
              }}
            />
            {agencyErrors[entry.agency_id] && (
              <p className="field-error">{agencyErrors[entry.agency_id]}</p>
            )}
          </div>
        );
      },
    },
    ...(canEdit
      ? [
          {
            key: "actions",
            header: copy.actionsColumn,
            align: "right" as const,
            render: (entry: PaymentTermAgencyDraft) => (
              <Button
                aria-label={copy.removeAgency(entry.agency_name ?? entry.agency_id)}
                disabled={command.pending}
                onClick={() =>
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          agencies: prev.agencies.filter(
                            (item) => item.agency_id !== entry.agency_id,
                          ),
                        }
                      : prev,
                  )
                }
              >
                <Trash2 aria-hidden="true" />
                {copy.remove}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const historyColumns: readonly DataTableColumn<FinancePaymentTermsChange>[] = [
    {
      key: "when",
      header: copy.historyColumns.revision,
      isRowHeader: true,
      render: (item) => copy.historyRevision(item.after.revision),
    },
    {
      key: "who",
      header: copy.historyColumns.actor,
      render: (item) =>
        copy.historyBy(
          formatCatalogActorLabel(item.actor_user_id, item.actor_name),
          formatCatalogInstant(item.occurred_at),
        ),
    },
    {
      key: "summary",
      header: copy.historyColumns.changes,
      render: (item) => (
        <div className="place-name-cell">
          {formatPaymentTermsChanges(item).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      ),
    },
  ];

  return (
    <FinancePageFrame
      current="receivable"
      title={copy.title}
      subtitle={copy.subtitle}
      readOnlyNotice={copy.readOnly}
      membership={membership}
      writeCapabilities={WRITE}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/por-cobrar" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>

      {notice && (
        <p ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {notice}
        </p>
      )}
      {errorMessage && (
        <p ref={noticeRef} tabIndex={-1} className="status error" role="alert">
          {errorMessage}
        </p>
      )}
      {command.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={command.blockedByUncertain}
          pending={command.pending}
          onRetryOriginal={() => {
            void command.retryOriginal().then((outcome) => {
              if (outcome && outcome.status === "succeeded" && outcome.result) {
                setDraft(draftFromPaymentTerms(outcome.result, directoryById));
                setLoadedRevision(outcome.result.revision);
                setNotice(copy.saved);
                void refreshAfterWrite();
              }
            });
          }}
          onDiscard={command.discardUncertain}
        />
      )}

      {termsQuery.isPending || !draft ? (
        termsQuery.isError ? (
          <StatePanel
            kind="error"
            title={copy.error}
            description={termsQuery.error?.message}
            onRetry={() => void termsQuery.refetch()}
          />
        ) : (
          <StatePanel kind="loading" title={copy.loading} />
        )
      ) : (
        <form
          className="reservation-form-stack"
          onSubmit={(event) => void handleSave(event)}
          noValidate
        >
          <section className="editor" aria-label={copy.title}>
            {terms?.default_days === null && (
              <p className="status lab-notice">{copy.notConfigured}</p>
            )}
            {terms?.saved_at && (
              <p className="help">{copy.lastSaved(formatCatalogInstant(terms.saved_at))}</p>
            )}
            <FormField
              label={copy.defaultLabel}
              hint={copy.defaultHint}
              error={defaultError || undefined}
              type="text"
              inputMode="numeric"
              disabled={!canEdit || command.pending}
              value={draft.defaultDays}
              onChange={(event) =>
                setDraft((prev) => (prev ? { ...prev, defaultDays: event.target.value } : prev))
              }
            />
          </section>

          <DataTable
            title={copy.agenciesTitle}
            icon={<SlidersHorizontal aria-hidden="true" />}
            caption={copy.agenciesHelp}
            columns={agencyColumns}
            rows={draft.agencies}
            getRowKey={(entry) => entry.agency_id}
            status="ready"
            emptyTitle={copy.noAgencies}
          />

          {canEdit && (
            <>
              <section className="editor" aria-label={copy.addSection}>
                <h2>{copy.addSection}</h2>
                <div className="catalog-form-grid">
                  <div className="field">
                    <SelectField
                      label={copy.agencyColumn}
                      disabled={command.pending || availableAgencies.length === 0}
                      value={selectedAgencyId}
                      options={[
                        { value: "", label: copy.chooseAgency },
                        ...availableAgencies.map((agency) => ({
                          value: agency.id,
                          label: agency.name ?? agency.id,
                        })),
                      ]}
                      onChange={(event) => {
                        setSelectedAgencyId(event.target.value);
                        setAddError("");
                      }}
                    />
                  </div>
                  <div className="field">
                    <FormField
                      label={copy.agencyDaysLabel}
                      hint={copy.daysHint}
                      type="text"
                      inputMode="numeric"
                      disabled={command.pending}
                      value={newAgencyDays}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addAgencyOverride();
                        }
                      }}
                      onChange={(event) => {
                        setNewAgencyDays(event.target.value);
                        setAddError("");
                      }}
                    />
                  </div>
                </div>
                {addError && <p className="field-error">{addError}</p>}
                <div className="actions">
                  <Button type="button" disabled={command.pending} onClick={addAgencyOverride}>
                    <Plus aria-hidden="true" />
                    {copy.addButton}
                  </Button>
                </div>
              </section>
              <div className="actions">
                <Button variant="primary" type="submit" disabled={command.pending}>
                  <Save aria-hidden="true" />
                  {command.pending ? copy.saving : copy.save}
                </Button>
              </div>
            </>
          )}
        </form>
      )}

      <DataTable
        title={copy.historyTitle}
        icon={<History aria-hidden="true" />}
        caption={copy.historyTitle}
        columns={historyColumns}
        rows={historyQuery.data?.data ?? []}
        getRowKey={(item) => item.operation_id}
        status={historyQuery.isPending ? "loading" : historyQuery.isError ? "error" : "ready"}
        loadingTitle={copy.historyLoading}
        emptyTitle={copy.historyEmpty}
        errorDescription={historyQuery.isError ? copy.historyError : undefined}
        onRetry={() => void historyQuery.refetch()}
        pagination={
          historyQuery.data
            ? {
                page: historyQuery.data.page,
                hasMore: historyQuery.data.has_more,
                onPageChange: (page) => setHistoryPage(page),
                disabled: historyQuery.isFetching,
              }
            : undefined
        }
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </FinancePageFrame>
  );
}
