import { useQuery } from "@tanstack/react-query";
import { SearchCheck, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type {
  ExcursionRateOption,
  ExcursionRateOptionsQuery,
  ExcursionRateQuoteLine,
  ExcursionRatesApi,
} from "../../api/excursion-rates-api";
import type { ExcursionDirectory } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { AgencyPicker } from "./AgencyPicker";
import { isValidCalendarDate, todayInSantoDomingo } from "./catalog-format";
import {
  type ExcursionRateNameResolvers,
  formatExcursionCapacity,
} from "./excursion-rates-helpers";
import { formatAgeAmount } from "./rates-helpers";

const copy = es.catalog.excursionRates;
const checker = copy.checker;
const PASSENGER_FIELDS = ["adults", "children", "infants"] as const;

type CheckerDraft = Record<
  "excursion_id" | "shift_id" | "agency_id" | "date" | (typeof PASSENGER_FIELDS)[number],
  string
>;

function readDraft(draft: CheckerDraft): {
  query: ExcursionRateOptionsQuery | null;
  errors: Partial<CheckerDraft>;
} {
  const errors: Partial<CheckerDraft> = {};
  if (!draft.excursion_id) errors.excursion_id = copy.excursionRequired;
  if (!draft.shift_id) errors.shift_id = checker.shiftRequired;
  if (!isValidCalendarDate(draft.date)) errors.date = checker.dateRequired;
  const counts = { adults: 0, children: 0, infants: 0 };
  for (const field of PASSENGER_FIELDS) {
    const text = draft[field].trim();
    if (/^[0-9]{1,3}$/.test(text)) counts[field] = Number.parseInt(text, 10);
    else errors[field] = checker.passengersInvalid;
  }
  if (!errors.adults && !errors.children && !errors.infants) {
    if (counts.adults + counts.children + counts.infants === 0) {
      errors.adults = checker.passengersRequired;
    }
  }
  if (Object.keys(errors).length > 0) return { query: null, errors };
  return {
    errors,
    query: {
      excursion_id: draft.excursion_id,
      shift_id: draft.shift_id,
      agency_id: draft.agency_id || undefined,
      date: draft.date,
      ...counts,
    },
  };
}

function QuoteLine({
  line,
  option,
}: {
  line: ExcursionRateQuoteLine;
  option: ExcursionRateOption;
}) {
  const concept =
    line.concept === "unit" && option.unit_name ? option.unit_name : checker.concepts[line.concept];
  return (
    <tr>
      <th scope="row">{concept}</th>
      <td data-label={checker.columns.quantity} className="align-right tabular-amount">
        {line.quantity}
      </td>
      <td data-label={checker.columns.unitAmount} className="align-right tabular-amount">
        {formatAgeAmount(line.unit_amount, option.currency)}
      </td>
      <td data-label={checker.columns.subtotal} className="align-right tabular-amount">
        {line.subtotal === null ? checker.pendingSubtotal : `${line.subtotal} ${option.currency}`}
      </td>
    </tr>
  );
}

function QuoteOption({ option, shift }: { option: ExcursionRateOption; shift: string }) {
  const titleId = useId();
  const capacity = formatExcursionCapacity(option);
  const { lines, total, total_status } = option.quote;
  return (
    <article className="excursion-checker-result" aria-labelledby={titleId}>
      <div className="excursion-result-header">
        <h4 id={titleId}>
          {checker.optionTitle(copy.units[option.charge_unit], shift, option.currency)}
        </h4>
        {capacity && <span className="help">{capacity}</span>}
      </div>
      <table className="dense-table data-table-responsive" aria-labelledby={titleId}>
        <thead>
          <tr>
            <th scope="col">{checker.columns.concept}</th>
            <th scope="col" className="align-right">
              {checker.columns.quantity}
            </th>
            <th scope="col" className="align-right">
              {checker.columns.unitAmount}
            </th>
            <th scope="col" className="align-right">
              {checker.columns.subtotal}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <QuoteLine key={line.concept} line={line} option={option} />
          ))}
        </tbody>
      </table>
      {total_status === "calculated" && total !== null ? (
        <p className="rate-quote-total tabular-amount">
          {checker.total(`${total} ${option.currency}`)}
        </p>
      ) : (
        <div>
          <p className="rate-quote-total">{checker.totalPending}</p>
          <p className="help align-right">{checker.totalPendingHelp}</p>
        </div>
      )}
    </article>
  );
}

