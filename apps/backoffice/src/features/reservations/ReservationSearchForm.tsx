import { Search, X } from "lucide-react";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { ReservationSearchCriterion } from "../../api/reservations-api";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import {
  isPrivateReservationSearch,
  isReservationSearchText,
  RESERVATION_SEARCH_CRITERIA,
  RESERVATION_SEARCH_MAX_LENGTH,
  type ReservationsUrlSearch,
} from "../../lib/url-filters";

const copy = es.reservations.search;

export type ReservationSearchValue = Pick<
  ReservationsUrlSearch,
  "search_by" | "search" | "search_destination"
>;

export const emptyReservationSearch: ReservationSearchValue = {
  search_by: "",
  search: "",
  search_destination: "",
};

function SearchField({
  label,
  value,
  invalid,
  inputRef,
  onChange,
}: {
  label: string;
  value: string;
  invalid: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="filter-field filter-search">
      <label htmlFor={id}>{label}</label>
      <Input
        ref={inputRef}
        id={id}
        type="search"
        value={value}
        maxLength={RESERVATION_SEARCH_MAX_LENGTH}
        autoComplete="off"
        aria-invalid={invalid ? "true" : undefined}
        aria-describedby={invalid ? `${id}-error ${id}-help` : `${id}-help`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-help`} className="help">
        {copy.help}
      </p>
      {invalid && (
        <p id={`${id}-error`} className="field-error">
          {copy.tooShort}
        </p>
      )}
    </div>
  );
}

/** Explicit search: nothing is requested until the user submits it. */
export function ReservationSearchForm({
  value,
  onSearch,
}: {
  value: ReservationSearchValue;
  onSearch: (next: ReservationSearchValue) => void;
}) {
  const criterionId = useId();
  const [criterion, setCriterion] = useState<ReservationSearchCriterion>(value.search_by || "code");
  const [text, setText] = useState(value.search);
  const [destination, setDestination] = useState(value.search_destination);
  const [submitted, setSubmitted] = useState(false);
  const textRef = useRef<HTMLInputElement>(null);
  const destinationRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value.search_by) setCriterion(value.search_by);
    setText(value.search);
    setDestination(value.search_destination);
    setSubmitted(false);
  }, [value.search_by, value.search, value.search_destination]);

  const withDestination = criterion === "origin_destination";
  const textInvalid = !isReservationSearchText(text.trim());
  const destinationInvalid = withDestination && !isReservationSearchText(destination.trim());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (textInvalid || destinationInvalid) {
      (textInvalid ? textRef : destinationRef).current?.focus();
      return;
    }
    onSearch({
      search_by: criterion,
      search: text.trim(),
      search_destination: withDestination ? destination.trim() : "",
    });
  }

  return (
    <search className="filter-bar" aria-label={copy.label}>
      <form className="filter-bar-fields reservation-search-fields" noValidate onSubmit={submit}>
        <div className="filter-field filter-status">
          <label htmlFor={criterionId}>{copy.criterion}</label>
          <select
            id={criterionId}
            className="input"
            value={criterion}
            onChange={(event) => {
              const next = event.target.value as ReservationSearchCriterion;
              // A person's name must not follow into a criterion that is kept in the address.
              if (isPrivateReservationSearch(criterion) && !isPrivateReservationSearch(next)) {
                setText("");
                setDestination("");
              }
              setCriterion(next);
              setSubmitted(false);
            }}
          >
            {RESERVATION_SEARCH_CRITERIA.map((option) => (
              <option key={option} value={option}>
                {copy.criteria[option]}
              </option>
            ))}
          </select>
        </div>
        <SearchField
          label={withDestination ? copy.originText : copy.text}
          value={text}
          invalid={submitted && textInvalid}
          inputRef={textRef}
          onChange={setText}
        />
        {withDestination && (
          <SearchField
            label={copy.destinationText}
            value={destination}
            invalid={submitted && destinationInvalid}
            inputRef={destinationRef}
            onChange={setDestination}
          />
        )}
        <div className="filter-actions">
          <Button type="submit" variant="primary">
            <Search aria-hidden="true" />
            {copy.submit}
          </Button>
          {value.search_by && (
            <Button
              onClick={() => {
                textRef.current?.focus();
                onSearch(emptyReservationSearch);
              }}
            >
              <X aria-hidden="true" />
              {copy.clear}
            </Button>
          )}
        </div>
      </form>
    </search>
  );
}
