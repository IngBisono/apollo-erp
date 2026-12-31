import { Copy, FileSpreadsheet, Play, RotateCw, Square, X } from "lucide-react";
import { type ChangeEvent, memo, useCallback, useEffect, useId, useRef, useState } from "react";
import type { CatalogZone } from "../../../api/catalog-api";
import type { PartyAgencyRead } from "../../../api/parties-api";
import { useUnsavedChangesRegistry } from "../../../app/unsaved-changes";
import { Button } from "../../../components/Button";
import { es } from "../../../i18n/es";
import {
  type CatalogImportKind,
  getCanonicalHeadersText,
  type ImportDirectoryStatus,
  type PreparedImportSheet,
  prepareCatalogImportRows,
} from "./import-schemas";
import {
  decodeTabularBytes,
  MAX_IMPORT_BYTES,
  type ParsedTabularSheet,
  parseTabularText,
} from "./tabular-parser";
import {
  type ExecuteImportCreate,
  type ImportRowState,
  useCatalogImportRunner,
  type VerifyImportDuplicate,
} from "./use-catalog-import";

export type ImportZoneDirectoryState = {
  zones: readonly CatalogZone[];
  status: ImportDirectoryStatus;
  truncated: boolean;
  onRetry?: () => void;
};

export type ImportAgencyDirectoryState = {
  agencies: readonly PartyAgencyRead[];
  status: ImportDirectoryStatus;
  truncated: boolean;
  onRetry?: () => void;
};

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function rowBadgeClass(status: string): string {
  if (status === "created" || status === "ready") return "badge badge-active";
  return "badge badge-inactive";
}

const ImportPreviewRow = memo(function ImportPreviewRow({
  row,
  canRetry,
  onRetry,
}: {
  row: ImportRowState;
  canRetry: boolean;
  onRetry: (rowId: string) => void;
}) {
  return (
    <tr>
      <th scope="row" data-label={es.catalog.import.columns.row}>
        {row.lineNumber}
      </th>
      <td data-label={es.catalog.import.columns.summary}>{row.summaryText}</td>
      <td data-label={es.catalog.import.columns.status}>
        <div className="place-zone-cell">
          <span className={rowBadgeClass(row.status)}>
            {es.catalog.import.rowStatuses[row.status]}
          </span>
          {row.reason && row.status !== "existing" && <span className="help">{row.reason}</span>}
        </div>
      </td>
      <td className="align-right data-cell-actions">
        {row.status === "unconfirmed" && canRetry && (
          <Button onClick={() => onRetry(row.id)}>
            <RotateCw aria-hidden="true" />
            {es.catalog.import.retryRow}
          </Button>
        )}
      </td>
    </tr>
  );
});

