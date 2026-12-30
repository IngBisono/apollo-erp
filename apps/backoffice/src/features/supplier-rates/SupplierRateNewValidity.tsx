import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { SupplierRate, SupplierRatesApi } from "../../api/supplier-rates-api";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { canonicalSerialize, isUncertainWriteOutcome } from "../../lib/idempotency";
import { isRateOverlapError, isRevisionConflictError } from "../../lib/server-errors";
import {
  addCalendarDays,
  exclusiveEndToInclusiveLastDay,
  formatCalendarDate,
  isValidCalendarDate,
  previousCalendarDay,
  todayInSantoDomingo,
} from "../catalog/catalog-format";
import { RateOverlapBanner } from "../catalog/rate-shared";
import { normalizeDecimalAmountInput } from "../catalog/rates-helpers";
import { AgreedAgeFields } from "./SupplierRateFields";
import {
  describeSupplierRate,
  formatSupplierAmount,
  readAgeDraft,
  type SupplierRateNames,
  supplierRateDifferences,
  supplierRateDraft,
  supplierRateLabel,
} from "./supplier-rate-model";

const copy = es.catalog.supplierRates;
const saleCopy = es.catalog.rates;

/**
 * `closing` waits for the answer about the previous rate; `creating` means it is already closed
 * and only the new one is missing. Each step keeps its operation until the server answers.
 */
type Phase = "draft" | "closing" | "creating";

