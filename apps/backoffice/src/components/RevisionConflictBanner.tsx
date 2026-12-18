import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { es } from "../i18n/es";
import { Button } from "./Button";

export type ConflictFieldComparison = {
  label: string;
  serverValue: string;
  draftValue: string;
};

type Props = {
  title?: string;
  description?: string;
  expectedRevision?: number;
  currentRevision?: number;
  comparison?: readonly ConflictFieldComparison[];
  comparisonLoading?: boolean;
  comparisonError?: string;
  draftColumnLabel?: string;
  onReloadLatest?: () => void;
  reloadActionLabel?: string;
  onDismiss?: () => void;
  reloadDisabled?: boolean;
  focusOnMount?: boolean;
};

export function RevisionConflictBanner({
  title = es.patterns.conflict.title,
  description = es.patterns.conflict.description,
  expectedRevision,
  currentRevision,
  comparison,
  comparisonLoading = false,
  comparisonError,
  draftColumnLabel = es.patterns.conflict.draftColumn,
  onReloadLatest,
  reloadActionLabel = es.patterns.conflict.reloadAction,
  onDismiss,
  reloadDisabled = false,
  focusOnMount = true,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (focusOnMount) {
      containerRef.current?.focus();
    }
  }, [focusOnMount]);

  return (
    <div ref={containerRef} className="conflict-banner" role="alert" tabIndex={-1}>
      <div className="conflict-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <p className="state-title">{title}</p>
          <p>{description}</p>
          {expectedRevision !== undefined && (
            <p className="help">
              {es.patterns.conflict.revisionDetail(expectedRevision, currentRevision)}
            </p>
          )}
          {comparisonLoading && <p className="help">{es.patterns.conflict.comparisonLoading}</p>}
          {comparisonError && <p className="help">{comparisonError}</p>}
        </div>
      </div>
      {comparison && comparison.length > 0 && (
        <section
          className="table-scroll conflict-comparison"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable comparison tables require a keyboard stop when overflowing horizontally.
          tabIndex={0}
          aria-label={es.patterns.conflict.serverColumn}
        >
          <table className="dense-table data-table-responsive">
            <thead>
              <tr>
                <th scope="col">{es.patterns.conflict.fieldColumn}</th>
                <th scope="col">{es.patterns.conflict.serverColumn}</th>
                <th scope="col">{draftColumnLabel}</th>
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr key={row.label}>
                  <th scope="row" data-label={es.patterns.conflict.fieldColumn}>
                    {row.label}
                  </th>
                  <td data-label={es.patterns.conflict.serverColumn}>{row.serverValue}</td>
                  <td data-label={draftColumnLabel}>{row.draftValue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {(onReloadLatest || onDismiss) && (
        <div className="actions">
          {onReloadLatest && (
            <Button variant="primary" disabled={reloadDisabled} onClick={onReloadLatest}>
              <RefreshCw aria-hidden="true" />
              {reloadActionLabel}
            </Button>
          )}
          {onDismiss && <Button onClick={onDismiss}>{es.patterns.conflict.dismissAction}</Button>}
        </div>
      )}
    </div>
  );
}
