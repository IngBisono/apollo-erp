// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogApi, CatalogZone } from "../src/api/catalog-api";
import type { Membership } from "../src/api/identity-response";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { CatalogImportPanel } from "../src/features/catalog/import/CatalogImportPanel";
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
          onDirtyChange={() => {}}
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
          onDirtyChange={() => {}}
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
          onDirtyChange={() => {}}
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
          onDirtyChange={() => {}}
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
});