export function SupplierRateNewValidity({
  ratesApi,
  membership,
  csrfToken,
  rate,
  blockedReasons,
  names,
  onChanged,
  onCompleted,
  onCancel,
  onOpenExisting,
}: {
  ratesApi: SupplierRatesApi;
  membership: Membership;
  csrfToken: string;
  rate: SupplierRate;
  blockedReasons: readonly string[];
  names: SupplierRateNames;
  onChanged: (updated: SupplierRate) => void;
  onCompleted: (message: string) => void;
  onCancel: () => void;
  onOpenExisting: (id: string) => void;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const today = todayInSantoDomingo();
  const saved = supplierRateDraft(rate.kind, rate);

  const [source, setSource] = useState(rate);
  const [initialStart] = useState(
    today > rate.starts_on ? today : addCalendarDays(rate.starts_on, 1),
  );
  const [startsOn, setStartsOn] = useState(initialStart);
  const [amount, setAmount] = useState("");
  const [age, setAge] = useState({
    child_amount: saved.child_amount,
    infant_amount: saved.infant_amount,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>("draft");
  const [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [differences, setDifferences] = useState<readonly string[] | null>(null);
  const [overlapId, setOverlapId] = useState<string | null>(null);
  const operations = useRef({ close: crypto.randomUUID(), create: crypto.randomUUID() });

  const dirty =
    startsOn !== initialStart ||
    amount.trim() !== "" ||
    age.child_amount !== saved.child_amount ||
    age.infant_amount !== saved.infant_amount ||
    phase !== "draft";
  const unsaved = useUnsavedChangesRegistry(
    "supplier-rate-new-validity",
    dirty,
    phase === "creating"
      ? {
          title: saleCopy.newValidityLeaveTitle,
          description: saleCopy.newValidityLeaveDescription,
          confirmLabel: saleCopy.newValidityLeaveConfirm,
        }
      : undefined,
  );

  useEffect(() => headingRef.current?.focus(), []);

  const perPerson = source.charge_unit === "person";
  const datesReady = isValidCalendarDate(startsOn);
  const closedLastDay = datesReady ? formatCalendarDate(previousCalendarDay(startsOn)) : "—";
  const newStart = datesReady ? formatCalendarDate(startsOn) : "—";
  const lastDay = exclusiveEndToInclusiveLastDay(source.ends_on);
  const locked = pending || uncertain;

  function validate(): { amount: string; age: ReturnType<typeof readAgeDraft>["amounts"] } | null {
    const found: Record<string, string> = {};
    const parsed = normalizeDecimalAmountInput(amount);
    if (!parsed.ok) found.amount = parsed.error;
    const ages = readAgeDraft(perPerson ? age : { child_amount: "", infant_amount: "" });
    Object.assign(found, ages.errors);
    if (phase === "draft") {
      if (!datesReady) found.starts_on = saleCopy.startsOnRequired;
      else if (startsOn <= source.starts_on) {
        found.starts_on = saleCopy.newValidityStartsMustFollow(
          formatCalendarDate(source.starts_on),
        );
      } else if (source.ends_on !== null && startsOn >= source.ends_on) {
        found.starts_on = saleCopy.newValidityExceedsCurrentEnd(
          formatCalendarDate(lastDay ?? source.ends_on),
        );
      }
    }
    setErrors(found);
    return parsed.ok && Object.keys(found).length === 0
      ? { amount: parsed.value, age: ages.amounts }
      : null;
  }

  /** Loads what another person saved; what was typed stays in the form. */
  async function reloadSource() {
    const fresh = await ratesApi.get(membership, rate.kind, rate.id);
    setSource(fresh);
    onChanged(fresh);
    return fresh;
  }

  async function closePrevious(): Promise<boolean> {
    try {
      const closed = await ratesApi.revise(
        membership,
        csrfToken,
        source,
        { ...source, ends_on: startsOn },
        operations.current.close,
      );
      setPhase("creating");
      setUncertain(false);
      onChanged(closed);
      // The terms of the new rate come from the source, so only its revision matters here.
      setSource({ ...source, revision: closed.revision });
      return true;
    } catch (error) {
      if (isUncertainWriteOutcome(error)) {
        setPhase("closing");
        setUncertain(true);
        return false;
      }
      setPhase("draft");
      setUncertain(false);
      operations.current.close = crypto.randomUUID();
      if (isRevisionConflictError(error)) {
        try {
          setDifferences(supplierRateDifferences(source, await reloadSource(), names));
          return false;
        } catch {
          // Without the latest version, the original error is what the user can act on.
        }
      }
      setMessage(error instanceof Error ? error.message : copy.errorTitle);
      return false;
    }
  }

  async function createNext(next: NonNullable<ReturnType<typeof validate>>) {
    try {
      await ratesApi.create(
        membership,
        csrfToken,
        { ...source, amount: next.amount, ...next.age, starts_on: startsOn, active: true },
        operations.current.create,
      );
      unsaved.setDirty("supplier-rate-new-validity", false);
      onCompleted(copy.newValidity.success(closedLastDay, newStart));
    } catch (error) {
      if (isUncertainWriteOutcome(error)) {
        setUncertain(true);
        return;
      }
      setUncertain(false);
      operations.current.create = crypto.randomUUID();
      if (isRateOverlapError(error)) setOverlapId(error.existingId);
      setMessage(error instanceof Error ? error.message : copy.errorTitle);
    }
  }

  async function run() {
    if (pending) return;
    if (phase === "draft" && !source.active) {
      setMessage(copy.newValidity.inactive);
      return;
    }
    const next = validate();
    if (!next) return;
    setMessage("");
    setDifferences(null);
    setOverlapId(null);
    if (phase === "draft" && blockedReasons.length > 0) {
      setMessage(copy.newValidity.blocked(blockedReasons.join(", ")));
      return;
    }
    setPending(true);
    if (phase === "creating" || (await closePrevious())) await createNext(next);
    setPending(false);
  }

  async function discardClosing() {
    setPending(true);
    try {
      const fresh = await reloadSource();
      operations.current.close = crypto.randomUUID();
      setUncertain(false);
      // Another edit can have the same end date. Only resume the exact closing we sent.
      const expected = { ...source, ends_on: startsOn, revision: source.revision + 1 };
      if (canonicalSerialize(fresh) === canonicalSerialize(expected)) {
        setSource({ ...source, revision: fresh.revision });
        setPhase("creating");
      } else {
        if (fresh.revision !== source.revision) {
          setDifferences(supplierRateDifferences(source, fresh, names));
        }
        setPhase("draft");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.errorTitle);
    }
    setPending(false);
  }

  return (
    <section className="editor catalog-editor" aria-labelledby={headingId}>
      <div className="catalog-editor-header">
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>
          {copy.newValidityHeading(supplierRateLabel(source, names))}
        </h2>
      </div>
      <p className="help">{copy.notice}</p>
      <p className="status lab-notice">
        {copy.newValidity.summary(
          formatSupplierAmount(source),
          closedLastDay,
          newStart,
          lastDay
            ? copy.newValidity.until(formatCalendarDate(lastDay))
            : saleCopy.noEndDate.toLowerCase(),
        )}
      </p>

      {uncertain && phase === "closing" && (
        <UncertainOperationBanner
          blockedByEdit={false}
          pending={pending}
          onRetryOriginal={() => void run()}
          onDiscard={() => void discardClosing()}
        />
      )}
      {differences && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <div>
              <p className="state-title">{copy.newValidity.conflictTitle}</p>
              <p>{copy.newValidity.conflictBody}</p>
              <ul className="catalog-change-list">
                {differences.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
      {phase === "creating" && !pending && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <div>
              <p className="state-title">{copy.newValidity.closedTitle}</p>
              <p>{copy.newValidity.closedBody(closedLastDay)}</p>
              <p className="error">{uncertain ? copy.newValidity.createUncertain : message}</p>
            </div>
          </div>
        </div>
      )}
      {overlapId && (
        <RateOverlapBanner
          resource="supplier-rates"
          membership={membership}
          existingId={overlapId}
          fetchExisting={(id, signal) => ratesApi.get(membership, rate.kind, id, signal)}
          describe={(existing) => describeSupplierRate(existing, names)}
          onOpenExisting={onOpenExisting}
        />
      )}
      {phase !== "creating" && message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}

      <form
        className="catalog-editor"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void run();
        }}
      >
        <fieldset className="catalog-editor" disabled={locked}>
          <legend className="sr-only">{copy.newValidity.apply}</legend>
          <div className="catalog-form-grid">
            <div className="field">
              <FormField
                label={`${copy.amountLabels[source.charge_unit]} (${source.currency})`}
                required
                inputMode="decimal"
                className="amount-input"
                hint={saleCopy.amountHint}
                value={amount}
                error={errors.amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.newValidity.startsOn}
                type="date"
                required
                disabled={phase !== "draft"}
                value={startsOn}
                error={errors.starts_on}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            </div>
          </div>
          {perPerson && (
            <AgreedAgeFields
              value={age}
              errors={errors}
              onChange={(patch) => setAge((current) => ({ ...current, ...patch }))}
            />
          )}
        </fieldset>
        <div className="actions catalog-form-actions">
          {phase !== "closing" && (
            <Button
              type="submit"
              variant="primary"
              pending={pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {phase === "creating" ? copy.newValidity.retryCreate : copy.newValidity.apply}
            </Button>
          )}
          <Button onClick={onCancel} disabled={pending}>
            {es.catalog.actions.cancelForm}
          </Button>
        </div>
      </form>
    </section>
  );
}
