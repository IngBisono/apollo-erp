import type {
  CatalogPlaceCreateInput,
  CatalogPlaceType,
  CatalogZone,
  CatalogZoneCreateInput,
} from "../../../api/catalog-api";
import type {
  PartyAgencyCreateInput,
  PartyAgencyRead,
  PartyContactCreateInput,
  PartyReferencePolicy,
  PartyService,
  PartySupplierCreateInput,
} from "../../../api/parties-api";
import { es } from "../../../i18n/es";
import { isHubPlaceType, todayInSantoDomingo } from "../catalog-format";
import {
  buildCompanyPartnerPayload,
  buildContactPartnerPayload,
  EMAIL_REGEX,
  normalizeTaxIdForCompare,
  PHONE_REGEX,
  TAX_ID_REGEX,
} from "../parties-helpers";
import type { ParsedTabularRow } from "./tabular-parser";

export type CatalogImportKind = "zones" | "places" | "agencies" | "suppliers" | "contacts";

export type ContactImportPayload = {
  agencyId: string;
  agencyName: string;
  body: Omit<Extract<PartyContactCreateInput, { partner: unknown }>, "operation_id">;
};

export type CatalogImportPayloadByKind = {
  zones: Omit<CatalogZoneCreateInput, "operation_id">;
  places: Omit<CatalogPlaceCreateInput, "operation_id">;
  agencies: Omit<Extract<PartyAgencyCreateInput, { partner: unknown }>, "operation_id">;
  suppliers: Omit<Extract<PartySupplierCreateInput, { partner: unknown }>, "operation_id">;
  contacts: ContactImportPayload;
};

export type PreparedImportRow<K extends CatalogImportKind = CatalogImportKind> = {
  id: string;
  operationId: string;
  lineNumber: number;
  rawCells: string[];
  summaryText: string;
  initialStatus: "ready" | "error" | "duplicate_in_file";
  errorMessage?: string;
  payload?: CatalogImportPayloadByKind[K];
};

export type ImportDirectoryStatus = "loading" | "error" | "ready";
export type ImportZoneDirectoryStatus = ImportDirectoryStatus;

export type PreparedImportSheet<K extends CatalogImportKind = CatalogImportKind> = {
  rawHeaders: string[];
  ignoredColumns: string[];
  missingColumnsError?: string;
  usesZones: boolean;
  usesAgencies: boolean;
  rows: PreparedImportRow<K>[];
};

export const ZONE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;

const CANONICAL_HEADERS: Record<CatalogImportKind, readonly string[]> = {
  zones: ["Código", "Nombre"],
  places: ["Tipo", "Nombre", "Código IATA", "Otros nombres", "Instrucciones de acceso", "Zona"],
  agencies: ["Nombre", "RNC", "Correo", "Teléfono", "Política de referencia"],
  suppliers: ["Nombre", "RNC", "Correo", "Teléfono", "Servicios"],
  contacts: ["Agencia", "RNC de la agencia", "Nombre", "Correo", "Teléfono"],
};

const HEADER_ALIASES: Record<CatalogImportKind, Readonly<Record<string, string>>> = {
  zones: {
    codigo: "code",
    code: "code",
    nombre: "name",
    name: "name",
  },
  places: {
    tipo: "type",
    "tipo de lugar": "type",
    type: "type",
    nombre: "name",
    name: "name",
    "codigo iata": "iata_code",
    iata: "iata_code",
    "otros nombres": "aliases",
    alias: "aliases",
    "alias alternativos": "aliases",
    "instrucciones de acceso": "access_instructions",
    instrucciones: "access_instructions",
    zona: "zone",
  },
  agencies: {
    nombre: "name",
    name: "name",
    rnc: "tax_id",
    correo: "email",
    "correo electronico": "email",
    email: "email",
    telefono: "phone",
    phone: "phone",
    "politica de referencia": "reference_policy",
    politica: "reference_policy",
    referencia: "reference_policy",
  },
  suppliers: {
    nombre: "name",
    name: "name",
    rnc: "tax_id",
    correo: "email",
    "correo electronico": "email",
    email: "email",
    telefono: "phone",
    phone: "phone",
    servicios: "services",
    servicio: "services",
    services: "services",
  },
  contacts: {
    agencia: "agency_name",
    "nombre de la agencia": "agency_name",
    "nombre agencia": "agency_name",
    agency: "agency_name",
    "agency name": "agency_name",
    "rnc de la agencia": "agency_tax_id",
    "rnc agencia": "agency_tax_id",
    rnc: "agency_tax_id",
    "agency tax id": "agency_tax_id",
    "tax id": "agency_tax_id",
    nombre: "name",
    name: "name",
    correo: "email",
    "correo electronico": "email",
    email: "email",
    telefono: "phone",
    phone: "phone",
  },
};

