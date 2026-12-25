import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { History, Trash2 } from "lucide-react";
import { type ChangeEvent, type RefObject, useId, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  ReservationsApi,
  ReservationVoucherSettings,
  ReservationVoucherSettingsChange,
  ReservationVoucherSettingsInput,
} from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController, useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { CatalogEditorSection, CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";
import { formatSantoDomingoDateTime } from "./santo-domingo-time";
import {
  buildVoucherSettingsComparison,
  COMPANY_FIELDS,
  formatVoucherSettingsChange,
  logoSource,
  prepareVoucherSettings,
  readLogoFile,
  sampleVoucher,
  VOUCHER_SETTINGS_PATHS,
  VOUCHER_TYPES,
  type VoucherSettingsFormValues,
  type VoucherSettingsPath,
  type VoucherSettingsRecord,
  type VoucherType,
  voucherSettingsToFormValues,
} from "./voucher-settings-helpers";

const copy = es.reservations.voucherSettings;

/** The operator has a single record of settings: the shared editor only needs a stable id. */
const toRecord = (settings: ReservationVoucherSettings): VoucherSettingsRecord => ({
  ...settings,
  id: "voucher-settings",
});

type ViewProps = {
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
};

export function VoucherSettingsView({
  headingRef,
  ...props
}: ViewProps & { headingRef: RefObject<HTMLHeadingElement | null> }) {
  const { reservationsApi, membership } = props;
  const queryClient = useQueryClient();
  const unsaved = useUnsavedChangesController();
  const [notice, setNotice] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editorSeq, setEditorSeq] = useState(0);
  const historyButton = useRef<HTMLButtonElement>(null);
  const settingsKey = scopedQueryKey(membership, "reservations", "voucher-settings");
  const historyKey = scopedQueryKey(membership, "reservations", "voucher-settings-history");

  // Read again on every visit and never behind an open form, which would lose its edits.
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: async ({ signal }) =>
      toRecord(await reservationsApi.getVoucherSettings(membership, signal)),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      unsaved.hasUnsavedChanges() && current.pathname !== next.pathname,
    withResolver: true,
    enableBeforeUnload: unsaved.anyDirty,
  });

  function openRecord(record: VoucherSettingsRecord, message: string) {
    queryClient.setQueryData(settingsKey, record);
    setEditorSeq((current) => current + 1);
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: historyKey });
  }

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.routes.settings.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.routes.settings.heading}
          </h1>
          <p className="muted">{copy.subtitle}</p>
        </div>
        <Button
          ref={historyButton}
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <History aria-hidden="true" />
          {es.catalog.actions.history}
        </Button>
      </div>

      {notice && (
        <p className="status lab-notice" role="status">
          {notice}
        </p>
      )}

      {historyOpen && (
        <CatalogHistoryPanel<ReservationVoucherSettingsChange>
          recordName={es.routes.settings.heading}
          queryKeyPrefix={historyKey}
          fetchPage={(page, signal) =>
            reservationsApi.getVoucherSettingsHistory(membership, page, signal)
          }
          formatEntryChanges={formatVoucherSettingsChange}
          onClose={() => {
            setHistoryOpen(false);
            historyButton.current?.focus();
          }}
        />
      )}

      {settings.isPending ? (
        <StatePanel kind="loading" title={copy.loading} />
      ) : settings.isError ? (
        <StatePanel
          kind="error"
          title={copy.loadFailed}
          description={settings.error.message}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <VoucherSettingsEditor
          key={editorSeq}
          {...props}
          record={settings.data}
          focusHeading={editorSeq > 0}
          onSaved={(record) => {
            unsaved.clearAllDirty();
            openRecord(record, copy.savedNotice(record.revision));
          }}
          onReloaded={(record) => openRecord(record, copy.reloadedNotice)}
          onDiscard={() =>
            unsaved.requestLeaveConfirmation(() => {
              setNotice("");
              setEditorSeq((current) => current + 1);
            })
          }
        />
      )}

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}

