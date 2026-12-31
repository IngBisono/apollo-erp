// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogApi, CatalogPlace, CatalogZone } from "../src/api/catalog-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartyAgencyRead } from "../src/api/parties-api";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { AgenciesSection } from "../src/features/catalog/AgenciesSection";
import { CatalogImportPanel } from "../src/features/catalog/import/CatalogImportPanel";
import {
  createAgencyDuplicateVerifier,
  createContactDuplicateVerifier,
  createPlaceDuplicateVerifier,
  createZoneDuplicateVerifier,
} from "../src/features/catalog/import/duplicate-verifiers";
import {
  getCanonicalHeadersText,
  prepareCatalogImportRows,
} from "../src/features/catalog/import/import-schemas";
import {
  buildPendingRowsTsv,
  decodeTabularBytes,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseTabularText,
} from "../src/features/catalog/import/tabular-parser";
import { ZonesSection } from "../src/features/catalog/ZonesSection";
import { es } from "../src/i18n/es";
import { ApiRequestError, parseRetryAfterMs } from "../src/lib/server-errors";
import { type CatalogUrlSearch, defaultCatalogUrlSearch } from "../src/lib/url-filters";

afterEach(cleanup);

const adminMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 3,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const readerMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const zoneActive: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  code: "PUJ-NORTE",
  name: "Bávaro Norte",
  active: true,
  revision: 1,
};

const zoneAmbiguousA: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
  code: "DUP-1",
  name: "Zona Repetida",
  active: true,
  revision: 1,
};

const zoneAmbiguousB: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
  code: "DUP-2",
  name: "Zona Repetida",
  active: true,
  revision: 1,
};

const zoneInactive: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4",
  code: "OLD-INACTIVA",
  name: "Zona Inactiva",
  active: false,
  revision: 1,
};

function ImportRouterHarness({
  uiFactory,
}: {
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode;
}) {
  const [search, setSearch] = useState<CatalogUrlSearch>(defaultCatalogUrlSearch);
  return <>{uiFactory({ search, setSearch })}</>;
}

function renderWithImportRouter(
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
  const catalogRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/catalogo",
    component: () => <ImportRouterHarness uiFactory={uiFactory} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([catalogRoute]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo"] }),
  });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <UnsavedChangesProvider>
          <RouterProvider router={router} />
        </UnsavedChangesProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("tabular parser & schema validation", () => {
  it("parses tabs, commas, semicolons, quoted newlines/escapes, BOM, blank rows, and Windows-1252", () => {
    const tsv = `\uFEFFCódigo\tNombre\n\nPUJ-1\t"Bávaro\n""Norte"""\n   \nSDQ-1\tSanto Domingo\n`;
    const parsedTsv = parseTabularText(tsv);
    expect(parsedTsv.ok).toBe(true);
    if (parsedTsv.ok) {
      expect(parsedTsv.delimiter).toBe("\t");
      expect(parsedTsv.headers).toEqual(["Código", "Nombre"]);
      expect(parsedTsv.rows).toEqual([
        { lineNumber: 3, cells: ["PUJ-1", 'Bávaro\n"Norte"'] },
        { lineNumber: 6, cells: ["SDQ-1", "Santo Domingo"] },
      ]);
    }

    const semi = `Nombre;RNC;Correo\n"Hotel; Norte";101202303;norte@example.invalid`;
    const parsedSemi = parseTabularText(semi);
    expect(parsedSemi.ok).toBe(true);
    if (parsedSemi.ok) {
      expect(parsedSemi.delimiter).toBe(";");
      expect(parsedSemi.rows[0].cells).toEqual([
        "Hotel; Norte",
        "101202303",
        "norte@example.invalid",
      ]);
    }

    const comma = `Nombre,Notas\n"Tour, Este",Activo`;
    const parsedComma = parseTabularText(comma);
    expect(parsedComma.ok).toBe(true);
    if (parsedComma.ok) {
      expect(parsedComma.delimiter).toBe(",");
      expect(parsedComma.rows[0].cells).toEqual(["Tour, Este", "Activo"]);
    }

    // Windows-1252 bytes for "Bávaro\tEspa\xf1a"
    const winBytes = new Uint8Array([
      0x4e, 0x6f, 0x6d, 0x62, 0x72, 0x65, 0x0a, 0x42, 0xe1, 0x76, 0x61, 0x72, 0x6f, 0x20, 0x45,
      0x73, 0x70, 0x61, 0xf1, 0x61,
    ]);
    const decodedWin = decodeTabularBytes(winBytes);
    expect(decodedWin.encoding).toBe("windows-1252");
    expect(decodedWin.text).toBe("Nombre\nBávaro España");

    // UTF-8 BOM stripping
    const bomUtf8 = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode("Código\tNombre"),
    ]);
    expect(decodeTabularBytes(bomUtf8)).toEqual({ text: "Código\tNombre", encoding: "utf-8" });

    // Bounds enforcement
    expect(parseTabularText("a".repeat(MAX_IMPORT_BYTES + 1))).toEqual({
      ok: false,
      errorCode: "too_large",
    });
    const tooManyRows = [
      "Código\tNombre",
      ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `Z-${i}\tZona ${i}`),
    ].join("\n");
    expect(parseTabularText(tooManyRows)).toEqual({ ok: false, errorCode: "too_many_rows" });
    expect(parseTabularText('Código\tNombre\nZ1\t"sin cerrar')).toEqual({
      ok: false,
      errorCode: "unclosed_quote",
    });

    const tsvPending = buildPendingRowsTsv(
      ["Código", "Nombre"],
      [{ rawCells: ["bad code", "Zona\tMala"], reason: "Formato inválido" }],
      "Motivo",
    );
    expect(tsvPending).toBe('Código\tNombre\tMotivo\nbad code\t"Zona\tMala"\tFormato inválido');
  });

  it("validates headers without accents, ignores unknown columns, resolves exact active zones, and flags errors & duplicates", () => {
    // 1. Places validation
    const placesSheet = prepareCatalogImportRows({
      kind: "places",
      headers: ["col extra", "ZONA", "nombre", "Tipo", "Codigo IATA", "otros nombres"],
      rows: [
        { lineNumber: 2, cells: ["x", "puj-norte", "Hotel Palma", "Hotel", "", "Palma, Resort"] },
        { lineNumber: 3, cells: ["x", "Zona Inactiva", "Hotel Viejo", "hotel", "", ""] },
        { lineNumber: 4, cells: ["x", "Zona Repetida", "Hotel Ambiguo", "hotel", "", ""] },
        { lineNumber: 5, cells: ["x", "PUJ-NORTE", "Aeropuerto Sur", "Aeropuerto", "SDQ", ""] },
        { lineNumber: 6, cells: ["x", "", "Hotel Palma", "Hotel", "", ""] },
      ],
      activeZones: [zoneActive, zoneAmbiguousA, zoneAmbiguousB, zoneInactive],
      today: "2026-12-17",
    });

    expect(placesSheet.ignoredColumns).toEqual(["col extra"]);
    expect(placesSheet.rows[0]).toMatchObject({
      initialStatus: "ready",
      payload: {
        type: "lodging",
        name: "Hotel Palma",
        aliases: ["Palma", "Resort"],
        zone_assignment: { zone_id: zoneActive.id, starts_on: "2026-12-17" },
      },
    });
    expect(placesSheet.rows[1].initialStatus).toBe("error");
    expect(placesSheet.rows[2].errorMessage).toContain("ambigua");
    expect(placesSheet.rows[3].errorMessage).toBe(es.catalog.import.validation.placeHubNoZone);
    expect(placesSheet.rows[4].initialStatus).toBe("duplicate_in_file");

    // 2. Agencies & Suppliers validation
    const agenciesSheet = prepareCatalogImportRows({
      kind: "agencies",
      headers: ["Nombre", "RNC", "Correo", "Teléfono", "Política de referencia"],
      rows: [
        {
          lineNumber: 2,
          cells: ["Agencia Uno", "101-202-303", "uno@example.invalid", "809-555-0100", ""],
        },
        { lineNumber: 3, cells: ["Agencia Dos", "101202303", "", "", "obligatoria"] },
        { lineNumber: 4, cells: ["Agencia Tres", "", "correo-malo", "", ""] },
      ],
    });
    expect(agenciesSheet.rows[0].payload?.reference_policy).toBe("optional");
    expect(agenciesSheet.rows[1].initialStatus).toBe("duplicate_in_file");
    expect(agenciesSheet.rows[2].initialStatus).toBe("error");

    const suppliersSheet = prepareCatalogImportRows({
      kind: "suppliers",
      headers: ["Nombre", "Servicios"],
      rows: [
        { lineNumber: 2, cells: ["Flota Este", "Transporte, Excursión"] },
        { lineNumber: 3, cells: ["Flota Vacía", ""] },
      ],
    });
    expect(suppliersSheet.rows[0].payload?.services).toEqual(["excursion", "transport"]);
    expect(suppliersSheet.rows[1].initialStatus).toBe("error");

    expect(parseRetryAfterMs("5")).toBe(5000);
  });
});