/** Read-only lookup of the authorized rates for one service and its passengers. */
export function ExcursionRateChecker({
  id,
  ratesApi,
  partiesApi,
  membership,
  directory,
  directoryLoading,
  resolvers,
  onClose,
}: {
  id: string;
  ratesApi: ExcursionRatesApi;
  partiesApi: PartiesApi;
  membership: Membership;
  directory?: ExcursionDirectory;
  directoryLoading: boolean;
  resolvers: ExcursionRateNameResolvers;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<CheckerDraft>(() => ({
    excursion_id: "",
    shift_id: "",
    agency_id: "",
    date: todayInSantoDomingo(),
    adults: "2",
    children: "0",
    infants: "0",
  }));
  const [errors, setErrors] = useState<Partial<CheckerDraft>>({});
  const [request, setRequest] = useState<{
    attempt: number;
    query: ExcursionRateOptionsQuery;
  } | null>(null);
  const attemptRef = useRef(0);

  useEffect(() => headingRef.current?.focus(), []);

  const options = useQuery({
    queryKey: scopedQueryKey(membership, "rates", "excursion-options", id, request?.attempt ?? 0),
    enabled: request !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    queryFn: ({ signal }) => {
      if (!request) throw new Error(checker.errorTitle);
      return ratesApi.getExcursionRateOptions(membership, request.query, signal);
    },
  });

  // A result only belongs to the data it was asked for.
  function change(patch: Partial<CheckerDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const field of Object.keys(patch) as (keyof CheckerDraft)[]) delete next[field];
      return next;
    });
    setRequest(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = readDraft(draft);
    setErrors(result.errors);
    attemptRef.current += 1;
    setRequest(result.query && { attempt: attemptRef.current, query: result.query });
  }

  const activeExcursions = (directory?.excursions ?? []).filter((item) => item.active);
  const activeShifts = (directory?.byId.get(draft.excursion_id)?.shifts ?? []).filter(
    (item) => item.active,
  );
  const found = options.data?.data;

  return (
    <section id={id} className="editor excursion-checker-card" aria-labelledby={`${id}-heading`}>
      <div className="catalog-editor-header">
        <h2 id={`${id}-heading`} ref={headingRef} tabIndex={-1}>
          {checker.heading}
        </h2>
        <Button onClick={onClose}>
          <X aria-hidden="true" />
          {checker.close}
        </Button>
      </div>
      <p className="help">{checker.description}</p>

      <form className="catalog-editor" onSubmit={submit} noValidate>
        <div className="excursion-form-grid">
          <div className="field-block">
            <label htmlFor={`${id}-excursion`}>{copy.fields.excursion_id}</label>
            <select
              id={`${id}-excursion`}
              className="input"
              required
              value={draft.excursion_id}
              aria-invalid={errors.excursion_id ? "true" : undefined}
              aria-describedby={errors.excursion_id ? `${id}-excursion-error` : undefined}
              onChange={(event) => change({ excursion_id: event.target.value, shift_id: "" })}
            >
              <option value="">{copy.excursionEmptyOption}</option>
              {activeExcursions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {errors.excursion_id && (
              <p id={`${id}-excursion-error`} className="field-error" role="alert">
                {errors.excursion_id}
              </p>
            )}
            {directoryLoading && (
              <p className="help" role="status">
                {es.catalog.rates.directoryLoadingLabel}
              </p>
            )}
            {directory && activeExcursions.length === 0 && (
              <p className="help">{copy.excursionEmptyList}</p>
            )}
          </div>
          <div className="field-block">
            <label htmlFor={`${id}-shift`}>{copy.fields.shift_id}</label>
            <select
              id={`${id}-shift`}
              className="input"
              required
              value={draft.shift_id}
              aria-invalid={errors.shift_id ? "true" : undefined}
              aria-describedby={errors.shift_id ? `${id}-shift-error` : undefined}
              onChange={(event) => change({ shift_id: event.target.value })}
            >
              <option value="">
                {draft.excursion_id ? checker.shiftEmptyOption : copy.shiftNeedsExcursion}
              </option>
              {activeShifts.map((item) => (
                <option key={item.id} value={item.id}>
                  {resolvers.resolveShiftName(draft.excursion_id, item.id)}
                </option>
              ))}
            </select>
            {errors.shift_id && (
              <p id={`${id}-shift-error`} className="field-error" role="alert">
                {errors.shift_id}
              </p>
            )}
            {draft.excursion_id && activeShifts.length === 0 && (
              <p className="help">{checker.shiftEmptyList}</p>
            )}
          </div>
          <div className="field-block">
            <FormField
              label={checker.date}
              type="date"
              required
              value={draft.date}
              error={errors.date}
              onChange={(event) => change({ date: event.target.value })}
            />
          </div>
        </div>
        <div className="excursion-pax-triple">
          {PASSENGER_FIELDS.map((field) => (
            <div key={field} className="field-block">
              <FormField
                label={checker[field]}
                inputMode="numeric"
                maxLength={3}
                value={draft[field]}
                error={errors[field]}
                onChange={(event) => change({ [field]: event.target.value })}
              />
            </div>
          ))}
        </div>
        <AgencyPicker
          partiesApi={partiesApi}
          membership={membership}
          value={draft.agency_id}
          emptyLabel={checker.agencyLabel}
          onChange={(agency_id) => change({ agency_id })}
        />
        <div className="actions">
          <Button type="submit" variant="primary">
            <SearchCheck aria-hidden="true" />
            {checker.submit}
          </Button>
        </div>
      </form>

      <div aria-live="polite">
        {request === null ? null : options.isPending ? (
          <StatePanel kind="loading" title={checker.loading} />
        ) : options.isError || !found ? (
          <StatePanel
            kind="error"
            title={checker.errorTitle}
            onRetry={() => void options.refetch()}
          />
        ) : found.length === 0 ? (
          <StatePanel
            kind="empty"
            title={checker.noRateTitle}
            description={checker.noRateDescription}
          />
        ) : (
          <div className="excursion-checker-options">
            <h3>{checker.optionsHeading(found.length)}</h3>
            {found.map((option) => (
              <QuoteOption
                key={option.id}
                option={option}
                shift={resolvers.resolveShiftName(request.query.excursion_id, option.shift_id)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
