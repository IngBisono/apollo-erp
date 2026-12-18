import type {
  CatalogAssignment,
  CatalogPlace,
  CatalogPlaceChange,
  CatalogPlaceType,
  CatalogZone,
  CatalogZoneChange,
} from "../../api/catalog-api";
import type {
  PartyAgencyChange,
  PartyCanonicalField,
  PartyContactChange,
  PartyReferencePolicy,
  PartyService,
  PartySupplierChange,
} from "../../api/parties-api";
import { es } from "../../i18n/es";

const SANTO_DOMINGO_TIMEZONE = "America/Santo_Domingo";

const timestampFormatter = new Intl.DateTimeFormat("es-DO", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  dateStyle: "medium",
  timeStyle: "short",
});

const dateInputFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function formatCatalogInstant(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  return timestampFormatter.format(date);
}

export function todayInSantoDomingo(now = new Date()): string {
  return dateInputFormatter.format(now);
}

const SPANISH_MONTHS_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

export function isValidCalendarDate(isoDate: string): boolean {
  const match = /^(?!0000)([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

/**
 * Single calendar-date arithmetic point (no browser local-timezone offset).
 */
export function addCalendarDays(isoDate: string, deltaDays: number): string {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day + deltaDays);
  const target = new Date(utc);
  const y = String(target.getUTCFullYear()).padStart(4, "0");
  const m = String(target.getUTCMonth() + 1).padStart(2, "0");
  const d = String(target.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats a calendar `YYYY-MM-DD` date directly without timezone conversion so
 * business dates never shift by a day in browsers outside UTC-4.
 */
export function formatCalendarDate(isoDate: string): string {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = SPANISH_MONTHS_SHORT[monthIndex];
  if (!month || day < 1 || day > 31) return isoDate;
  return `${day} ${month} ${year}`;
}

export function previousCalendarDay(isoDate: string): string {
  return addCalendarDays(isoDate, -1);
}

/**
 * Converts an API exclusive `ends_on` date into the inclusive last valid day
 * shown and edited in rate screens. Returns `null` when open-ended.
 */
export function exclusiveEndToInclusiveLastDay(endsOn: string | null): string | null {
  if (endsOn === null) return null;
  return addCalendarDays(endsOn, -1);
}

/**
 * Converts an inclusive last valid day from rate screens into the exclusive
 * `ends_on` date expected by the transfer rates API. Blank becomes `null`.
 */
export function inclusiveLastDayToExclusiveEnd(lastDay: string): string | null {
  const trimmed = lastDay.trim();
  if (!trimmed) return null;
  return addCalendarDays(trimmed, 1);
}

export function formatAssignmentWindow(assignment: CatalogAssignment): string {
  if (assignment.ends_on !== null) {
    return es.catalog.places.assignmentFromUntil(
      formatCalendarDate(assignment.starts_on),
      formatCalendarDate(previousCalendarDay(assignment.ends_on)),
    );
  }
  return es.catalog.places.assignmentFromOnly(formatCalendarDate(assignment.starts_on));
}

export function splitPlaceZoneAssignments(
  assignments: readonly CatalogAssignment[],
  today = todayInSantoDomingo(),
): {
  current: CatalogAssignment | null;
  scheduled: readonly CatalogAssignment[];
} {
  let current: CatalogAssignment | null = null;
  const scheduled: CatalogAssignment[] = [];

  for (const assignment of assignments) {
    const isActiveEnd = assignment.ends_on === null || assignment.ends_on > today;
    if (assignment.starts_on <= today && isActiveEnd) {
      current = assignment;
    } else if (assignment.starts_on > today) {
      scheduled.push(assignment);
    }
  }

  return { current, scheduled };
}

export function isHubPlaceType(type: CatalogPlaceType): boolean {
  return type === "airport" || type === "seaport";
}

function formatBooleanValue(value: boolean): string {
  return value ? es.catalog.history.valueActive : es.catalog.history.valueInactive;
}

function formatPlaceBooleanValue(value: boolean): string {
  return value ? es.catalog.places.statusActive : es.catalog.places.statusInactive;
}

function formatAliasesValue(aliases: readonly string[]): string {
  return aliases.length > 0 ? aliases.join(", ") : es.catalog.places.noAliases;
}

function formatAssignmentsList(
  assignments: readonly CatalogAssignment[],
  resolveZoneName: (zoneId: string) => string,
): string {
  if (assignments.length === 0) {
    return es.catalog.places.noZoneAssigned;
  }
  return assignments
    .map(
      (assignment) =>
        `${resolveZoneName(assignment.zone_id)} (${formatAssignmentWindow(assignment)})`,
    )
    .join("; ");
}

export function formatZoneChangeSummary(entry: CatalogZoneChange): readonly string[] {
  const before = entry.before;
  const after = entry.after;

  if (before === null) {
    return [
      es.catalog.history.createdEntry,
      es.catalog.history.fieldInitial(es.catalog.zones.fields.code, after.code),
      es.catalog.history.fieldInitial(es.catalog.zones.fields.name, after.name),
      es.catalog.history.fieldInitial(
        es.catalog.zones.fields.active,
        formatBooleanValue(after.active),
      ),
    ];
  }

  const lines: string[] = [];
  if (before.code !== after.code) {
    lines.push(
      es.catalog.history.fieldChange(es.catalog.zones.fields.code, before.code, after.code),
    );
  }
  if (before.name !== after.name) {
    lines.push(
      es.catalog.history.fieldChange(es.catalog.zones.fields.name, before.name, after.name),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.zones.fields.active,
        formatBooleanValue(before.active),
        formatBooleanValue(after.active),
      ),
    );
  }

  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export function formatPlaceChangeSummary(
  entry: CatalogPlaceChange,
  resolveZoneName: (zoneId: string) => string,
): readonly string[] {
  const before = entry.before;
  const after = entry.after;

  if (before === null) {
    const lines = [
      es.catalog.history.createdEntry,
      es.catalog.history.fieldInitial(
        es.catalog.places.fields.type,
        formatPlaceTypeLabel(after.type),
      ),
      es.catalog.history.fieldInitial(es.catalog.places.fields.name, after.name),
      es.catalog.history.fieldInitial(
        es.catalog.places.fields.active,
        formatPlaceBooleanValue(after.active),
      ),
    ];
    if (after.iata_code) {
      lines.push(
        es.catalog.history.fieldInitial(es.catalog.places.fields.iata_code, after.iata_code),
      );
    }
    if (after.aliases.length > 0) {
      lines.push(
        es.catalog.history.fieldInitial(
          es.catalog.places.fields.aliases,
          formatAliasesValue(after.aliases),
        ),
      );
    }
    if (after.access_instructions) {
      lines.push(
        es.catalog.history.fieldInitial(
          es.catalog.places.fields.access_instructions,
          after.access_instructions,
        ),
      );
    }
    if (after.zone_assignments.length > 0) {
      lines.push(
        es.catalog.history.fieldInitial(
          es.catalog.places.fields.zone_assignments,
          formatAssignmentsList(after.zone_assignments, resolveZoneName),
        ),
      );
    }
    return lines;
  }

  const lines: string[] = [];
  if (before.type !== after.type) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.places.fields.type,
        formatPlaceTypeLabel(before.type),
        formatPlaceTypeLabel(after.type),
      ),
    );
  }
  if (before.name !== after.name) {
    lines.push(
      es.catalog.history.fieldChange(es.catalog.places.fields.name, before.name, after.name),
    );
  }
  if (before.iata_code !== after.iata_code) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.places.fields.iata_code,
        before.iata_code ?? es.catalog.history.valueEmpty,
        after.iata_code ?? es.catalog.history.valueEmpty,
      ),
    );
  }
  const beforeAliases = formatAliasesValue(before.aliases);
  const afterAliases = formatAliasesValue(after.aliases);
  if (beforeAliases !== afterAliases) {
    lines.push(
      es.catalog.history.fieldChange(es.catalog.places.fields.aliases, beforeAliases, afterAliases),
    );
  }
  const beforeInstructions = before.access_instructions ?? "";
  const afterInstructions = after.access_instructions ?? "";
  if (beforeInstructions !== afterInstructions) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.places.fields.access_instructions,
        beforeInstructions || es.catalog.history.valueEmpty,
        afterInstructions || es.catalog.history.valueEmpty,
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.places.fields.active,
        formatPlaceBooleanValue(before.active),
        formatPlaceBooleanValue(after.active),
      ),
    );
  }
  const beforeZones = formatAssignmentsList(before.zone_assignments, resolveZoneName);
  const afterZones = formatAssignmentsList(after.zone_assignments, resolveZoneName);
  if (beforeZones !== afterZones) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.places.fields.zone_assignments,
        beforeZones,
        afterZones,
      ),
    );
  }

  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export function formatPlaceTypeLabel(type: CatalogPlaceType): string {
  return es.catalog.places.types[type];
}