function VoucherSettingsEditor({
  reservationsApi,
  membership,
  csrfToken,
  record,
  focusHeading,
  onSaved,
  onReloaded,
  onDiscard,
}: ViewProps & {
  record: VoucherSettingsRecord;
  focusHeading: boolean;
  onSaved: (record: VoucherSettingsRecord) => void;
  onReloaded: (record: VoucherSettingsRecord) => void;
  onDiscard: () => void;
}) {
  const save = useMutation({
    mutationFn: async (input: ReservationVoucherSettingsInput) =>
      toRecord(await reservationsApi.saveVoucherSettings(membership, csrfToken, input)),
  });
  const controller = useServerValidatedForm<
    VoucherSettingsFormValues,
    VoucherSettingsRecord,
    Omit<ReservationVoucherSettingsInput, "operation_id">
  >({
    defaultValues: voucherSettingsToFormValues(record),
    allowedFields: VOUCHER_SETTINGS_PATHS,
    expectedRevision: record.revision,
    prepareCommandPayload: (values) => {
      const { body, fieldErrors } = prepareVoucherSettings(values, record.logo);
      const [first] = Object.keys(fieldErrors) as VoucherSettingsPath[];
      if (first) {
        queueMicrotask(() => controller.form.setFocus(first));
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: fieldErrors as Record<string, string>,
          uncertain: false,
        });
      }
      return { expected_revision: record.revision, ...body };
    },
    onSubmitCommand: async (body, operationId) => {
      try {
        return await save.mutateAsync({ operation_id: operationId, ...body });
      } catch (error) {
        // The server names the field; only here is it known what its logo rules mean.
        if (error instanceof ApiRequestError && error.fieldErrors?.logo)
          error.fieldErrors.logo = copy.errors.logo;
        throw error;
      }
    },
    onSuccess: onSaved,
  });
  const {
    register,
    watch,
    formState: { errors, isDirty },
  } = controller.form;
  const draft = watch();
  useUnsavedChangesRegistry("voucher-settings", isDirty);

  return (
    <div className="voucher-settings">
      <CatalogEditorSection
        heading={copy.formHeading}
        mode="edit"
        editingRecord={record}
        controller={controller}
        errorFallback={copy.loadFailed}
        fetchLatest={async (_id, signal) =>
          toRecord(await reservationsApi.getVoucherSettings(membership, signal))
        }
        buildConflictComparison={(server) => buildVoucherSettingsComparison(server, draft)}
        onReloadRecord={onReloaded}
        focusHeadingOnMount={focusHeading}
      >
        {({ disabling }) => (
          <fieldset disabled={disabling} className="story-stack">
            <legend className="sr-only">{copy.formHeading}</legend>
            <p className="help">
              {record.saved_at
                ? copy.current(record.revision, formatSantoDomingoDateTime(record.saved_at))
                : copy.neverSaved}
            </p>
            <div className="catalog-form-grid">
              {COMPANY_FIELDS.map(({ name, maxLength, required, type }) => (
                <div key={name}>
                  <FormField
                    label={required ? `${copy.fields[name]} *` : copy.fields[name]}
                    type={type}
                    maxLength={maxLength}
                    required={required}
                    error={errors.company?.[name]?.message}
                    {...register(`company.${name}`)}
                  />
                </div>
              ))}
            </div>
            <LogoField
              logo={draft.logo}
              error={errors.logo?.message}
              onChange={(logo) => {
                controller.form.clearErrors("logo");
                controller.form.setValue("logo", logo, { shouldDirty: true });
              }}
              onInvalid={() => controller.form.setError("logo", { message: copy.errors.logo })}
            />
            {VOUCHER_TYPES.map((type) => (
              <InstructionsField
                key={type}
                label={`${copy.instructions[type]} *`}
                error={errors.instructions?.[type]?.message}
                registration={register(`instructions.${type}`)}
              />
            ))}
            <div className="actions catalog-form-actions">
              <Button
                type="submit"
                variant="primary"
                pending={controller.pending}
                pendingLabel={es.patterns.form.submitting}
              >
                {copy.save}
              </Button>
              {isDirty && <Button onClick={onDiscard}>{copy.discard}</Button>}
            </div>
          </fieldset>
        )}
      </CatalogEditorSection>
      <VoucherSettingsPreview draft={draft} />
    </div>
  );
}

function InstructionsField({
  label,
  error,
  registration,
}: {
  label: string;
  error?: string;
  registration: object;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="input"
        rows={6}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        {...registration}
      />
      <p id={`${id}-hint`} className="help">
        {copy.instructions.hint}
      </p>
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

function LogoField({
  logo,
  error,
  onChange,
  onInvalid,
}: {
  logo: string | null;
  error?: string;
  onChange: (logo: string | null) => void;
  onInvalid: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    const file = field.files?.[0];
    if (!file) return;
    const content = await readLogoFile(file).catch(() => null);
    // Otherwise choosing the same file again would not count as a change.
    field.value = "";
    if (content) onChange(content);
    else onInvalid();
  }

  return (
    <fieldset className="rate-options-box">
      <legend>{copy.logo.legend}</legend>
      {logo ? (
        <div className="voucher-settings-logo">
          <img src={logoSource(logo)} alt={copy.logo.alt} />
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={copy.logo.confirmTitle}
            description={copy.logo.confirmDescription}
            confirmLabel={copy.logo.remove}
            tone="danger"
            trigger={
              <Button>
                <Trash2 aria-hidden="true" />
                {copy.logo.remove}
              </Button>
            }
            onConfirm={() => {
              setConfirming(false);
              onChange(null);
              // The dialog and the button that opened it are gone.
              window.setTimeout(() => input.current?.focus());
            }}
          />
        </div>
      ) : (
        <p className="help">{copy.logo.none}</p>
      )}
      <div>
        <FormField
          ref={input}
          type="file"
          accept="image/png,image/jpeg"
          label={logo ? copy.logo.replace : copy.logo.choose}
          hint={copy.logo.hint}
          error={error}
          onChange={(event) => void choose(event)}
        />
      </div>
    </fieldset>
  );
}

function VoucherSettingsPreview({ draft }: { draft: VoucherSettingsFormValues }) {
  const [type, setType] = useState<VoucherType>("transfer");
  const headingId = useId();
  const name = useId();
  return (
    <section className="voucher-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{copy.preview.heading}</h2>
      <p className="help">{copy.preview.description}</p>
      <fieldset className="voucher-settings-types">
        <legend className="sr-only">{es.reservations.typeLabel}</legend>
        {VOUCHER_TYPES.map((option) => (
          <label key={option} className="catalog-checkbox">
            <input
              type="radio"
              name={name}
              checked={type === option}
              onChange={() => setType(option)}
            />
            <span>{es.reservations.typeNames[option]}</span>
          </label>
        ))}
      </fieldset>
      <ReservationVoucherPreview
        voucher={sampleVoucher(type, draft)}
        logo={draft.logo ? logoSource(draft.logo) : undefined}
      />
    </section>
  );
}