export function CatalogImportPanel<K extends CatalogImportKind>({
  kind,
  activeZones,
  zoneDirectoryState,
  agencyDirectoryState,
  executeCreate,
  verifyDuplicate,
  onAnyCreated,
  onRequestClose,
}: {
  kind: K;
  activeZones?: readonly CatalogZone[];
  zoneDirectoryState?: ImportZoneDirectoryState;
  agencyDirectoryState?: ImportAgencyDirectoryState;
  executeCreate: ExecuteImportCreate<K>;
  verifyDuplicate?: VerifyImportDuplicate<K>;
  onAnyCreated: () => void;
  onRequestClose: () => void;
}) {
  const headingId = useId();
  const pasteId = useId();
  const pasteHelpId = useId();
  const fileId = useId();

  const zoneZones = zoneDirectoryState?.zones ?? activeZones ?? [];
  const zoneStatus = zoneDirectoryState?.status ?? "ready";
  const zoneTruncated = zoneDirectoryState?.truncated ?? false;
  const onRetryZones = zoneDirectoryState?.onRetry;

  const agencyList = agencyDirectoryState?.agencies ?? [];
  const agencyStatus = agencyDirectoryState?.status ?? "ready";
  const agencyTruncated = agencyDirectoryState?.truncated ?? false;
  const onRetryAgencies = agencyDirectoryState?.onRetry;

  const [rawText, setRawText] = useState("");
  const [parseError, setParseError] = useState("");
  const [clipboardFeedback, setClipboardFeedback] = useState("");
  const [parsedSheet, setParsedSheet] = useState<Extract<ParsedTabularSheet, { ok: true }> | null>(
    null,
  );
  const [sheet, setSheet] = useState<PreparedImportSheet<K> | null>(null);

  const runner = useCatalogImportRunner<K>({
    sheet,
    executeCreate,
    verifyDuplicate,
    onAnyCreated,
  });

  const retryRowRef = useRef(runner.retryUnconfirmedRow);
  retryRowRef.current = runner.retryUnconfirmedRow;
  const handleRetryRow = useCallback((rowId: string) => {
    void retryRowRef.current(rowId);
  }, []);

  const lastAppliedDirectoryRef = useRef<{
    zones: readonly CatalogZone[];
    zoneStatus: ImportDirectoryStatus;
    zoneTruncated: boolean;
    agencies: readonly PartyAgencyRead[];
    agencyStatus: ImportDirectoryStatus;
    agencyTruncated: boolean;
  }>({
    zones: zoneZones,
    zoneStatus,
    zoneTruncated,
    agencies: agencyList,
    agencyStatus,
    agencyTruncated,
  });

  const needsLeaveGuard = runner.running || runner.summary.unconfirmed > 0;
  useUnsavedChangesRegistry(`catalog-import-${kind}`, needsLeaveGuard);

  // Recalculate Places/Contacts preview automatically when the backing directory completes or reloads.
  useEffect(() => {
    if ((kind !== "places" && kind !== "contacts") || !parsedSheet) return;
    if (runner.running || runner.summary.hasCompletedRun || runner.summary.processed > 0) return;

    const prev = lastAppliedDirectoryRef.current;
    const directoryChanged =
      kind === "places"
        ? prev.zones !== zoneZones ||
          prev.zoneStatus !== zoneStatus ||
          prev.zoneTruncated !== zoneTruncated
        : prev.agencies !== agencyList ||
          prev.agencyStatus !== agencyStatus ||
          prev.agencyTruncated !== agencyTruncated;
    if (!directoryChanged) {
      return;
    }

    lastAppliedDirectoryRef.current = {
      zones: zoneZones,
      zoneStatus,
      zoneTruncated,
      agencies: agencyList,
      agencyStatus,
      agencyTruncated,
    };

    const nextPrepared = prepareCatalogImportRows({
      kind,
      headers: parsedSheet.headers,
      rows: parsedSheet.rows,
      activeZones: zoneZones,
      zoneDirectoryStatus: zoneStatus,
      zoneDirectoryTruncated: zoneTruncated,
      agencies: agencyList,
      agencyDirectoryStatus: agencyStatus,
      agencyDirectoryTruncated: agencyTruncated,
    });
    if (nextPrepared.missingColumnsError) {
      setParseError(nextPrepared.missingColumnsError);
      setSheet(nextPrepared);
      runner.resetWithSheet(null);
      return;
    }
    setParseError("");
    setSheet(nextPrepared);
    runner.resetWithSheet(nextPrepared);
  }, [
    agencyList,
    agencyStatus,
    agencyTruncated,
    kind,
    parsedSheet,
    runner,
    runner.running,
    runner.summary.hasCompletedRun,
    runner.summary.processed,
    zoneStatus,
    zoneTruncated,
    zoneZones,
  ]);

  function applyRawInputText(nextText: string) {
    setRawText(nextText);
    setClipboardFeedback("");

    if (!nextText.trim()) {
      setParseError("");
      setParsedSheet(null);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }

    const parsed = parseTabularText(nextText);
    if (!parsed.ok) {
      setParseError(es.catalog.import.parseErrors[parsed.errorCode]);
      setParsedSheet(null);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }

    lastAppliedDirectoryRef.current = {
      zones: zoneZones,
      zoneStatus,
      zoneTruncated,
      agencies: agencyList,
      agencyStatus,
      agencyTruncated,
    };
    setParsedSheet(parsed);

    const prepared = prepareCatalogImportRows({
      kind,
      headers: parsed.headers,
      rows: parsed.rows,
      activeZones: zoneZones,
      zoneDirectoryStatus: zoneStatus,
      zoneDirectoryTruncated: zoneTruncated,
      agencies: agencyList,
      agencyDirectoryStatus: agencyStatus,
      agencyDirectoryTruncated: agencyTruncated,
    });
    if (prepared.missingColumnsError) {
      setParseError(prepared.missingColumnsError);
      setSheet(prepared);
      runner.resetWithSheet(null);
      return;
    }

    setParseError("");
    setSheet(prepared);
    runner.resetWithSheet(prepared);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.name && !/\.csv$/i.test(file.name)) {
      setParseError(es.catalog.import.parseErrors.invalid_file_type);
      setParsedSheet(null);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setParseError(es.catalog.import.parseErrors.too_large);
      setParsedSheet(null);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }
    const buffer = await file.arrayBuffer();
    const decoded = decodeTabularBytes(new Uint8Array(buffer));
    if (decoded.utf16Unsupported) {
      setParseError(es.catalog.import.parseErrors.utf16_unsupported);
      setParsedSheet(null);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }
    applyRawInputText(decoded.text);
  }

  async function handleCopyHeaders() {
    const ok = await copyText(getCanonicalHeadersText(kind));
    setClipboardFeedback(ok ? es.catalog.import.headersCopied : es.catalog.import.copyUnavailable);
  }

  async function handleCopyPending() {
    const tsv = runner.buildPendingTsv();
    if (!tsv) return;
    const ok = await copyText(tsv);
    setClipboardFeedback(ok ? es.catalog.import.pendingCopied : es.catalog.import.copyUnavailable);
  }

  const kindLabel = es.catalog.import.kinds[kind];
  const expectedHeaders = getCanonicalHeadersText(kind).split("\t").join(" · ");
  const hasPendingToCopy = runner.rows.some(
    (row) => row.status !== "created" && row.status !== "existing",
  );
  const canCopyPending =
    !runner.running &&
    hasPendingToCopy &&
    (runner.summary.hasCompletedRun ||
      (runner.summary.ready === 0 && runner.summary.stopped === 0));
  const waitingForZoneDirectory =
    kind === "places" && Boolean(sheet?.usesZones) && zoneStatus === "loading";
  const showZoneErrorNotice =
    kind === "places" && Boolean(sheet?.usesZones) && zoneStatus === "error";
  const showZoneTruncatedNotice =
    kind === "places" && Boolean(sheet?.usesZones) && zoneStatus === "ready" && zoneTruncated;

  const waitingForAgencyDirectory =
    kind === "contacts" && Boolean(sheet?.usesAgencies) && agencyStatus === "loading";
  const showAgencyErrorNotice =
    kind === "contacts" && Boolean(sheet?.usesAgencies) && agencyStatus === "error";
  const showAgencyTruncatedNotice =
    kind === "contacts" &&
    Boolean(sheet?.usesAgencies) &&
    agencyStatus === "ready" &&
    agencyTruncated;

  const waitingForDirectory = waitingForZoneDirectory || waitingForAgencyDirectory;

  return (
    <section className="editor catalog-editor" aria-labelledby={headingId}>
      <div className="catalog-editor-header">
        <div>
          <h2 id={headingId}>{es.catalog.import.heading(kindLabel)}</h2>
          <p className="muted">{es.catalog.import.subtitle}</p>
        </div>
        <div className="actions">
          <Button disabled={runner.running} onClick={() => void handleCopyHeaders()}>
            <Copy aria-hidden="true" />
            {es.catalog.import.copyHeaders}
          </Button>
          <Button onClick={onRequestClose}>
            <X aria-hidden="true" />
            {es.catalog.import.closePanel}
          </Button>
        </div>
      </div>

      <p className="help">
        {es.catalog.import.headersHint(expectedHeaders)}
        {kind === "places" ? ` ${es.catalog.import.placesZoneTodayHint}` : ""}
        {kind === "contacts" ? ` ${es.catalog.import.contactsAgencyHint}` : ""}
      </p>

      {clipboardFeedback && (
        <p className="status lab-notice" role="status">
          {clipboardFeedback}
        </p>
      )}

      <div className="catalog-form-grid">
        <div className="field">
          <label htmlFor={pasteId}>{es.catalog.import.pasteLabel}</label>
          <p id={pasteHelpId} className="help">
            {es.catalog.import.pasteHint}
          </p>
          <textarea
            id={pasteId}
            className="input"
            rows={5}
            aria-describedby={pasteHelpId}
            value={rawText}
            disabled={runner.running}
            onChange={(event) => applyRawInputText(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={fileId}>{es.catalog.import.fileLabel}</label>
          <input
            id={fileId}
            className="input"
            type="file"
            accept=".csv,text/csv"
            disabled={runner.running}
            onChange={(event) => void handleFileChange(event)}
          />
        </div>
      </div>

      {parseError && (
        <p className="error" role="alert">
          {parseError}
        </p>
      )}

      {sheet && sheet.ignoredColumns.length > 0 && (
        <p className="status lab-notice" role="status">
          {es.catalog.import.ignoredColumns(sheet.ignoredColumns.join(", "))}
        </p>
      )}

      {waitingForZoneDirectory && (
        <p className="status lab-notice" role="status">
          {es.catalog.import.zonesWaitingNotice}
        </p>
      )}

      {showZoneErrorNotice && (
        <div className="lab-notice" role="alert">
          <p className="error">{es.catalog.import.zonesErrorNotice}</p>
          {onRetryZones && (
            <Button onClick={onRetryZones}>{es.catalog.import.retryZonesDirectory}</Button>
          )}
        </div>
      )}

      {showZoneTruncatedNotice && (
        <p className="error" role="alert">
          {es.catalog.import.zonesTruncatedNotice}
        </p>
      )}

      {waitingForAgencyDirectory && (
        <p className="status lab-notice" role="status">
          {es.catalog.import.agenciesWaitingNotice}
        </p>
      )}

      {showAgencyErrorNotice && (
        <div className="lab-notice" role="alert">
          <p className="error">{es.catalog.import.agenciesErrorNotice}</p>
          {onRetryAgencies && (
            <Button onClick={onRetryAgencies}>{es.catalog.import.retryAgenciesDirectory}</Button>
          )}
        </div>
      )}

      {showAgencyTruncatedNotice && (
        <p className="error" role="alert">
          {es.catalog.import.agenciesTruncatedNotice}
        </p>
      )}

      {runner.haltError && (
        <p className="error" role="alert">
          {runner.haltError}
        </p>
      )}

      {runner.phaseNotice && (
        <p className="status lab-notice" role="status">
          {runner.phaseNotice}
        </p>
      )}

      {runner.rows.length > 0 && (
        <div className="catalog-section">
          <div className="catalog-editor-header">
            <h3>
              <FileSpreadsheet aria-hidden="true" /> {es.catalog.import.previewHeading}
            </h3>
            <div className="actions">
              {runner.running ? (
                <Button variant="primary" onClick={runner.stopImport}>
                  <Square aria-hidden="true" />
                  {es.catalog.import.stopImport}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={
                    waitingForDirectory || runner.summary.ready + runner.summary.stopped === 0
                  }
                  onClick={() => void runner.startImport()}
                >
                  <Play aria-hidden="true" />
                  {es.catalog.import.runImport(runner.summary.ready + runner.summary.stopped)}
                </Button>
              )}
              {canCopyPending && (
                <Button onClick={() => void handleCopyPending()}>
                  <Copy aria-hidden="true" />
                  {es.catalog.import.copyPending}
                </Button>
              )}
            </div>
          </div>

          <div className="import-summary-row" aria-live="polite">
            <span className="badge">{es.catalog.import.summary.total(runner.summary.total)}</span>
            <span className="badge badge-active">
              {es.catalog.import.summary.ready(runner.summary.ready)}
            </span>
            {runner.summary.duplicatesInFile > 0 && (
              <span className="badge badge-inactive">
                {es.catalog.import.summary.duplicatesInFile(runner.summary.duplicatesInFile)}
              </span>
            )}
            {runner.summary.errors > 0 && (
              <span className="badge badge-inactive">
                {es.catalog.import.summary.errors(runner.summary.errors)}
              </span>
            )}
            {(runner.running || runner.summary.hasCompletedRun) && (
              <>
                <span className="badge badge-active">
                  {es.catalog.import.summary.created(runner.summary.created)}
                </span>
                <span className="badge">
                  {es.catalog.import.summary.existing(runner.summary.existing)}
                </span>
                {runner.summary.needsReview > 0 && (
                  <span className="badge badge-inactive">
                    {es.catalog.import.summary.needsReview(runner.summary.needsReview)}
                  </span>
                )}
                {runner.summary.unconfirmed > 0 && (
                  <span className="badge badge-inactive">
                    {es.catalog.import.summary.unconfirmed(runner.summary.unconfirmed)}
                  </span>
                )}
                {runner.summary.stopped > 0 && (
                  <span className="badge badge-inactive">
                    {es.catalog.import.summary.stopped(runner.summary.stopped)}
                  </span>
                )}
              </>
            )}
            {runner.running && (
              <span className="help">
                {es.catalog.import.progressLabel(
                  runner.summary.processed,
                  runner.summary.validTotal,
                )}
              </span>
            )}
          </div>

          <section aria-label={es.catalog.import.previewHeading} className="table-scroll">
            <table className="dense-table data-table-responsive">
              <thead>
                <tr>
                  <th scope="col">{es.catalog.import.columns.row}</th>
                  <th scope="col">{es.catalog.import.columns.summary}</th>
                  <th scope="col">{es.catalog.import.columns.status}</th>
                  <th scope="col" className="align-right">
                    {es.catalog.import.columns.action}
                  </th>
                </tr>
              </thead>
              <tbody>
                {runner.rows.map((row) => (
                  <ImportPreviewRow
                    key={row.id}
                    row={row}
                    canRetry={!runner.running}
                    onRetry={handleRetryRow}
                  />
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </section>
  );
}
