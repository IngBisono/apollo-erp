import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { es } from "../i18n/es";
import { Button } from "./Button";

type Props = {
  title?: string;
  description?: string;
  expectedRevision?: number;
  currentRevision?: number;
  onReloadLatest?: () => void;
  onDismiss?: () => void;
  reloadDisabled?: boolean;
  focusOnMount?: boolean;
};

export function RevisionConflictBanner({
  title = es.patterns.conflict.title,
  description = es.patterns.conflict.description,
  expectedRevision,
  currentRevision,
  onReloadLatest,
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
        </div>
      </div>
      {(onReloadLatest || onDismiss) && (
        <div className="actions">
          {onReloadLatest && (
            <Button variant="primary" disabled={reloadDisabled} onClick={onReloadLatest}>
              <RefreshCw aria-hidden="true" />
              {es.patterns.conflict.reloadAction}
            </Button>
          )}
          {onDismiss && <Button onClick={onDismiss}>{es.patterns.conflict.dismissAction}</Button>}
        </div>
      )}
    </div>
  );
}