describe("CatalogImportPanel execution, retries, 429 wait, stop, and privacy", () => {
  it("handles 429 Retry-After wait, auto-retries uncertain 5xx with same operation_id, lets user retry Sin confirmar, and repeats list as Ya existía", async () => {
    const calls: Array<{ code: string; opId: string }> = [];
    let attemptZ2 = 0;
    let attemptZ3 = 0;

    const executeCreate = vi.fn(
      async (
        payload: { code: string; name: string; active: boolean; expected_revision: 0 },
        opId: string,
      ) => {
        calls.push({ code: payload.code, opId });
        if (payload.code === "Z-1") {
          return { id: "id-1", ...payload, revision: 1 };
        }
        if (payload.code === "Z-2") {
          attemptZ2 += 1;
          if (attemptZ2 === 1) {
            throw new ApiRequestError(429, "too_many_attempts", "Espera", {
              retryAfterMs: 15,
              uncertain: false,
            });
          }
          return { id: "id-2", ...payload, revision: 1 };
        }
        if (payload.code === "Z-3") {
          attemptZ3 += 1;
          if (attemptZ3 <= 2) {
            // Fails initial + 1 automatic retry -> enters "Sin confirmar"
            throw new ApiRequestError(503, "unavailable", "Red caída", { uncertain: true });
          }
          // 3rd call (manual retry) succeeds
          return { id: "id-3", ...payload, revision: 1 };
        }
        return { id: "id-4", ...payload, revision: 1 };
      },
    );

    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeCreate}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    const textarea = screen.getByLabelText(es.catalog.import.pasteLabel);
    await userEvent.type(
      textarea,
      `${getCanonicalHeadersText("zones")}\nZ-1\tZona Uno\nZ-2\tZona Dos\nZ-3\tZona Tres\n\tFalta código`,
    );

    expect(screen.getByText(es.catalog.import.summary.ready(3))).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.errors(1))).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(3) }));

    await screen.findByText(es.catalog.import.summary.created(2));
    expect(screen.getByText(es.catalog.import.summary.unconfirmed(1))).toBeTruthy();

    // Z-2 retried with exact same operation_id after 429 Retry-After
    const z2Calls = calls.filter((c) => c.code === "Z-2");
    expect(z2Calls).toHaveLength(2);
    expect(z2Calls[0].opId).toBe(z2Calls[1].opId);

    // Z-3 retried once automatically with same operation_id before becoming "Sin confirmar"
    const z3BeforeManual = calls.filter((c) => c.code === "Z-3");
    expect(z3BeforeManual).toHaveLength(2);
    expect(z3BeforeManual[0].opId).toBe(z3BeforeManual[1].opId);

    // Manual retry on "Sin confirmar" keeps exact same operation_id!
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.retryRow }));
    await screen.findByText(es.catalog.import.summary.created(3));

    const z3All = calls.filter((c) => c.code === "Z-3");
    expect(z3All).toHaveLength(3);
    expect(z3All[0].opId).toBe(z3All[2].opId);

    // Re-running the same list with 409 duplicates marks everything "Ya existía" cleanly
    const duplicateExecute = vi.fn().mockRejectedValue(
      new ApiRequestError(409, "catalog_duplicate", "Duplicado", {
        existingId: zoneActive.id,
        uncertain: false,
      }),
    );
    cleanup();
    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={duplicateExecute}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tZona Uno\nZ-2\tZona Dos",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(2) }));
    expect(await screen.findByText(es.catalog.import.summary.existing(2))).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.created(0))).toBeTruthy();
  });

  it("stops mid-import cleanly, halts all on 401/403/419, and hides Importar button without configuration.manage", async () => {
    let resolveFirst!: (val: unknown) => void;
    const executeStoppable = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue({ id: "unused" });

    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeStoppable}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tUno\nZ-2\tDos\nZ-3\tTres",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(3) }));
    await userEvent.click(
      await screen.findByRole("button", { name: es.catalog.import.stopImport }),
    );
    resolveFirst({ id: "id-1" });

    expect(await screen.findByText(es.catalog.import.stoppedNotice)).toBeTruthy();
    expect(executeStoppable).toHaveBeenCalledTimes(1);

    // 403 halts remaining rows immediately
    cleanup();
    const authFailExecute = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiRequestError(403, "access_denied", "Sin permiso", { uncertain: false }),
      );
    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={authFailExecute}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tUno\nZ-2\tDos",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(2) }));
    expect(await screen.findByText(es.catalog.import.authHaltedNotice)).toBeTruthy();
    expect(authFailExecute).toHaveBeenCalledTimes(1);
    // Point 6: both the rejected row and subsequent row stay resumable as "Detenida".
    expect(screen.getAllByText(es.catalog.import.rowStatuses.stopped)).toHaveLength(2);
    expect(screen.getByRole("button", { name: es.catalog.import.runImport(2) })).toBeTruthy();

    // ZonesSection shows Importar for administrator and hides it for read-only
    cleanup();
    const mockCatalogApi: CatalogApi = {
      listZones: vi.fn().mockResolvedValue({ data: [zoneActive], page: 1, has_more: false }),
      getZone: vi.fn(),
      createZone: vi.fn(),
      reviseZone: vi.fn(),
      getZoneHistory: vi.fn(),
      listPlaces: vi.fn(),
      getPlace: vi.fn(),
      createPlace: vi.fn(),
      revisePlace: vi.fn(),
      getPlaceHistory: vi.fn(),
    };
    renderWithImportRouter(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={mockCatalogApi}
        membership={readerMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("Bávaro Norte");
    expect(screen.queryByRole("button", { name: es.catalog.actions.importAction })).toBeNull();

    cleanup();
    renderWithImportRouter(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={mockCatalogApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("Bávaro Norte");
    expect(screen.getByRole("button", { name: es.catalog.actions.importAction })).toBeTruthy();
    await waitFor(() => {
      expect(window.location.search).toBe("");
    });
  });

  it("Point 1, 2, 3, 9: preserves single-column commas, rejects extra non-empty cells, treats mid-cell quotes literally, and keys places by type+name and IATA", () => {
    // Point 1: header with single column must not split commas in later rows
    const singleCol = parseTabularText("Nombre\nHotel Sol, S.A.\nViajes Este, S.R.L.");
    expect(singleCol.ok).toBe(true);
    if (singleCol.ok) {
      expect(singleCol.delimiter).toBeNull();
      expect(singleCol.headers).toEqual(["Nombre"]);
      expect(singleCol.rows).toEqual([
        { lineNumber: 2, cells: ["Hotel Sol, S.A."] },
        { lineNumber: 3, cells: ["Viajes Este, S.R.L."] },
      ]);
    }

    // Point 3: mid-cell quotes stay literal characters without causing unclosed_quote
    const midQuotes = parseTabularText('Nombre\tNotas\n"Salón 5"" norte"\tSalón 5" sur');
    expect(midQuotes.ok).toBe(true);
    if (midQuotes.ok) {
      expect(midQuotes.rows[0].cells).toEqual(['Salón 5" norte', 'Salón 5" sur']);
    }

    // Point 2: row with non-empty cells beyond header length is flagged as an error (trailing empty cell allowed)
    const extraColsSheet = prepareCatalogImportRows({
      kind: "zones",
      headers: ["Código", "Nombre"],
      rows: [
        { lineNumber: 2, cells: ["Z-1", "Zona Uno", "sobrante"] },
        { lineNumber: 3, cells: ["Z-2", "Zona Dos", ""] },
      ],
    });
    expect(extraColsSheet.rows[0].initialStatus).toBe("error");
    expect(extraColsSheet.rows[0].errorMessage).toContain("más celdas que columnas");
    expect(extraColsSheet.rows[1].initialStatus).toBe("ready");

    // Point 9: hotel + point_of_interest with same name are valid; repeated airport IATA is duplicate_in_file
    const placesDupSheet = prepareCatalogImportRows({
      kind: "places",
      headers: ["Tipo", "Nombre", "Código IATA"],
      rows: [
        { lineNumber: 2, cells: ["Hotel", "Mirador", ""] },
        { lineNumber: 3, cells: ["Punto de interés", "Mirador", ""] },
        { lineNumber: 4, cells: ["Aeropuerto", "Aeropuerto A", "PUJ"] },
        { lineNumber: 5, cells: ["Aeropuerto", "Aeropuerto B", "PUJ"] },
      ],
    });
    expect(placesDupSheet.rows[0].initialStatus).toBe("ready");
    expect(placesDupSheet.rows[1].initialStatus).toBe("ready");
    expect(placesDupSheet.rows[2].initialStatus).toBe("ready");
    expect(placesDupSheet.rows[3].initialStatus).toBe("duplicate_in_file");
  });

  it("Point 4 & 5: verifies 409 duplicates against existing entity type/fields, marks mismatches Por revisar, includes them in summary/pending TSV, handles check failures & Detener", async () => {
    const placeExisting: CatalogPlace = {
      id: "pppppppp-pppp-4ppp-8ppp-ppppppppppp1",
      type: "airport",
      name: "Aeropuerto Internacional de Punta Cana",
      iata_code: "PUJ",
      aliases: [],
      access_instructions: null,
      active: true,
      revision: 1,
      zone_assignments: [],
    };
    const mockCatalogApi: CatalogApi = {
      listZones: vi.fn(),
      getZone: vi
        .fn()
        .mockResolvedValueOnce({ ...zoneActive, code: "PUJ-NORTE", name: "Bávaro Norte" }) // exact match
        .mockResolvedValueOnce({ ...zoneActive, code: "PUJ-NORTE", name: "Otro Nombre" }) // code collision
        .mockRejectedValueOnce(new ApiRequestError(500, "internal_error", "Fallo al leer")), // check error
      createZone: vi.fn(),
      reviseZone: vi.fn(),
      getZoneHistory: vi.fn(),
      listPlaces: vi.fn(),
      getPlace: vi.fn().mockResolvedValueOnce(placeExisting),
      createPlace: vi.fn(),
      revisePlace: vi.fn(),
      getPlaceHistory: vi.fn(),
    };
    const mockPartiesApi: PartiesApi = {
      listAgencies: vi
        .fn()
        .mockResolvedValueOnce({ data: [], page: 1, has_more: false }) // exists only in AureusERP (e.g. supplier)
        .mockResolvedValueOnce({
          data: [
            {
              id: "ag-1",
              partner_id: 99,
              active: true,
              revision: 1,
              reference_policy: "optional",
              name: "Viajes Caribe",
              email: null,
              phone: null,
              tax_id: null,
              partner_version: "1",
              partner_status: "available",
              available: true,
            },
          ],
          page: 1,
          has_more: false,
        }),
      getAgency: vi.fn(),
      createAgency: vi.fn(),
      reviseAgency: vi.fn(),
      getAgencyHistory: vi.fn(),
      listContacts: vi.fn(),
      getContact: vi.fn(),
      createContact: vi.fn(),
      reviseContact: vi.fn(),
      getContactHistory: vi.fn(),
      listSuppliers: vi.fn(),
      getSupplier: vi.fn(),
      createSupplier: vi.fn(),
      reviseSupplier: vi.fn(),
      getSupplierHistory: vi.fn(),
    };

    // Places 409 check: same IATA with different name -> Por revisar naming the existing airport
    const placeVerifier = createPlaceDuplicateVerifier(mockCatalogApi, adminMembership);
    const placeReview = await placeVerifier(
      {
        expected_revision: 0,
        type: "airport",
        name: "Nuevo Aeropuerto",
        iata_code: "PUJ",
        aliases: [],
        access_instructions: null,
        active: true,
      },
      new ApiRequestError(409, "catalog_duplicate", "Duplicado", {
        existingId: placeExisting.id,
        uncertain: false,
      }),
      new AbortController().signal,
    );
    expect(placeReview.outcome).toBe("needs_review");
    if (placeReview.outcome === "needs_review") {
      expect(placeReview.reason).toContain("Aeropuerto Internacional de Punta Cana");
      expect(placeReview.reason).toContain("PUJ");
    }

    // Agencies 409 check: supplier-only or RNC collision -> Por revisar (not auto-linked)
    const agencyVerifier = createAgencyDuplicateVerifier(mockPartiesApi, adminMembership);
    const agencyNeedsReview = await agencyVerifier(
      {
        expected_revision: 0,
        active: true,
        reference_policy: "optional",
        partner: { name: "Proveedor Y Agencia", tax_id: "101202303", email: null, phone: null },
      },
      new ApiRequestError(409, "party_duplicate", "Existe", {
        existingPartnerId: 42,
        uncertain: false,
      }),
      new AbortController().signal,
    );
    expect(agencyNeedsReview.outcome).toBe("needs_review");
    if (agencyNeedsReview.outcome === "needs_review") {
      expect(agencyNeedsReview.reason).toContain("Usar el registro existente");
    }

    const agencyAlreadyHere = await agencyVerifier(
      {
        expected_revision: 0,
        active: true,
        reference_policy: "optional",
        partner: { name: "Viajes Caribe", tax_id: null, email: null, phone: null },
      },
      new ApiRequestError(409, "party_duplicate", "Existe", {
        existingPartnerId: 99,
        uncertain: false,
      }),
      new AbortController().signal,
    );
    expect(agencyAlreadyHere).toEqual({ outcome: "existing" });

    // Panel UI + pending TSV + check error + Detener during verification
    let copiedText = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi.fn(async (text: string) => {
          copiedText = text;
        }),
      },
      configurable: true,
    });

    const executeZone409 = vi.fn().mockRejectedValue(
      new ApiRequestError(409, "catalog_duplicate", "Duplicado", {
        existingId: zoneActive.id,
        uncertain: false,
      }),
    );

    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeZone409}
          verifyDuplicate={createZoneDuplicateVerifier(mockCatalogApi, adminMembership)}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nPUJ-NORTE\tBávaro Norte\nZ-COL\tNombre Distinto\nZ-ERR\tFalla Check",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(3) }));

    expect(await screen.findByText(es.catalog.import.summary.existing(1))).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.needsReview(2))).toBeTruthy();
    expect(screen.getByText(/Choca con la zona existente "PUJ-NORTE · Otro Nombre"/)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.copyPending }));
    expect(copiedText).toContain("Z-COL\tNombre Distinto");
    expect(copiedText).toContain("Z-ERR\tFalla Check");
    expect(copiedText).not.toContain("Bávaro Norte\tYa existía");

    // Verify Detener aborts in-flight duplicate check and leaves remaining rows stopped
    cleanup();
    let resolveSlowVerify!: () => void;
    const slowVerify = vi.fn(
      () =>
        new Promise<{ outcome: "existing" }>((resolve) => {
          resolveSlowVerify = () => resolve({ outcome: "existing" });
        }),
    );
    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeZone409}
          verifyDuplicate={slowVerify}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tUno\nZ-2\tDos",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(2) }));
    await waitFor(() => expect(slowVerify).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.stopImport }));
    resolveSlowVerify();

    expect(await screen.findByText(es.catalog.import.stoppedNotice)).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.needsReview(1))).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.stopped(1))).toBeTruthy();
  });

  it("Point 7 & 10: stops cleanly on 5th 429 leaving row resumable, and invalidates list once on finish/stop", async () => {
    const onAnyCreated = vi.fn();
    let attempts = 0;
    const executeRateLimit = vi.fn(async (payload: { code: string }) => {
      if (payload.code === "Z-1") return { id: "1" };
      attempts += 1;
      throw new ApiRequestError(429, "too_many_attempts", "Lento", {
        retryAfterMs: 1,
        uncertain: false,
      });
    });

    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeRateLimit}
          onAnyCreated={onAnyCreated}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tUno\nZ-2\tDos\nZ-3\tTres",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(3) }));

    expect(await screen.findByText(es.catalog.import.rateLimitHaltedNotice)).toBeTruthy();
    // 1 initial + 4 retries = 5 attempts on Z-2; Z-3 never started
    expect(attempts).toBe(5);
    expect(screen.getAllByText(es.catalog.import.rowStatuses.stopped)).toHaveLength(2);
    expect(screen.getByRole("button", { name: es.catalog.import.runImport(2) })).toBeTruthy();

    // Point 10: onAnyCreated called only once across batch finish/stop (not per created row)
    expect(onAnyCreated).toHaveBeenCalledTimes(1);

    cleanup();
    const onCreatedBatch = vi.fn();
    const executeBatch = vi.fn().mockResolvedValue({ id: "ok" });
    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="zones"
          executeCreate={executeBatch}
          onAnyCreated={onCreatedBatch}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Código\tNombre\nZ-1\tUno\nZ-2\tDos\nZ-3\tTres",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(3) }));
    await screen.findByText(es.catalog.import.summary.created(3));
    expect(onCreatedBatch).toHaveBeenCalledTimes(1);
  });

  it("Point 8, 11, 12, 13: waits and recalculates when zone directory loads, blocks error/truncated, accepts only CSV, copies pending with 0 valid rows, and hints today zone", async () => {
    const noopCreate = vi.fn();
    const onRetry = vi.fn();

    // Point 8 + Point 13: places preview waits during loading and recalculates once ready
    const view = render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="places"
          zoneDirectoryState={{ zones: [], status: "loading", truncated: false, onRetry }}
          executeCreate={noopCreate}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    // Point 13: zone-from-today hint alongside expected columns
    expect(screen.getByText(/Si indicas una zona, se asignará vigente desde hoy/)).toBeTruthy();

    // Point 11: accept=".csv,text/csv" only and reject .txt upload
    const fileInput = screen.getByLabelText(es.catalog.import.fileLabel) as HTMLInputElement;
    expect(fileInput.getAttribute("accept")).toBe(".csv,text/csv");

    await userEvent.type(
      screen.getByLabelText(es.catalog.import.pasteLabel),
      "Tipo\tNombre\tZona\nHotel\tHotel Palma\tPUJ-NORTE",
    );
    expect(screen.getByText(es.catalog.import.zonesWaitingNotice)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: es.catalog.import.runImport(0) }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    // Directory arrives -> preview automatically recalculates to ready!
    view.rerender(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="places"
          zoneDirectoryState={{ zones: [zoneActive], status: "ready", truncated: false, onRetry }}
          executeCreate={noopCreate}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    expect(await screen.findByText(es.catalog.import.summary.ready(1))).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: es.catalog.import.runImport(1) }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    // Error state blocks zone rows cleanly with retry (never false "Zona activa no encontrada")
    view.rerender(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="places"
          zoneDirectoryState={{ zones: [], status: "error", truncated: false, onRetry }}
          executeCreate={noopCreate}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    expect(await screen.findByText(es.catalog.import.zonesErrorNotice)).toBeTruthy();
    expect(screen.queryByText(/Zona activa no encontrada/)).toBeNull();
    // Point 12: 0 valid rows before any import -> Copiar filas pendientes is visible!
    expect(screen.getByRole("button", { name: es.catalog.import.copyPending })).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.import.retryZonesDirectory }),
    );
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Truncated directory also blocks zone rows with clear notice
    view.rerender(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="places"
          zoneDirectoryState={{ zones: [zoneActive], status: "ready", truncated: true, onRetry }}
          executeCreate={noopCreate}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );
    expect(await screen.findByText(es.catalog.import.zonesTruncatedNotice)).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.ready(0))).toBeTruthy();

    // Point 11: upload .txt explicitly refused (bypassing accept via userEvent applyOptions)
    const txtFile = new File(["Código\tNombre\nZ1\tUno"], "excel.txt", { type: "text/plain" });
    await userEvent.upload(fileInput, txtFile, { applyAccept: false });
    expect(await screen.findByText(es.catalog.import.parseErrors.invalid_file_type)).toBeTruthy();
    expect(decodeTabularBytes(new Uint8Array([0xff, 0xfe, 0x41, 0x00])).utf16Unsupported).toBe(
      true,
    );
  });
});

