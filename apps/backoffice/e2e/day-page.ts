import type {
  OperationAssignee,
  OperationDayIndicators,
  OperationService,
} from "../src/api/operations-api";

type DayRow = Pick<OperationService, "id" | "origin" | "scheduled_at" | "execution_status"> & {
  attention: readonly string[];
  assignment: object | null;
};

const PROBLEMS = ["unassigned", "route_changed", "resource_conflict"];

const indicatorsOf = (row: DayRow): string[] => [
  ...row.attention,
  ...(row.execution_status === "no_show" ? ["no_show"] : []),
  ...(row.origin === "reservation" ? [] : ["unplanned"]),
];

/** The published tiers of `ServicePriority`, which the server tests cover exactly. */
function tier({ attention, execution_status }: DayRow): number {
  const problem = attention.some((flag) => PROBLEMS.includes(flag));
  if (["completed", "no_show"].includes(execution_status)) return 8;
  if (attention.includes("overdue")) return 1;
  if (attention.includes("next_60")) return problem ? 2 : 4;
  if (attention.includes("next_120")) return problem ? 3 : 5;
  return problem ? 6 : 7;
}

function assigneesOf(day: readonly DayRow[]): OperationAssignee[] {
  const found = new Map<string, OperationAssignee>();
  for (const { assignment } of day) {
    const own = (assignment ?? {}) as Record<string, string | null | undefined>;
    const names = {
      driver: own.driver_name,
      supplier: own.supplier_name,
      vehicle: own.vehicle_label,
    };
    for (const kind of ["driver", "supplier", "vehicle"] as const) {
      const id = own[`${kind}_id`];
      if (id) found.set(id, { kind, id, name: names[kind] ?? null });
    }
  }
  return [...found.values()].sort((a, b) =>
    `${a.kind} ${a.name}`.localeCompare(`${b.kind} ${b.name}`),
  );
}

/** Reply of the day list: `day` is everything of the date and `rows` what the plain filters leave. */
export function dayPage(
  day: readonly DayRow[],
  rows: readonly DayRow[],
  search: URLSearchParams,
  as_of: string,
  pageSize = 50,
) {
  const page = Number(search.get("page") ?? 1);
  const indicator = search.get("indicator");
  const mine = rows.filter(({ assignment }) =>
    ["driver_id", "vehicle_id", "supplier_id"].every(
      (key) =>
        !search.get(key) ||
        (assignment as Record<string, unknown> | null)?.[key] === search.get(key),
    ),
  );
  const count = (key: string) => mine.filter((row) => indicatorsOf(row).includes(key)).length;
  const indicators: OperationDayIndicators = {
    next_60: count("next_60"),
    next_120: count("next_120"),
    unassigned: count("unassigned"),
    route_changed: count("route_changed"),
    resource_conflict: count("resource_conflict"),
    overdue: count("overdue"),
    unregularized: count("unregularized"),
    no_show: count("no_show"),
    unplanned: count("unplanned"),
  };
  const shown = mine.filter((row) => !indicator || indicatorsOf(row).includes(indicator));
  if (search.get("sort") === "priority") {
    shown.sort((a, b) => tier(a) - tier(b) || a.scheduled_at.localeCompare(b.scheduled_at));
  }
  return {
    data: shown.slice((page - 1) * pageSize, page * pageSize),
    page,
    has_more: shown.length > page * pageSize,
    as_of,
    indicators: search.get("closed") === "true" ? null : indicators,
    assignees: assigneesOf(day),
  };
}