export function describeZoneStatusText(zone: Pick<CatalogZone, "active">): string {
  return zone.active ? es.catalog.zones.statusActive : es.catalog.zones.statusInactive;
}

export function describePlaceStatusText(place: Pick<CatalogPlace, "active">): string {
  return place.active ? es.catalog.places.statusActive : es.catalog.places.statusInactive;
}

export function formatCatalogActorLabel(actorUserId: number, actorName?: string | null): string {
  const cleaned = typeof actorName === "string" ? actorName.trim() : "";
  return cleaned || es.catalog.history.actorUser(actorUserId);
}

export function formatPartyReferencePolicyLabel(policy: PartyReferencePolicy): string {
  return es.catalog.parties.policies[policy];
}

export function formatPartyServiceLabel(service: PartyService): string {
  return es.catalog.parties.services[service];
}

export function formatPartyServicesList(services: readonly PartyService[]): string {
  if (services.length === 0) return es.catalog.parties.emptyText;
  return [...services]
    .sort()
    .map((service) => formatPartyServiceLabel(service))
    .join(", ");
}

function formatCanonicalChangedLine(fields: readonly PartyCanonicalField[]): string | null {
  if (fields.length === 0) return null;
  const labels = fields.map((field) => es.catalog.history.canonicalFields[field]);
  return es.catalog.history.canonicalChangedList(labels.join(", "));
}

