import { useId, useRef } from "react";
import type { OperationAssignee } from "../../api/operations-api";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";

const copy = es.operations.assignee;
const KINDS = ["driver", "vehicle", "supplier"] as const;

export function OperationAssigneeFilter({
  value,
  assignees,
  onChange,
}: {
  value: string;
  /** Everybody with a service that day, whatever the other filters; undefined until it is known. */
  assignees: readonly OperationAssignee[] | undefined;
  onChange: (value: string) => void;
}) {
  const selectId = useId();
  const helpId = useId();
  const selectRef = useRef<HTMLSelectElement>(null);
  const keyOf = ({ kind, id }: OperationAssignee) => `${kind}-${id}`;
  const listed = value === "all" || assignees?.some((assignee) => keyOf(assignee) === value);
  const groups = KINDS.map((kind) => ({
    kind,
    options: assignees?.filter((assignee) => assignee.kind === kind) ?? [],
  })).filter(({ options }) => options.length > 0);

  return (
    <>
      <div className="filter-field filter-status">
        <label htmlFor={selectId}>{copy.label}</label>
        <select
          id={selectId}
          ref={selectRef}
          className="input"
          value={value}
          aria-describedby={helpId}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="all">{copy.all}</option>
          {!listed && (
            <option value={value}>{assignees ? copy.missingOption : copy.loadingOption}</option>
          )}
          {groups.map(({ kind, options }) => (
            <optgroup key={kind} label={copy.groups[kind]}>
              {options.map((assignee) => (
                <option key={assignee.id} value={keyOf(assignee)}>
                  {assignee.name ?? copy.unnamedSupplier}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="operation-assignee-notes">
        <p id={helpId} className="help">
          {copy.handwrittenHelp}
        </p>
        <div role="status">
          {assignees && !listed && (
            <div className="operation-assignee-missing">
              <p>{copy.missingNotice}</p>
              <Button
                onClick={() => {
                  onChange("all");
                  selectRef.current?.focus();
                }}
              >
                {copy.remove}
              </Button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