describe("Agency contacts import: schema, exact agency matching, duplicate verification, 500 rows & permissions", () => {
  const agencyBavaro: PartyAgencyRead = {
    id: "ag-bavaro-1",
    partner_id: 201,
    active: true,
    revision: 1,
    reference_policy: "optional",
    name: "Agencia Bávaro S.R.L.",
    tax_id: "101-202-303",
    email: null,
    phone: null,
    partner_version: "v1",
    partner_status: "available",
    available: true,
  };

  const agencyDupA: PartyAgencyRead = {
    id: "ag-dup-a",
    partner_id: 202,
    active: true,
    revision: 1,
    reference_policy: "optional",
    name: "Viajes Sol",
    tax_id: "130-11111-1",
    email: null,
    phone: null,
    partner_version: "v1",
    partner_status: "available",
    available: true,
  };

  const agencyDupB: PartyAgencyRead = {
    id: "ag-dup-b",
    partner_id: 203,
    active: true,
    revision: 1,
    reference_policy: "required",
    name: "Viajes Sol",
    tax_id: "130-22222-2",
    email: null,
    phone: null,
    partner_version: "v1",
    partner_status: "available",
    available: true,
  };

  const agencyInactive: PartyAgencyRead = {
    id: "ag-inactive",
    partner_id: 204,
    active: false,
    revision: 2,
    reference_policy: "unused",
    name: "Agencia Inactiva",
    tax_id: "130-99999-9",
    email: null,
    phone: null,
    partner_version: "v1",
    partner_status: "available",
    available: false,
  };

  const agencyArchived: PartyAgencyRead = {
    id: "ag-archived",
    partner_id: 205,
    active: true,
    revision: 1,
    reference_policy: "optional",
    name: "Agencia Archivada",
    tax_id: "130-88888-8",
    email: null,
    phone: null,
    partner_version: null,
    partner_status: "archived",
    available: false,
  };

  const directory = [agencyBavaro, agencyDupA, agencyDupB, agencyInactive, agencyArchived];

  it("validates headers, exact agency matching without fuzzy fallback, contact fields, and per-agency in-file duplicates", () => {
    expect(getCanonicalHeadersText("contacts")).toBe(
      "Agencia\tRNC de la agencia\tNombre\tCorreo\tTeléfono",
    );

    // Missing both agency columns is rejected
    const missingAgencyHeader = prepareCatalogImportRows({
      kind: "contacts",
      headers: ["Nombre", "Correo"],
      rows: [{ lineNumber: 2, cells: ["Ana", "ana@example.invalid"] }],
      agencies: directory,
    });
    expect(missingAgencyHeader.missingColumnsError).toContain("Agencia o RNC de la agencia");

    // Only RNC header (without Agencia header) is accepted
    const rncOnlySheet = prepareCatalogImportRows({
      kind: "contacts",
      headers: ["RNC de la agencia", "Nombre", "Correo", "Teléfono"],
      rows: [
        {
          lineNumber: 2,
          cells: ["101202303", "María José Peña", "maria@example.invalid", "809-555-0199"],
        },
      ],
      agencies: directory,
    });
    expect(rncOnlySheet.missingColumnsError).toBeUndefined();
    expect(rncOnlySheet.rows[0]).toMatchObject({
      initialStatus: "ready",
      payload: {
        agencyId: agencyBavaro.id,
        body: {
          expected_revision: 0,
          active: true,
          partner: {
            name: "María José Peña",
            email: "maria@example.invalid",
            phone: "809-555-0199",
          },
        },
      },
    });

    // Full rules: exact accents/case match, never fuzzy, repeated name disambiguated by RNC,
    // mismatch rejected, inactive/archived rejected, contact validations & per-agency duplicates
    const sheet = prepareCatalogImportRows({
      kind: "contacts",
      headers: ["Agencia", "RNC de la agencia", "Nombre", "Correo", "Teléfono"],
      rows: [
        // 2: Accent/case normalized exact match to Agencia Bávaro S.R.L.
        {
          lineNumber: 2,
          cells: ["agencia bavaro s.r.l.", "", "Carlos Núñez", "carlos@example.invalid", ""],
        },
        // 3: Partial / fuzzy name MUST NOT match "Agencia Bávaro S.R.L."
        { lineNumber: 3, cells: ["Agencia Bávaro", "", "Luis Pérez", "", ""] },
        // 4: Ambiguous name without RNC -> asks for RNC
        { lineNumber: 4, cells: ["Viajes Sol", "", "Sofía Méndez", "", ""] },
        // 5: Ambiguous name WITH RNC -> resolves exact agency B
        { lineNumber: 5, cells: ["Viajes Sol", "130222222", "Sofía Méndez", "", ""] },
        // 6: Same contact name in agency A -> valid (distinct agency!)
        { lineNumber: 6, cells: ["Viajes Sol", "130-11111-1", "Sofía Méndez", "", ""] },
        // 7: Repeated contact name (accent-insensitive) in SAME agency A -> duplicate_in_file
        { lineNumber: 7, cells: ["Viajes Sol", "130-11111-1", "sofia mendez", "", ""] },
        // 8: Name and RNC pointing to DIFFERENT agencies -> mismatch error
        { lineNumber: 8, cells: ["Agencia Bávaro S.R.L.", "130-11111-1", "Pedro Gómez", "", ""] },
        // 9: Inactive agency -> error
        { lineNumber: 9, cells: ["Agencia Inactiva", "", "Laura Díaz", "", ""] },
        // 10: Archived/unavailable agency -> error
        { lineNumber: 10, cells: ["", "130-88888-8", "Elena Cruz", "", ""] },
        // 11: Missing both agency values in row -> error
        { lineNumber: 11, cells: ["", "", "Sin Agencia", "", ""] },
        // 12: Invalid email -> same validation as ContactEditorForm
        { lineNumber: 12, cells: ["Agencia Bávaro S.R.L.", "", "Correo Malo", "no-valido", ""] },
        // 13: Invalid phone -> same validation as ContactEditorForm
        { lineNumber: 13, cells: ["Agencia Bávaro S.R.L.", "", "Teléfono Malo", "", "abc!@#"] },
        // 14: Missing contact name -> required
        { lineNumber: 14, cells: ["Agencia Bávaro S.R.L.", "", "   ", "", ""] },
      ],
      agencies: directory,
    });

    expect(sheet.rows[0].initialStatus).toBe("ready");
    expect(sheet.rows[0].payload?.agencyId).toBe(agencyBavaro.id);

    expect(sheet.rows[1].initialStatus).toBe("error");
    expect(sheet.rows[1].errorMessage).toBe(
      es.catalog.import.validation.contactAgencyNotFound("Agencia Bávaro"),
    );

    expect(sheet.rows[2].initialStatus).toBe("error");
    expect(sheet.rows[2].errorMessage).toBe(
      es.catalog.import.validation.contactAgencyAmbiguousName("Viajes Sol"),
    );

    expect(sheet.rows[3].initialStatus).toBe("ready");
    expect(sheet.rows[3].payload?.agencyId).toBe(agencyDupB.id);

    expect(sheet.rows[4].initialStatus).toBe("ready");
    expect(sheet.rows[4].payload?.agencyId).toBe(agencyDupA.id);

    expect(sheet.rows[5].initialStatus).toBe("duplicate_in_file");
    expect(sheet.rows[5].errorMessage).toBe(es.catalog.import.duplicateInFileReason(6));

    expect(sheet.rows[6].initialStatus).toBe("error");
    expect(sheet.rows[6].errorMessage).toBe(
      es.catalog.import.validation.contactAgencyMismatch("Agencia Bávaro S.R.L.", "130-11111-1"),
    );

    expect(sheet.rows[7].initialStatus).toBe("error");
    expect(sheet.rows[7].errorMessage).toBe(
      es.catalog.import.validation.contactAgencyInactive("Agencia Inactiva"),
    );

    expect(sheet.rows[8].initialStatus).toBe("error");
    expect(sheet.rows[8].errorMessage).toBe(
      es.catalog.import.validation.contactAgencyInactive("Agencia Archivada"),
    );

    expect(sheet.rows[9].initialStatus).toBe("error");
    expect(sheet.rows[9].errorMessage).toBe(es.catalog.import.validation.contactAgencyRequired);

    expect(sheet.rows[10].initialStatus).toBe("error");
    expect(sheet.rows[10].errorMessage).toBe(es.catalog.parties.emailInvalid);

    expect(sheet.rows[11].initialStatus).toBe("error");
    expect(sheet.rows[11].errorMessage).toBe(es.catalog.parties.phoneInvalid);

    expect(sheet.rows[12].initialStatus).toBe("error");
    expect(sheet.rows[12].errorMessage).toBe(es.catalog.parties.nameRequired);
  });

  it("verifies 409 duplicates on the target agency and imports 500 rows with mid-run failure & idempotent retry", async () => {
    const mockPartiesApi: PartiesApi = {
      listAgencies: vi.fn(),
      getAgency: vi.fn(),
      createAgency: vi.fn(),
      reviseAgency: vi.fn(),
      getAgencyHistory: vi.fn(),
      listContacts: vi
        .fn()
        .mockResolvedValueOnce({
          data: [
            {
              id: "c-existing-1",
              partner_id: 501,
              active: true,
              revision: 1,
              agency_id: agencyBavaro.id,
              name: "Ana Sofía León",
              email: "ana@example.invalid",
              phone: null,
              partner_version: "v1",
              partner_status: "available",
              available: true,
            },
          ],
          page: 1,
          has_more: false,
        })
        .mockResolvedValueOnce({ data: [], page: 1, has_more: false }),
      getContact: vi.fn(),
      createContact: vi.fn(),
      reviseContact: vi.fn(),
      getContactHistory: vi.fn(),
      listSuppliers: vi.fn(),
      getSupplier: vi.fn(),
      createSupplier: vi.fn(),
      reviseSupplier: vi.fn(),
      getSupplierHistory: vi.fn(),
    };

    const verifier = createContactDuplicateVerifier(mockPartiesApi, adminMembership);
    const existingOutcome = await verifier(
      {
        agencyId: agencyBavaro.id,
        agencyName: "Agencia Bávaro S.R.L.",
        body: {
          expected_revision: 0,
          active: true,
          partner: { name: "ana sofia leon", email: null, phone: null },
        },
      },
      new ApiRequestError(409, "party_duplicate", "Duplicado", {
        existingPartnerId: 501,
        uncertain: false,
      }),
      new AbortController().signal,
    );
    expect(existingOutcome).toEqual({ outcome: "existing" });
    expect(mockPartiesApi.listContacts).toHaveBeenCalledWith(
      adminMembership,
      agencyBavaro.id,
      { q: "ana sofia leon", page: 1 },
      expect.any(AbortSignal),
    );

    const reviewOutcome = await verifier(
      {
        agencyId: agencyBavaro.id,
        agencyName: "Agencia Bávaro S.R.L.",
        body: {
          expected_revision: 0,
          active: true,
          partner: { name: "Contacto Archivado", email: null, phone: null },
        },
      },
      new ApiRequestError(409, "party_duplicate", "Duplicado", {
        existingPartnerId: 502,
        uncertain: false,
      }),
      new AbortController().signal,
    );
    expect(reviewOutcome.outcome).toBe("needs_review");
    if (reviewOutcome.outcome === "needs_review") {
      expect(reviewOutcome.reason).toContain("Agencia Bávaro S.R.L.");
    }

    // 500-row import with mid-run 503 failure at row 250 + idempotent retry preserving operationId
    const seenOps = new Map<string, string>();
    const createdContacts = new Set<string>();
    let failRow250 = true;
    const executeCreate = vi.fn(
      async (
        payload: {
          agencyId: string;
          agencyName: string;
          body: { partner: { name: string } };
        },
        operationId: string,
      ) => {
        const contactName = payload.body.partner.name;
        if (contactName === "Contacto Ñoño 250" && failRow250) {
          const prevOp = seenOps.get(contactName);
          if (prevOp) expect(prevOp).toBe(operationId);
          seenOps.set(contactName, operationId);
          throw new ApiRequestError(503, "unavailable", "Fallo temporal", { uncertain: true });
        }
        if (contactName === "Contacto Ñoño 250") {
          expect(seenOps.get(contactName)).toBe(operationId);
        }
        createdContacts.add(`${payload.agencyId}::${contactName}`);
        return { id: operationId, partner_id: 900, active: true, revision: 1 };
      },
    );

    render(
      <UnsavedChangesProvider>
        <CatalogImportPanel
          kind="contacts"
          agencyDirectoryState={{ agencies: directory, status: "ready", truncated: false }}
          executeCreate={executeCreate}
          verifyDuplicate={verifier}
          onAnyCreated={() => {}}
          onRequestClose={() => {}}
        />
      </UnsavedChangesProvider>,
    );

    const lines = ["Agencia\tRNC de la agencia\tNombre\tCorreo\tTeléfono"];
    for (let i = 1; i <= 500; i += 1) {
      if (i % 2 === 0) {
        lines.push(`Agencia Bávaro S.R.L.\t\tContacto Ñoño ${i}\tc${i}@example.invalid\t`);
      } else {
        lines.push(
          `Viajes Sol\t130-11111-1\tContacto Ñoño ${i}\t\t809-555-${String(i).padStart(4, "0")}`,
        );
      }
    }

    fireEvent.change(screen.getByLabelText(es.catalog.import.pasteLabel), {
      target: { value: lines.join("\n") },
    });

    expect(screen.getByText(es.catalog.import.summary.total(500))).toBeTruthy();
    expect(screen.getByText(es.catalog.import.summary.ready(500))).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.runImport(500) }));

    await screen.findByText(es.catalog.import.summary.created(499), {}, { timeout: 10000 });
    expect(screen.getByText(es.catalog.import.summary.unconfirmed(1))).toBeTruthy();

    failRow250 = false;
    await userEvent.click(screen.getByRole("button", { name: es.catalog.import.retryRow }));

    await screen.findByText(es.catalog.import.summary.created(500));
    expect(createdContacts.size).toBe(500);
    // 499 succeeded on 1st call + row 250 ran 2 auto attempts + 1 manual retry = 502 calls total
    expect(executeCreate).toHaveBeenCalledTimes(502);
  });

  it("enforces configuration.manage permission in AgenciesSection and recalculates when directory loads", async () => {
    const listAgencies = vi
      .fn()
      .mockResolvedValue({ data: [agencyBavaro], page: 1, has_more: false });
    const mockPartiesApi: PartiesApi = {
      listAgencies,
      getAgency: vi.fn(),
      createAgency: vi.fn(),
      reviseAgency: vi.fn(),
      getAgencyHistory: vi.fn(),
      listContacts: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
      getContact: vi.fn(),
      createContact: vi.fn(),
      reviseContact: vi.fn(),
      getContactHistory: vi.fn(),
      listSuppliers: vi.fn(),
      getSupplier: vi.fn(),
      createSupplier: vi.fn(),
      reviseSupplier: vi.fn(),
      getSupplierHistory: vi.fn(),
    };

    // Read-only membership hides Importar contactos
    renderWithImportRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={mockPartiesApi}
        membership={readerMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("Agencia Bávaro S.R.L.");
    expect(
      screen.queryByRole("button", { name: es.catalog.actions.importContactsAction }),
    ).toBeNull();

    // Admin sees Importar contactos, opens ContactsPanel without import button, and opens contacts import in AgenciesSection
    cleanup();
    renderWithImportRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={mockPartiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("Agencia Bávaro S.R.L.");

    // Open individual agency ContactsPanel -> must NOT have Importar contactos
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.contacts }));
    await screen.findByText(es.catalog.contacts.sectionTitle("Agencia Bávaro S.R.L."));
    expect(
      screen.queryByRole("button", { name: es.catalog.actions.importContactsAction }),
    ).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.backToAgencies }));
    await screen.findByText("Agencia Bávaro S.R.L.");

    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.actions.importContactsAction }),
    );
    expect(
      screen.getByRole("heading", {
        name: es.catalog.import.heading(es.catalog.import.kinds.contacts),
      }),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText(es.catalog.import.pasteLabel), {
      target: {
        value: "Agencia\tNombre\nAgencia Bávaro S.R.L.\tSofía Peña",
      },
    });
    expect(await screen.findByText(es.catalog.import.summary.ready(1))).toBeTruthy();
  });
});
