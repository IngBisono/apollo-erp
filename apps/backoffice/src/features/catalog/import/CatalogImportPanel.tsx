import { Copy, FileSpreadsheet, Play, RotateCw, Square, X } from "lucide-react";
import { type ChangeEvent, useEffect, useId, useState } from "react";
import type { CatalogZone } from "../../../api/catalog-api";
import { Button } from "../../../components/Button";
import { es } from "../../../i18n/es";
import {
  type CatalogImportKind,
  getCanonicalHeadersText,
  type PreparedImportSheet,
  prepareCatalogImportRows,
} from "./import-schemas";
import { decodeTabularBytes, MAX_IMPORT_BYTES, parseTabularText } from "./tabular-parser";
import { type ExecuteImportCreate, useCatalogImportRunner } from "./use-catalog-import";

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

export function CatalogImportPanel<K extends CatalogImportKind>({
  kind,
  activeZones,
  executeCreate,
  onAnyCreated,
  onDirtyChange,
  onRequestClose,
}: {
  kind: K;
  activeZones?: readonly CatalogZone[];
  executeCreate: ExecuteImportCreate<K>;
  onAnyCreated: () => void;
  onDirtyChange: (busyOrUnconfirmed: boolean) => void;
  onRequestClose: () => void;
}) {
  const headingId = useId();
  const pasteId = useId();
  const pasteHelpId = useId();
  const fileId = useId();

  const [rawText, setRawText] = useState("");
  const [parseError, setParseError] = useState("");
  const [clipboardFeedback, setClipboardFeedback] = useState("");
  const [sheet, setSheet] = useState<PreparedImportSheet<K> | null>(null);

  const runner = useCatalogImportRunner<K>({
    sheet,
    executeCreate,
    onAnyCreated,
  });

  const needsLeaveGuard = runner.running || runner.summary.unconfirmed > 0;
  useEffect(() => {
    onDirtyChange(needsLeaveGuard);
    return () => onDirtyChange(false);
  }, [needsLeaveGuard, onDirtyChange]);

  function applyRawInputText(nextText: string) {
    setRawText(nextText);
    setClipboardFeedback("");

    if (!nextText.trim()) {
      setParseError("");
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }

    const parsed = parseTabularText(nextText);
    if (!parsed.ok) {
      setParseError(es.catalog.import.parseErrors[parsed.errorCode]);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }

    const prepared = prepareCatalogImportRows({
      kind,
      headers: parsed.headers,
      rows: parsed.rows,
      activeZones,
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
    if (file.size > MAX_IMPORT_BYTES) {
      setParseError(es.catalog.import.parseErrors.too_large);
      setSheet(null);
      runner.resetWithSheet(null);
      return;
    }
    const buffer = await file.arrayBuffer();
    const { text } = decodeTabularBytes(new Uint8Array(buffer));
    applyRawInputText(text);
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

      <p className="help">{es.catalog.import.headersHint(expectedHeaders)}</p>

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
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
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
                  disabled={runner.summary.ready + runner.summary.stopped === 0}
                  onClick={() => void runner.startImport()}
                >
                  <Play aria-hidden="true" />
                  {es.catalog.import.runImport(runner.summary.ready + runner.summary.stopped)}
                </Button>
              )}
              {runner.summary.hasCompletedRun && hasPendingToCopy && (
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
                  <tr key={row.id}>
                    <th scope="row" data-label={es.catalog.import.columns.row}>
                      {row.lineNumber}
                    </th>
                    <td data-label={es.catalog.import.columns.summary}>{row.summaryText}</td>
                    <td data-label={es.catalog.import.columns.status}>
                      <div className="place-zone-cell">
                        <span className={rowBadgeClass(row.status)}>
                          {es.catalog.import.rowStatuses[row.status]}
                        </span>
                        {row.reason && row.status !== "existing" && (
                          <span className="help">{row.reason}</span>
                        )}
                      </div>
                    </td>
                    <td className="align-right data-cell-actions">
                      {row.status === "unconfirmed" && !runner.running && (
                        <Button onClick={() => void runner.retryUnconfirmedRow(row.id)}>
                          <RotateCw aria-hidden="true" />
                          {es.catalog.import.retryRow}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </section>
  );
}