export function formatAgencyChangeSummary(entry: PartyAgencyChange): readonly string[] {
  const lines: string[] = [];
  const before = entry.before;
  const after = entry.after;

  if (before === null) {
    lines.push(es.catalog.history.createdEntry);
    const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
    if (canonicalLine) lines.push(canonicalLine);
    lines.push(
      es.catalog.history.fieldInitial(
        es.catalog.parties.fields.reference_policy,
        formatPartyReferencePolicyLabel(after.reference_policy),
      ),
    );
    lines.push(
      es.catalog.history.fieldInitial(
        es.catalog.parties.fields.active,
        after.active ? es.catalog.agencies.statusActive : es.catalog.agencies.statusInactive,
      ),
    );
    return lines;
  }

  const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
  if (canonicalLine) lines.push(canonicalLine);
  if (before.reference_policy !== after.reference_policy) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.parties.fields.reference_policy,
        formatPartyReferencePolicyLabel(before.reference_policy),
        formatPartyReferencePolicyLabel(after.reference_policy),
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.parties.fields.active,
        before.active ? es.catalog.agencies.statusActive : es.catalog.agencies.statusInactive,
        after.active ? es.catalog.agencies.statusActive : es.catalog.agencies.statusInactive,
      ),
    );
  }
  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export function formatContactChangeSummary(entry: PartyContactChange): readonly string[] {
  const lines: string[] = [];
  const before = entry.before;
  const after = entry.after;

  if (before === null) {
    lines.push(es.catalog.history.createdEntry);
    const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
    if (canonicalLine) lines.push(canonicalLine);
    lines.push(
      es.catalog.history.fieldInitial(
        es.catalog.parties.fields.active,
        formatPlaceBooleanValue(after.active),
      ),
    );
    return lines;
  }

  const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
  if (canonicalLine) lines.push(canonicalLine);
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.parties.fields.active,
        formatPlaceBooleanValue(before.active),
        formatPlaceBooleanValue(after.active),
      ),
    );
  }
  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export function formatSupplierChangeSummary(entry: PartySupplierChange): readonly string[] {
  const lines: string[] = [];
  const before = entry.before;
  const after = entry.after;

  if (before === null) {
    lines.push(es.catalog.history.createdEntry);
    const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
    if (canonicalLine) lines.push(canonicalLine);
    lines.push(
      es.catalog.history.fieldInitial(
        es.catalog.parties.fields.services,
        formatPartyServicesList(after.services),
      ),
    );
    lines.push(
      es.catalog.history.fieldInitial(
        es.catalog.parties.fields.active,
        formatPlaceBooleanValue(after.active),
      ),
    );
    return lines;
  }

  const canonicalLine = formatCanonicalChangedLine(entry.canonical_fields);
  if (canonicalLine) lines.push(canonicalLine);
  const beforeServices = formatPartyServicesList(before.services);
  const afterServices = formatPartyServicesList(after.services);
  if (beforeServices !== afterServices) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.parties.fields.services,
        beforeServices,
        afterServices,
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.parties.fields.active,
        formatPlaceBooleanValue(before.active),
        formatPlaceBooleanValue(after.active),
      ),
    );
  }
  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}
