import type { ReactNode } from "react";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";

const formCopy = es.reservations.form;

type RatePickerOption = { key: string; label: ReactNode; details?: ReactNode };

type Props = {
  id: string;
  name: string;
  existing: boolean;
  /** The saved price still belongs to this service, even while the current rates are open. */
  canKeep: boolean;
  keep: boolean;
  keepPending: boolean;
  reactivate: boolean;
  keepLabel: ReactNode;
  keepActions?: ReactNode;
  onConsult: () => void;
  onKeep: () => void;
  paramsChanged?: boolean;
  /** What is still missing before the rates can be consulted. */
  hint?: ReactNode;
  pendingNotice?: ReactNode;
  confirmation?: ReactNode;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  options: readonly RatePickerOption[];
  selectedKey?: string;
  onSelect: (key: string) => void;
  selectedSummary?: string;
  errorId?: string;
  error?: string;
};

/** Explicit rate choice of a reservation, shared by transfer routes and excursions. */
export function RatePicker({
  id,
  name,
  existing,
  canKeep,
  keep,
  keepPending,
  reactivate,
  keepLabel,
  keepActions,
  onConsult,
  onKeep,
  paramsChanged = existing && !canKeep,
  hint,
  pendingNotice,
  confirmation,
  loading,
  failed,
  onRetry,
  options,
  selectedKey,
  onSelect,
  selectedSummary,
  errorId,
  error,
}: Props) {
  const lifecycle = es.reservations.lifecycle;
  return (
    <div id={id} className="rate-options-list">
      {keep ? (
        <>
          <p className="status lab-notice" role="status">
            {keepPending
              ? reactivate
                ? lifecycle.reactivateKeepPending
                : formCopy.keepPendingNotice
              : reactivate
                ? lifecycle.reactivateKeepRate
                : formCopy.keepFrozenNotice}
          </p>
          <p>{keepLabel}</p>
          <div className="actions">
            <Button onClick={onConsult}>{es.reservations.actions.consultCurrentRates}</Button>
            {keepActions}
          </div>
        </>
      ) : (
        <>
          {canKeep && !reactivate && (
            <div className="actions">
              <Button onClick={onKeep}>
                {keepPending
                  ? es.reservations.actions.keepPendingRate
                  : es.reservations.actions.keepFrozenRate}
              </Button>
            </div>
          )}
          {paramsChanged && (
            <p className="help" role="status">
              {formCopy.rateChangedParamsNotice}
            </p>
          )}
          {hint && <p className="help">{hint}</p>}
          {pendingNotice && (
            <p className="status lab-notice" role="status">
              <strong>{es.reservations.pricing.ratePendingBadge}</strong>{" "}
              <span>{pendingNotice}</span>
            </p>
          )}
          {confirmation}
          {loading && (
            <p className="help" role="status">
              {formCopy.optionsLoading}
            </p>
          )}
          {failed && (
            <div role="alert">
              <p>{formCopy.optionsError}</p>
              <Button onClick={onRetry}>{es.catalog.actions.retry}</Button>
            </div>
          )}
          {options.length > 0 && (
            <div className="rate-options-list">
              <p>{formCopy.optionsPromptNotice}</p>
              <p className="help">{formCopy.noPreselectedHint}</p>
              {options.map((option) => (
                <div key={option.key} className="rate-option">
                  <label className="rate-option-card">
                    <input
                      type="radio"
                      name={name}
                      value={option.key}
                      checked={selectedKey === option.key}
                      onChange={() => onSelect(option.key)}
                    />
                    <span>{option.label}</span>
                  </label>
                  {option.details}
                </div>
              ))}
              {selectedSummary && (
                <p className="status lab-notice" role="status">
                  {formCopy.preSaveRateDisplay(selectedSummary)}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {error && (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