const REQUIRED_FIELDS: Record<CatalogImportKind, ReadonlyArray<{ key: string; label: string }>> = {
  zones: [
    { key: "code", label: "Código" },
    { key: "name", label: "Nombre" },
  ],
  places: [
    { key: "type", label: "Tipo" },
    { key: "name", label: "Nombre" },
  ],
  agencies: [{ key: "name", label: "Nombre" }],
  suppliers: [
    { key: "name", label: "Nombre" },
    { key: "services", label: "Servicios" },
  ],
  contacts: [{ key: "name", label: "Nombre" }],
};

export function normalizeImportKey(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export function getCanonicalHeadersText(kind: CatalogImportKind): string {
  return CANONICAL_HEADERS[kind].join("\t");
}

function parsePlaceType(raw: string): CatalogPlaceType | null {
  const norm = normalizeImportKey(raw);
  if (norm === "aeropuerto" || norm === "airport") return "airport";
  if (norm === "puerto" || norm === "puerto maritimo" || norm === "seaport") return "seaport";
  if (
    norm === "hotel" ||
    norm === "alojamiento" ||
    norm === "hotel / alojamiento" ||
    norm === "lodging"
  ) {
    return "lodging";
  }
  if (norm === "punto de interes" || norm === "punto interes" || norm === "point_of_interest") {
    return "point_of_interest";
  }
  return null;
}

function parseReferencePolicy(raw: string): PartyReferencePolicy | null {
  const norm = normalizeImportKey(raw);
  if (!norm || norm === "opcional" || norm === "optional") return "optional";
  if (norm === "obligatoria" || norm === "required") return "required";
  if (norm === "no utilizada" || norm === "no usada" || norm === "unused") return "unused";
  return null;
}

function parseSupplierServices(raw: string): { services?: PartyService[]; error?: string } {
  const parts = raw
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { error: es.catalog.parties.serviceRequired };
  }
  const set = new Set<PartyService>();
  for (const part of parts) {
    const norm = normalizeImportKey(part);
    if (norm === "transporte" || norm === "transport") {
      set.add("transport");
    } else if (norm === "excursion") {
      set.add("excursion");
    } else {
      return { error: es.catalog.import.validation.serviceInvalid(part) };
    }
  }
  return { services: [...set].sort() as PartyService[] };
}

function resolveExactActiveZone(
  rawZone: string,
  activeZones: readonly CatalogZone[],
): { zoneId?: string; error?: string } {
  const needle = normalizeImportKey(rawZone);
  const matches = activeZones.filter(
    (zone) =>
      zone.active &&
      (normalizeImportKey(zone.code) === needle || normalizeImportKey(zone.name) === needle),
  );
  const uniqueIds = [...new Set(matches.map((zone) => zone.id))];
  if (uniqueIds.length === 0) {
    return { error: es.catalog.import.validation.placeZoneNotFound(rawZone.trim()) };
  }
  if (uniqueIds.length > 1) {
    return { error: es.catalog.import.validation.placeZoneAmbiguous(rawZone.trim()) };
  }
  return { zoneId: uniqueIds[0] };
}

type AgencyLookupIndex = {
  byName: ReadonlyMap<string, readonly PartyAgencyRead[]>;
  byTaxId: ReadonlyMap<string, readonly PartyAgencyRead[]>;
};

function buildAgencyLookupIndex(agencies: readonly PartyAgencyRead[]): AgencyLookupIndex {
  const byName = new Map<string, PartyAgencyRead[]>();
  const byTaxId = new Map<string, PartyAgencyRead[]>();

  for (const agency of agencies) {
    if (agency.name !== null) {
      const nameKey = normalizeImportKey(agency.name);
      if (nameKey) {
        const list = byName.get(nameKey);
        if (list) list.push(agency);
        else byName.set(nameKey, [agency]);
      }
    }
    const taxKey = normalizeTaxIdForCompare(agency.tax_id);
    if (taxKey) {
      const list = byTaxId.get(taxKey);
      if (list) list.push(agency);
      else byTaxId.set(taxKey, [agency]);
    }
  }

  return { byName, byTaxId };
}

