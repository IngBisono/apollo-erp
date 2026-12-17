import type { CatalogPlaceType, CatalogZone, CatalogZoneChange } from "../../api/catalog-api";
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

function formatBooleanValue(value: boolean): string {
  return value ? es.catalog.history.valueActive : es.catalog.history.valueInactive;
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

export function formatPlaceTypeLabel(type: CatalogPlaceType): string {
  return es.catalog.places.types[type];
}

export function describeZoneStatusText(zone: Pick<CatalogZone, "active">): string {
  return zone.active ? es.catalog.zones.statusActive : es.catalog.zones.statusInactive;
}

export function formatCatalogActorLabel(actorUserId: number, actorName?: string | null): string {
  const cleaned = typeof actorName === "string" ? actorName.trim() : "";
  return cleaned || es.catalog.history.actorUser(actorUserId);
}
