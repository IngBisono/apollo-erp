import { Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { OperationDayIndicators, OperationIndicator } from "../../api/operations-api";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { OPERATION_INDICATORS, type OperationsUrlSearch } from "../../lib/url-filters";
import { formatOperationIndicatorLabel } from "./operations-helpers";

/** Announces the figures that an update of the same view changed, and stays silent when none did. */
function useIndicatorAnnouncement(
  indicators: OperationDayIndicators | undefined,
  scope: string,
): string {
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<{ scope: string; indicators: OperationDayIndicators } | null>(null);

  useEffect(() => {
    if (!indicators) return;
    const before = previous.current;
    previous.current = { scope, indicators };
    if (before?.scope !== scope) {
      setAnnouncement("");
      return;
    }
    const changes = OPERATION_INDICATORS.filter(
      (key) => before.indicators[key] !== indicators[key],
    ).map((key) => `${formatOperationIndicatorLabel(key)} ${indicators[key]}`);
    if (changes.length > 0) setAnnouncement(es.operations.indicators.changed(changes.join(", ")));
  }, [indicators, scope]);

  return announcement;
}

export function OperationsIndicators({
  indicators,
  scope,
  selected,
  sort,
  onSelect,
  onSort,
}: {
  indicators: OperationDayIndicators | undefined;
  /** Identifies the date and filters of the figures; figures of different scopes are never compared. */
  scope: string;
  selected: OperationsUrlSearch["indicator"];
  sort: OperationsUrlSearch["sort"];
  onSelect: (indicator: "all" | OperationIndicator) => void;
  onSort: (sort: OperationsUrlSearch["sort"]) => void;
}) {
  const titleId = useId();
  const helpId = useId();
  const sortId = useId();
  const announcement = useIndicatorAnnouncement(indicators, scope);

  return (
    <section className="operation-indicators" aria-labelledby={titleId} aria-describedby={helpId}>
      <div className="operation-indicators-heading">
        <div>
          <h2 id={titleId}>{es.operations.indicators.title}</h2>
          <p id={helpId} className="help">
            {es.operations.indicators.help}
          </p>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add a form control group to two view buttons */}
        <div className="actions" role="group" aria-labelledby={sortId}>
          <span id={sortId} className="help">
            {es.operations.sort.label}
          </span>
          {(["time", "priority"] as const).map((option) => (
            <Button
              key={option}
              variant={sort === option ? "primary" : "default"}
              aria-pressed={sort === option}
              onClick={() => onSort(option)}
            >
              {sort === option && <Check aria-hidden="true" />}
              {es.operations.sort[option]}
            </Button>
          ))}
        </div>
      </div>
      <ul className="operation-indicator-list">
        {OPERATION_INDICATORS.map((key) => {
          const pressed = selected === key;
          return (
            <li key={key}>
              <button
                type="button"
                className={`operation-indicator${indicators?.[key] ? "" : " operation-indicator-empty"}`}
                aria-pressed={pressed}
                onClick={() => onSelect(pressed ? "all" : key)}
              >
                <span className="operation-indicator-label">
                  {pressed && <Check aria-hidden="true" />}
                  {formatOperationIndicatorLabel(key)}
                </span>{" "}
                <strong className="operation-indicator-figure">
                  {indicators?.[key] ?? es.operations.indicators.unknown}
                </strong>
              </button>
            </li>
          );
        })}
      </ul>
      {sort === "priority" && <p className="help">{es.operations.sort.priorityHelp}</p>}
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </section>
  );
}