function resolveExactActiveAgency(
  rawAgencyName: string,
  rawAgencyTaxId: string,
  agencyIndex: AgencyLookupIndex,
): { agency?: PartyAgencyRead; error?: string } {
  const { validation } = es.catalog.import;
  const hasName = rawAgencyName.length > 0;
  const hasTaxId = rawAgencyTaxId.length > 0;

  if (!hasName && !hasTaxId) {
    return { error: validation.contactAgencyRequired };
  }

  let taxKey: string | null = null;
  if (hasTaxId) {
    taxKey = normalizeTaxIdForCompare(rawAgencyTaxId);
    if (!taxKey || !TAX_ID_REGEX.test(rawAgencyTaxId)) {
      return { error: validation.contactAgencyTaxIdInvalid(rawAgencyTaxId) };
    }
  }

  const nameKey = hasName ? normalizeImportKey(rawAgencyName) : "";
  if (hasName && !nameKey) {
    return { error: validation.contactAgencyNotFound(rawAgencyName) };
  }

  const nameMatches = hasName ? (agencyIndex.byName.get(nameKey) ?? []) : [];
  const taxMatches = taxKey ? (agencyIndex.byTaxId.get(taxKey) ?? []) : [];

  let candidate: PartyAgencyRead;
  if (hasName && hasTaxId) {
    if (nameMatches.length === 0) {
      return { error: validation.contactAgencyNotFound(rawAgencyName) };
    }
    if (taxMatches.length === 0) {
      return { error: validation.contactAgencyTaxIdNotFound(rawAgencyTaxId) };
    }
    const taxIds = new Set(taxMatches.map((agency) => agency.id));
    const intersection = nameMatches.filter((agency) => taxIds.has(agency.id));
    if (intersection.length === 0) {
      return { error: validation.contactAgencyMismatch(rawAgencyName, rawAgencyTaxId) };
    }
    if (intersection.length > 1) {
      return { error: validation.contactAgencyAmbiguousBoth(rawAgencyName, rawAgencyTaxId) };
    }
    candidate = intersection[0];
  } else if (hasName) {
    if (nameMatches.length === 0) {
      return { error: validation.contactAgencyNotFound(rawAgencyName) };
    }
    if (nameMatches.length > 1) {
      return { error: validation.contactAgencyAmbiguousName(rawAgencyName) };
    }
    candidate = nameMatches[0];
  } else {
    if (taxMatches.length === 0) {
      return { error: validation.contactAgencyTaxIdNotFound(rawAgencyTaxId) };
    }
    if (taxMatches.length > 1) {
      return { error: validation.contactAgencyAmbiguousTaxId(rawAgencyTaxId) };
    }
    candidate = taxMatches[0];
  }

  if (!candidate.active || !candidate.available) {
    return {
      error: validation.contactAgencyInactive(candidate.name ?? (rawAgencyName || rawAgencyTaxId)),
    };
  }

  return { agency: candidate };
}

export function prepareCatalogImportRows<K extends CatalogImportKind>(options: {
  kind: K;
  headers: readonly string[];
  rows: readonly ParsedTabularRow[];
  activeZones?: readonly CatalogZone[];
  zoneDirectoryStatus?: ImportDirectoryStatus;
  zoneDirectoryTruncated?: boolean;
  agencies?: readonly PartyAgencyRead[];
  agencyDirectoryStatus?: ImportDirectoryStatus;
  agencyDirectoryTruncated?: boolean;
  today?: string;
}): PreparedImportSheet<K> {
  const {
    kind,
    headers,
    rows,
    activeZones = [],
    zoneDirectoryStatus = "ready",
    zoneDirectoryTruncated = false,
    agencies = [],
    agencyDirectoryStatus = "ready",
    agencyDirectoryTruncated = false,
    today = todayInSantoDomingo(),
  } = options;
  const aliases = HEADER_ALIASES[kind];

  const columnMap = new Map<string, number>();
  const ignoredColumns: string[] = [];

  headers.forEach((rawHeader, index) => {
    const normalized = normalizeImportKey(rawHeader);
    const canonicalField = aliases[normalized];
    if (canonicalField && !columnMap.has(canonicalField)) {
      columnMap.set(canonicalField, index);
    } else if (rawHeader.trim()) {
      ignoredColumns.push(rawHeader.trim());
    }
  });

  const missing = REQUIRED_FIELDS[kind]
    .filter((req) => !columnMap.has(req.key))
    .map((req) => req.label);

  if (kind === "contacts" && !columnMap.has("agency_name") && !columnMap.has("agency_tax_id")) {
    missing.unshift(es.catalog.import.contactsAgencyHeaderRequired);
  }

  if (missing.length > 0) {
    return {
      rawHeaders: [...headers],
      ignoredColumns,
      missingColumnsError: es.catalog.import.missingHeadersError(missing.join(", ")),
      usesZones: false,
      usesAgencies: false,
      rows: [],
    };
  }

  const readField = (row: ParsedTabularRow, field: string): string => {
    const colIndex = columnMap.get(field);
    if (colIndex === undefined) return "";
    return (row.cells[colIndex] ?? "").trim();
  };

  const seenPrimaryKeys = new Map<string, number>();
  const seenSecondaryKeys = new Map<string, number>();
  let usesZones = false;
  let usesAgencies = false;
  const agencyIndex = kind === "contacts" ? buildAgencyLookupIndex(agencies) : null;

  const prepared: PreparedImportRow<K>[] = [];

  for (const row of rows) {
    const id = crypto.randomUUID();
    const operationId = crypto.randomUUID();

    // Non-empty cells beyond the declared header columns must error instead of
    // being silently dropped during column mapping.
    const hasExtraCells =
      row.cells.length > headers.length &&
      row.cells.slice(headers.length).some((cell) => cell.trim().length > 0);
    if (hasExtraCells) {
      const summaryText =
        row.cells
          .map((cell) => cell.trim())
          .filter(Boolean)
          .slice(0, 2)
          .join(" · ") || "—";
      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "error",
        errorMessage: es.catalog.import.extraCellsError,
      });
      continue;
    }

    if (kind === "zones") {
      const code = readField(row, "code").toUpperCase();
      const name = readField(row, "name");
      const summaryText = [code || "—", name || "—"].join(" · ");

      let error: string | undefined;
      if (!code) error = es.catalog.import.validation.zoneCodeRequired;
      else if (!ZONE_CODE_RE.test(code)) error = es.catalog.import.validation.zoneCodeInvalid;
      else if (!name) error = es.catalog.places.nameRequired;
      else if (name.length > 160) error = es.catalog.import.validation.zoneNameTooLong;

      if (error) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "error",
          errorMessage: error,
        });
        continue;
      }

      const codeKey = normalizeImportKey(code);
      const nameKey = normalizeImportKey(name);
      const dupLine = seenPrimaryKeys.get(codeKey) ?? seenSecondaryKeys.get(nameKey);
      if (dupLine !== undefined) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "duplicate_in_file",
          errorMessage: es.catalog.import.duplicateInFileReason(dupLine),
        });
        continue;
      }
      seenPrimaryKeys.set(codeKey, row.lineNumber);
      seenSecondaryKeys.set(nameKey, row.lineNumber);

      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "ready",
        payload: {
          expected_revision: 0,
          code,
          name,
          active: true,
        } as unknown as CatalogImportPayloadByKind[K],
      });
      continue;
    }

    if (kind === "places") {
      const rawType = readField(row, "type");
      const name = readField(row, "name");
      const rawIata = readField(row, "iata_code").toUpperCase();
      const rawAliases = readField(row, "aliases");
      const instructions = readField(row, "access_instructions");
      const rawZone = readField(row, "zone");
      const summaryText = [name || "—", rawType || "—"].join(" · ");

      let error: string | undefined;
      const placeType = rawType ? parsePlaceType(rawType) : null;
      if (!rawType) error = es.catalog.import.validation.placeTypeRequired;
      else if (!placeType) error = es.catalog.import.validation.placeTypeInvalid(rawType);
      else if (!name) error = es.catalog.places.nameRequired;
      else if (name.length > 160) error = es.catalog.import.validation.zoneNameTooLong;
      else if (rawIata && placeType !== "airport") {
        error = es.catalog.import.validation.placeIataNonAirport;
      } else if (placeType === "airport" && rawIata && !/^[A-Z]{3}$/.test(rawIata)) {
        error = es.catalog.places.iataInvalid;
      } else if (instructions.length > 500) {
        error = es.catalog.places.instructionsHint;
      }

      const aliasesList = rawAliases
        ? rawAliases
            .split(/[,|]/)
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
      if (!error && aliasesList.length > 5) {
        error = es.catalog.places.aliasesTooMany;
      } else if (!error && aliasesList.some((item) => item.length > 80)) {
        error = es.catalog.places.aliasTooLong;
      }

      let resolvedZoneId: string | undefined;
      if (!error && placeType && rawZone) {
        if (isHubPlaceType(placeType)) {
          error = es.catalog.import.validation.placeHubNoZone;
        } else {
          usesZones = true;
          if (zoneDirectoryStatus === "loading") {
            error = es.catalog.import.validation.placeZoneLoading;
          } else if (zoneDirectoryStatus === "error") {
            error = es.catalog.import.validation.placeZoneLoadError;
          } else if (zoneDirectoryTruncated) {
            error = es.catalog.import.validation.placeZoneDirectoryTruncated;
          } else {
            const zoneResolution = resolveExactActiveZone(rawZone, activeZones);
            if (zoneResolution.error) error = zoneResolution.error;
            else resolvedZoneId = zoneResolution.zoneId;
          }
        }
      }

      if (error || !placeType) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "error",
          errorMessage: error,
        });
        continue;
      }

      // Server uniqueness for places is keyed by (type + name) and airport IATA.
      const placePrimaryKey = `${placeType}::${normalizeImportKey(name)}`;
      const dupLine =
        seenPrimaryKeys.get(placePrimaryKey) ??
        (placeType === "airport" && rawIata ? seenSecondaryKeys.get(rawIata) : undefined);
      if (dupLine !== undefined) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "duplicate_in_file",
          errorMessage: es.catalog.import.duplicateInFileReason(dupLine),
        });
        continue;
      }
      seenPrimaryKeys.set(placePrimaryKey, row.lineNumber);
      if (placeType === "airport" && rawIata) {
        seenSecondaryKeys.set(rawIata, row.lineNumber);
      }

      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "ready",
        payload: {
          expected_revision: 0,
          type: placeType,
          name,
          iata_code: placeType === "airport" && rawIata ? rawIata : null,
          aliases: aliasesList,
          access_instructions: instructions || null,
          active: true,
          ...(resolvedZoneId
            ? {
                zone_assignment: {
                  zone_id: resolvedZoneId,
                  starts_on: today,
                },
              }
            : {}),
        } as unknown as CatalogImportPayloadByKind[K],
      });
      continue;
    }

    if (kind === "contacts") {
      usesAgencies = true;
      const rawAgencyName = readField(row, "agency_name");
      const rawAgencyTaxId = readField(row, "agency_tax_id");
      const name = readField(row, "name");
      const email = readField(row, "email");
      const phone = readField(row, "phone");

      let error: string | undefined;
      if (!name) error = es.catalog.parties.nameRequired;
      else if (name.length > 160) error = es.catalog.import.validation.zoneNameTooLong;
      else if (email && (email.length > 254 || !EMAIL_REGEX.test(email))) {
        error = es.catalog.parties.emailInvalid;
      } else if (phone && !PHONE_REGEX.test(phone)) {
        error = es.catalog.parties.phoneInvalid;
      } else if (!rawAgencyName && !rawAgencyTaxId) {
        error = es.catalog.import.validation.contactAgencyRequired;
      } else if (
        rawAgencyTaxId &&
        (!normalizeTaxIdForCompare(rawAgencyTaxId) || !TAX_ID_REGEX.test(rawAgencyTaxId))
      ) {
        error = es.catalog.import.validation.contactAgencyTaxIdInvalid(rawAgencyTaxId);
      }

      let resolvedAgency: PartyAgencyRead | undefined;
      if (!error) {
        if (agencyDirectoryStatus === "loading") {
          error = es.catalog.import.validation.contactAgencyLoading;
        } else if (agencyDirectoryStatus === "error") {
          error = es.catalog.import.validation.contactAgencyLoadError;
        } else if (agencyDirectoryTruncated) {
          error = es.catalog.import.validation.contactAgencyDirectoryTruncated;
        } else {
          const agencyResolution = resolveExactActiveAgency(
            rawAgencyName,
            rawAgencyTaxId,
            agencyIndex ?? buildAgencyLookupIndex(agencies),
          );
          if (agencyResolution.error) error = agencyResolution.error;
          else resolvedAgency = agencyResolution.agency;
        }
      }

      const agencyDisplay = resolvedAgency?.name ?? (rawAgencyName || rawAgencyTaxId || "—");
      const summaryText = [name || "—", agencyDisplay].join(" · ");

      if (error || !resolvedAgency) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "error",
          errorMessage: error,
        });
        continue;
      }

      const contactKey = `${resolvedAgency.id}::${normalizeImportKey(name)}`;
      const dupLine = seenPrimaryKeys.get(contactKey);
      if (dupLine !== undefined) {
        prepared.push({
          id,
          operationId,
          lineNumber: row.lineNumber,
          rawCells: row.cells,
          summaryText,
          initialStatus: "duplicate_in_file",
          errorMessage: es.catalog.import.duplicateInFileReason(dupLine),
        });
        continue;
      }
      seenPrimaryKeys.set(contactKey, row.lineNumber);

      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "ready",
        payload: {
          agencyId: resolvedAgency.id,
          agencyName: resolvedAgency.name ?? (rawAgencyName || rawAgencyTaxId),
          body: {
            expected_revision: 0,
            active: true,
            partner: buildContactPartnerPayload({ name, email, phone }),
          },
        } as unknown as CatalogImportPayloadByKind[K],
      });
      continue;
    }

    // Agencies or Suppliers
    const name = readField(row, "name");
    const taxId = readField(row, "tax_id");
    const email = readField(row, "email");
    const phone = readField(row, "phone");
    const summaryText = [name || "—", taxId || ""].filter(Boolean).join(" · ");

    let error: string | undefined;
    if (!name) error = es.catalog.parties.nameRequired;
    else if (name.length > 160) error = es.catalog.import.validation.zoneNameTooLong;
    else if (taxId && !TAX_ID_REGEX.test(taxId)) error = es.catalog.parties.taxIdInvalid;
    else if (email && (email.length > 254 || !EMAIL_REGEX.test(email))) {
      error = es.catalog.parties.emailInvalid;
    } else if (phone && !PHONE_REGEX.test(phone)) error = es.catalog.parties.phoneInvalid;

    let policy: PartyReferencePolicy | null = null;
    let supplierServices: PartyService[] | undefined;

    if (!error && kind === "agencies") {
      const rawPolicy = readField(row, "reference_policy");
      policy = parseReferencePolicy(rawPolicy);
      if (!policy) {
        error = es.catalog.import.validation.policyInvalid(rawPolicy);
      }
    }

    if (!error && kind === "suppliers") {
      const parsedServices = parseSupplierServices(readField(row, "services"));
      if (parsedServices.error) {
        error = parsedServices.error;
      } else {
        supplierServices = parsedServices.services;
      }
    }

    if (error) {
      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "error",
        errorMessage: error,
      });
      continue;
    }

    const nameKey = normalizeImportKey(name);
    const taxKey = normalizeTaxIdForCompare(taxId);
    const dupLine =
      seenPrimaryKeys.get(nameKey) ?? (taxKey ? seenSecondaryKeys.get(taxKey) : undefined);
    if (dupLine !== undefined) {
      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "duplicate_in_file",
        errorMessage: es.catalog.import.duplicateInFileReason(dupLine),
      });
      continue;
    }
    seenPrimaryKeys.set(nameKey, row.lineNumber);
    if (taxKey) seenSecondaryKeys.set(taxKey, row.lineNumber);

    const partner = buildCompanyPartnerPayload({ name, tax_id: taxId, email, phone });
    if (kind === "agencies") {
      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "ready",
        payload: {
          expected_revision: 0,
          active: true,
          reference_policy: policy ?? "optional",
          partner,
        } as unknown as CatalogImportPayloadByKind[K],
      });
    } else {
      prepared.push({
        id,
        operationId,
        lineNumber: row.lineNumber,
        rawCells: row.cells,
        summaryText,
        initialStatus: "ready",
        payload: {
          expected_revision: 0,
          active: true,
          services: supplierServices ?? [],
          partner,
        } as unknown as CatalogImportPayloadByKind[K],
      });
    }
  }

  return {
    rawHeaders: [...headers],
    ignoredColumns,
    usesZones,
    usesAgencies,
    rows: prepared,
  };
}
