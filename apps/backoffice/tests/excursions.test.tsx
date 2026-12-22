// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogApi, CatalogPlace } from "../src/api/catalog-api";
import type {
  Excursion,
  ExcursionAvailability,
  ExcursionPickup,
  ExcursionsApi,
} from "../src/api/excursions-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartySupplierRead } from "../src/api/parties-api";
import { hasCatalogTabAccess } from "../src/app/navigation";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { ExcursionsSection } from "../src/features/catalog/ExcursionsSection";
import {
  detectOverlappingSeasons,
  formatActiveShiftsSummary,
  formatDurationSummary,
  formatExcursionSeasonRange,
  formatRestrictionsSummary,
  formatUnavailabilityReason,
  formatWeekdaysCompact,
  isValidRdDate,
  parseDurationInputs,
  resolvePickupPriority,
  splitDurationMinutes,
} from "../src/features/catalog/excursions-helpers";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  parseCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../src/lib/url-filters";

afterEach(cleanup);

const adminMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const reservationsReaderMembership: Membership = {
  id: "42345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const salesReaderMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Equipo Comercial",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: 7 },
};

const inventoryMembership: Membership = {
  id: "32345678-1234-1234-1234-123456789abc",
  profile: "operations",
  label: "Solo Inventario",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["inventory.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const supplierSaonaId = "99999999-9999-4999-8999-999999999901";
const hotelBavaroId = "11111111-1111-4111-8111-111111111111";
const hotelCapCanaId = "11111111-1111-4111-8111-111111111112";
const shiftMorningId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const shiftAfternoonId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const excursionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const pickupId = "pppppppp-pppp-4ppp-8ppp-ppppppppppp1".replace(/p/g, "f");

const hotelBavaro: CatalogPlace = {
  id: hotelBavaroId,
  name: "Hotel Barceló Bávaro",
  active: true,
  type: "lodging",
  iata_code: null,
  aliases: [],
  access_instructions: "Lobby principal",
  revision: 1,
  zone_assignments: [],
};

const hotelCapCana: CatalogPlace = {
  id: hotelCapCanaId,
  name: "Hotel Eden Roc Cap Cana",
  active: true,
  type: "lodging",
  iata_code: null,
  aliases: [],
  access_instructions: null,
  revision: 1,
  zone_assignments: [],
};

const excursionSupplier: PartySupplierRead = {
  id: supplierSaonaId,
  partner_id: 401,
  active: true,
  revision: 1,
  services: ["excursion"],
  name: "Catamarán Saona VIP",
  email: "ops@saona.do",
  phone: "809-555-0101",
  tax_id: "131000011",
  partner_version: "1",
  partner_status: "available",
  available: true,
};

const fullExcursionWithSuppliers: Excursion = {
  id: excursionId,
  name: "Isla Saona Clásica",
  description: "Paseo en catamarán con almuerzo incluido.",
  active: true,
  duration_minutes: 480,
  transport_included: true,
  children_allowed: true,
  infants_allowed: false,
  min_passengers: 2,
  max_passengers: 40,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  seasons: [{ starts_on: "2026-01-01", ends_on: "2026-12-31" }],
  closed_dates: ["2026-12-25"],
  shifts: [
    { id: shiftMorningId, name: "Mañana", departure_time: "08:00", active: true },
    { id: shiftAfternoonId, name: "Tarde", departure_time: "13:30", active: true },
  ],
  revision: 3,
  supplier_ids: [supplierSaonaId],
  suppliers: [{ id: supplierSaonaId, name: "Catamarán Saona VIP" }],
};

const restrictedExcursionNoSuppliers: Excursion = {
  id: excursionId,
  name: "Isla Saona Clásica",
  description: "Paseo en catamarán con almuerzo incluido.",
  active: true,
  duration_minutes: 480,
  transport_included: true,
  children_allowed: true,
  infants_allowed: false,
  min_passengers: 2,
  max_passengers: 40,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  seasons: [{ starts_on: "2026-01-01", ends_on: "2026-12-31" }],
  closed_dates: ["2026-12-25"],
  shifts: [
    { id: shiftMorningId, name: "Mañana", departure_time: "08:00", active: true },
    { id: shiftAfternoonId, name: "Tarde", departure_time: "13:30", active: true },
  ],
  revision: 3,
};

const samplePickupWithSupplier: ExcursionPickup = {
  id: pickupId,
  excursion_id: excursionId,
  place_id: hotelBavaroId,
  place_name: hotelBavaro.name,
  shift_id: shiftMorningId,
  shift_name: "Mañana",
  shift_departure_time: "08:00",
  pickup_time: "07:15",
  location: "Lobby principal",
  instructions: "Estar 10 minutos antes.",
  active: true,
  revision: 2,
  supplier_id: supplierSaonaId,
  supplier_name: "Catamarán Saona VIP",
};

const samplePickupNoSupplier: ExcursionPickup = {
  id: pickupId,
  excursion_id: excursionId,
  place_id: hotelBavaroId,
  place_name: hotelBavaro.name,
  shift_id: shiftMorningId,
  shift_name: "Mañana",
  shift_departure_time: "08:00",
  pickup_time: "07:15",
  location: "Lobby principal",
  instructions: "Estar 10 minutos antes.",
  active: true,
  revision: 2,
};

function makeMockApis(options?: {
  excursions?: Partial<ExcursionsApi>;
  catalog?: Partial<CatalogApi>;
  parties?: Partial<PartiesApi>;
}) {
  const excursionsApi: ExcursionsApi = {
    listExcursions: vi.fn().mockResolvedValue({
      data: [fullExcursionWithSuppliers],
      page: 1,
      has_more: false,
    }),
    getExcursion: vi.fn().mockResolvedValue(fullExcursionWithSuppliers),
    createExcursion: vi.fn().mockResolvedValue(fullExcursionWithSuppliers),
    reviseExcursion: vi.fn().mockResolvedValue({
      ...fullExcursionWithSuppliers,
      revision: 4,
    }),
    getExcursionHistory: vi.fn().mockResolvedValue({
      data: [
        {
          operation_id: "11111111-1111-4111-8111-111111111191",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity_id: excursionId,
          before: null,
          after: fullExcursionWithSuppliers,
          occurred_at: "2026-12-17T10:00:00Z",
        },
      ],
      page: 1,
      has_more: false,
    }),
    checkAvailability: vi.fn().mockResolvedValue({
      excursion_id: excursionId,
      date: "2026-12-20",
      available: true,
      reasons: [],
      shifts: [{ id: shiftMorningId, name: "Mañana", departure_time: "08:00" }],
    } satisfies ExcursionAvailability),
    resolvePickup: vi.fn().mockResolvedValue(samplePickupWithSupplier),
    listPickups: vi.fn().mockResolvedValue({
      data: [samplePickupWithSupplier],
      page: 1,
      has_more: false,
    }),
    getPickup: vi.fn().mockResolvedValue(samplePickupWithSupplier),
    createPickup: vi.fn().mockResolvedValue(samplePickupWithSupplier),
    revisePickup: vi.fn().mockResolvedValue({ ...samplePickupWithSupplier, revision: 3 }),
    getPickupHistory: vi.fn().mockResolvedValue({
      data: [
        {
          operation_id: "22222222-2222-4222-8222-222222222291",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity_id: pickupId,
          before: null,
          after: samplePickupWithSupplier,
          occurred_at: "2026-12-17T11:00:00Z",
        },
      ],
      page: 1,
      has_more: false,
    }),
    ...options?.excursions,
  };

  const catalogApi: CatalogApi = {
    listZones: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getZone: vi.fn(),
    createZone: vi.fn(),
    reviseZone: vi.fn(),
    getZoneHistory: vi.fn(),
    listPlaces: vi.fn().mockResolvedValue({
      data: [hotelBavaro, hotelCapCana],
      page: 1,
      has_more: false,
    }),
    getPlace: vi.fn(),
    createPlace: vi.fn(),
    revisePlace: vi.fn(),
    getPlaceHistory: vi.fn(),
    ...options?.catalog,
  } as unknown as CatalogApi;

  const partiesApi: PartiesApi = {
    listSuppliers: vi.fn().mockResolvedValue({
      data: [excursionSupplier],
      page: 1,
      has_more: false,
    }),
    ...options?.parties,
  } as unknown as PartiesApi;

  return { excursionsApi, catalogApi, partiesApi };
}

function ExcursionsHarness({
  membership,
  initialSearch,
  excursionsApi,
  catalogApi,
  partiesApi,
}: {
  membership: Membership;
  initialSearch: CatalogUrlSearch;
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
}): ReactNode {
  const [search, setSearch] = useState<CatalogUrlSearch>(initialSearch);
  return (
    <ExcursionsSection
      excursionsApi={excursionsApi}
      catalogApi={catalogApi}
      partiesApi={partiesApi}
      membership={membership}
      csrfToken="csrf-token-valid-123"
      search={search}
      onSearchChange={setSearch}
    />
  );
}

function renderExcursions({
  membership = adminMembership,
  initialSearch = { ...defaultCatalogUrlSearch, tab: "excursiones" as const },
  excursionsApi,
  catalogApi,
  partiesApi,
}: {
  membership?: Membership;
  initialSearch?: CatalogUrlSearch;
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
  const catalogRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/catalogo",
    component: () => (
      <ExcursionsHarness
        membership={membership}
        initialSearch={initialSearch}
        excursionsApi={excursionsApi}
        catalogApi={catalogApi}
        partiesApi={partiesApi}
      />
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([catalogRoute]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=excursiones"] }),
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <UnsavedChangesProvider>
        <RouterProvider router={router} />
      </UnsavedChangesProvider>
    </QueryClientProvider>,
  );
}

describe("Excursions domain helpers & routing", () => {
  it("converts duration between hours/minutes and total minutes within 1..10080", () => {
    expect(splitDurationMinutes(null)).toEqual({ hours: "", minutes: "" });
    expect(splitDurationMinutes(90)).toEqual({ hours: "1", minutes: "30" });
    expect(parseDurationInputs("", "")).toEqual({ value: null });
    expect(parseDurationInputs("2", "15")).toEqual({ value: 135 });
    expect(parseDurationInputs("0", "0").error).toBeTruthy();
    expect(parseDurationInputs("168", "1").error).toBeTruthy();
    expect(parseDurationInputs("168", "0")).toEqual({ value: 10080 });
    expect(formatDurationSummary(90)).toBe("1 h 30 min");
  });

  it("formats compact ISO weekdays, active shifts, and restrictions", () => {
    expect(formatWeekdaysCompact([1, 2, 3, 4, 5, 6, 7])).toBe("Lu–Do");
    expect(formatWeekdaysCompact([1, 2, 3, 4, 5])).toBe("Lu–Vi");
    expect(formatWeekdaysCompact([6, 7])).toBe("Sa, Do");
    expect(formatWeekdaysCompact([1, 3, 5])).toBe("Lu, Mi, Vi");

    expect(formatActiveShiftsSummary(fullExcursionWithSuppliers.shifts)).toBe(
      "08:00 · Mañana, 13:30 · Tarde",
    );
    expect(
      formatRestrictionsSummary({
        children_allowed: false,
        infants_allowed: false,
        min_passengers: 2,
        max_passengers: 12,
      }),
    ).toBe("Sin niños · Sin infantes · 2–12 pax");
  });

  it("validates 2000-2099 RD dates, overlapping seasons, pickup priorities, and all unavailability codes", () => {
    expect(isValidRdDate("2000-01-01")).toBe(true);
    expect(isValidRdDate("2099-12-31")).toBe(true);
    expect(isValidRdDate("1999-12-31")).toBe(false);
    expect(isValidRdDate("2100-01-01")).toBe(false);
    expect(isValidRdDate("2026-02-29")).toBe(false);

    expect(formatExcursionSeasonRange("2026-01-01", "2026-08-01")).toBe("1 ene – 31 jul 2026");
    expect(formatExcursionSeasonRange("2026-01-01", null)).toBe("desde 1 ene 2026");
    expect(formatExcursionSeasonRange("2026-12-01", "2027-03-01")).toBe("1 dic 2026 – 28 feb 2027");

    expect(
      detectOverlappingSeasons([
        { starts_on: "2026-01-01", ends_on: "2026-06-30" },
        { starts_on: "2026-07-01", ends_on: "2026-12-31" },
      ]),
    ).toBe(false);
    expect(
      detectOverlappingSeasons([
        { starts_on: "2026-01-01", ends_on: "2026-06-30" },
        { starts_on: "2026-06-30", ends_on: "2026-12-31" },
      ]),
    ).toBe(true);

    expect(resolvePickupPriority(shiftMorningId, supplierSaonaId).label).toBe(
      "Específico de turno y proveedor",
    );
    expect(resolvePickupPriority(null, supplierSaonaId).label).toBe("De proveedor");
    expect(resolvePickupPriority(shiftMorningId, null).label).toBe("De turno");
    expect(resolvePickupPriority(null, null).label).toBe("General");

    expect(formatUnavailabilityReason("no_active_shift")).toContain("turno activo");
    expect(formatUnavailabilityReason("future_reason_x")).toContain("future_reason_x");
  });

  it("parses and serializes excursion_id in CatalogUrlSearch and enforces capability gating", () => {
    const parsed = parseCatalogUrlSearch(`?tab=excursiones&excursion_id=${excursionId}`);
    expect(parsed.tab).toBe("excursiones");
    expect(parsed.excursion_id).toBe(excursionId);
    expect(serializeCatalogUrlSearch(parsed)).toEqual({
      tab: "excursiones",
      excursion_id: excursionId,
    });

    expect(hasCatalogTabAccess(salesReaderMembership, "excursiones")).toBe(true);
    expect(hasCatalogTabAccess(inventoryMembership, "excursiones")).toBe(false);
  });
});

describe("ExcursionsSection UI flows", () => {
  it("hides supplier columns, supplier fields, and write actions when API omits supplier keys and profile lacks write cap", async () => {
    const apis = makeMockApis({
      excursions: {
        listExcursions: vi.fn().mockResolvedValue({
          data: [restrictedExcursionNoSuppliers],
          page: 1,
          has_more: false,
        }),
        getExcursion: vi.fn().mockResolvedValue(restrictedExcursionNoSuppliers),
        listPickups: vi.fn().mockResolvedValue({
          data: [samplePickupNoSupplier],
          page: 1,
          has_more: false,
        }),
        resolvePickup: vi.fn().mockResolvedValue(samplePickupNoSupplier),
      },
    });

    const user = userEvent.setup();
    renderExcursions({ membership: salesReaderMembership, ...apis });

    expect(await screen.findByText("Isla Saona Clásica")).toBeTruthy();
    expect(screen.getByText(/acceso de solo lectura/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.catalog.actions.createExcursion })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Proveedores" })).toBeNull();

    // Open detail view
    await user.click(screen.getByRole("button", { name: "Isla Saona Clásica" }));
    expect(await screen.findByText("Paseo en catamarán con almuerzo incluido.")).toBeTruthy();
    expect(screen.queryByText("Proveedores autorizados")).toBeNull();
    expect(apis.partiesApi.listSuppliers).not.toHaveBeenCalled();

    // Pickups table omits Proveedor column, checker omits Proveedor select & query parameter
    expect(await screen.findByText("Lobby principal")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Proveedor" })).toBeNull();

    const checkerSection = screen.getByRole("region", {
      name: es.catalog.excursions.checker.heading,
    });
    expect(within(checkerSection).queryByLabelText(/Proveedor/i)).toBeNull();
    await within(checkerSection).getByLabelText(es.catalog.excursions.checker.lodgingLabel).focus();
    await user.selectOptions(
      within(checkerSection).getByLabelText(es.catalog.excursions.checker.lodgingLabel),
      hotelBavaroId,
    );
    await user.click(
      within(checkerSection).getByRole("button", {
        name: es.catalog.excursions.checker.checkPickupAction,
      }),
    );

    await waitFor(() => {
      expect(apis.excursionsApi.resolvePickup).toHaveBeenCalledWith(
        salesReaderMembership,
        excursionId,
        { place_id: hotelBavaroId },
      );
    });
  });

  it.each([false, true])(
    "rechecks supplier visibility before editing (visible after reload: %s)",
    async (visible) => {
      const getExcursion = vi
        .fn()
        .mockResolvedValue(visible ? fullExcursionWithSuppliers : restrictedExcursionNoSuppliers);
      const reviseExcursion = vi.fn().mockResolvedValue(fullExcursionWithSuppliers);
      const apis = makeMockApis({
        excursions: {
          listExcursions: vi.fn().mockResolvedValue({
            data: [restrictedExcursionNoSuppliers],
            page: 1,
            has_more: false,
          }),
          getExcursion,
          reviseExcursion,
        },
      });
      const user = userEvent.setup();
      renderExcursions(apis);
      await user.click(await screen.findByRole("button", { name: "Editar" }));
      const editor = await screen.findByRole("region", { name: /Editar excursión/ });
      await user.click(within(editor).getByRole("button", { name: es.catalog.actions.save }));
      await waitFor(() => expect(getExcursion).toHaveBeenCalledTimes(1));
      if (visible) {
        await waitFor(() =>
          expect(reviseExcursion).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            excursionId,
            expect.objectContaining({ supplier_ids: [supplierSaonaId] }),
          ),
        );
      } else {
        expect(
          await screen.findByText(es.catalog.excursions.supplierVisibilityRequired),
        ).toBeTruthy();
        expect(reviseExcursion).not.toHaveBeenCalled();
      }
    },
  );

  it.each([false, true])(
    "guards supplier verification against concurrent edits and retries (new revision: %s)",
    async (newRevision) => {
      const getExcursion = vi.fn().mockResolvedValue({
        ...fullExcursionWithSuppliers,
        revision: restrictedExcursionNoSuppliers.revision + Number(newRevision),
      });
      const reviseExcursion = vi
        .fn()
        .mockRejectedValueOnce(new ApiRequestError(503, "timeout", "Red", { uncertain: true }))
        .mockResolvedValue(fullExcursionWithSuppliers);
      const apis = makeMockApis({
        excursions: {
          listExcursions: vi.fn().mockResolvedValue({
            data: [restrictedExcursionNoSuppliers],
            page: 1,
            has_more: false,
          }),
          getExcursion,
          reviseExcursion,
        },
      });
      const user = userEvent.setup();
      renderExcursions(apis);
      await user.click(await screen.findByRole("button", { name: "Editar" }));
      const editor = await screen.findByRole("region", { name: /Editar excursión/ });
      await user.click(within(editor).getByRole("button", { name: es.catalog.actions.save }));

      if (newRevision) {
        expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
        expect(reviseExcursion).not.toHaveBeenCalled();
      } else {
        await user.click(
          await screen.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
        );
        await waitFor(() => expect(reviseExcursion).toHaveBeenCalledTimes(2));
        expect(reviseExcursion.mock.calls[1][3].operation_id).toBe(
          reviseExcursion.mock.calls[0][3].operation_id,
        );
        expect(getExcursion).toHaveBeenCalledOnce();
      }
    },
  );

  it("manages dynamic season focus + aria-live, overlap warnings, saved shift deactivation, and 409 conflict reload", async () => {
    let conflictOnce = true;
    const apis = makeMockApis({
      excursions: {
        reviseExcursion: vi.fn().mockImplementation(async (_m, _c, _id, payload) => {
          if (conflictOnce) {
            conflictOnce = false;
            throw new ApiRequestError(409, "conflict", "Stale revision", { currentRevision: 4 });
          }
          return { ...fullExcursionWithSuppliers, ...payload, revision: 5 };
        }),
        getExcursion: vi.fn().mockResolvedValue({
          ...fullExcursionWithSuppliers,
          name: "Isla Saona Servidor",
          revision: 4,
        }),
      },
    });

    const user = userEvent.setup();
    renderExcursions({ ...apis });

    expect(await screen.findByText("Isla Saona Clásica")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Editar" }));

    const editorRegion = await screen.findByRole("region", {
      name: /Editar excursión: Isla Saona Clásica/,
    });

    // Add a season row and verify focus moves to the new starts_on input + live announcement
    await user.click(
      within(editorRegion).getByRole("button", { name: es.catalog.excursions.form.addSeason }),
    );
    await waitFor(() => {
      expect(document.activeElement?.id).toContain("-start");
    });
    expect(within(editorRegion).getByText(/Temporada añadida\. Total: 2\./)).toBeTruthy();

    // Enter overlapping dates -> client overlap warning appears
    const startInputs = within(editorRegion).getAllByLabelText(/Desde \(incluido\)/);
    await user.type(startInputs[1], "2026-06-01");
    expect(
      within(editorRegion).getByText(es.catalog.excursions.form.seasonOverlapWarning),
    ).toBeTruthy();

    // Closed dates render formatted
    expect(
      within(editorRegion).getByRole("button", { name: "Quitar fecha cerrada 25 dic 2026" }),
    ).toBeTruthy();

    // Description accepts up to 2000 chars and validates > 2000 only via server/paste without truncating under 2000
    const descInput = within(editorRegion).getByLabelText(
      "Descripción pública",
    ) as HTMLTextAreaElement;
    expect(descInput.maxLength).toBe(2000);

    // Deactivate saved 2nd shift (should NOT delete it from payload, must keep active: false)
    await user.click(within(editorRegion).getByRole("button", { name: "Desactivar turno 2" }));
    expect(
      within(editorRegion).getByText(es.catalog.excursions.form.shiftSavedInactiveBadge),
    ).toBeTruthy();

    // Remove the newly added season cleanly
    await user.click(within(editorRegion).getByRole("button", { name: "Quitar temporada 2" }));

    // Trigger 409 conflict on save -> shows comparison and preserves draft
    await user.clear(within(editorRegion).getByLabelText("Nombre"));
    await user.type(within(editorRegion).getByLabelText("Nombre"), "Mi Borrador");
    await user.click(within(editorRegion).getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(await screen.findByText("Isla Saona Servidor")).toBeTruthy();
    expect((within(editorRegion).getByLabelText("Nombre") as HTMLInputElement).value).toBe(
      "Mi Borrador",
    );

    // Cancel while dirty opens unsaved-changes confirmation dialog (single-hop registration)
    await user.click(
      within(editorRegion).getByRole("button", { name: es.catalog.actions.cancelForm }),
    );
    expect(await screen.findByText(es.patterns.unsavedChanges.title)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: es.patterns.unsavedChanges.cancelStay }));

    // Now reload latest and resubmit with deactivated saved shift intact
    await user.click(screen.getByRole("button", { name: es.patterns.conflict.reloadAction }));
    await waitFor(() => {
      expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe(
        "Isla Saona Servidor",
      );
    });

    await user.click(screen.getByRole("button", { name: "Desactivar turno 2" }));
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => {
      expect(apis.excursionsApi.reviseExcursion).toHaveBeenLastCalledWith(
        adminMembership,
        "csrf-token-valid-123",
        excursionId,
        expect.objectContaining({
          expected_revision: 4,
          shifts: expect.arrayContaining([
            expect.objectContaining({ id: shiftMorningId, active: true }),
            expect.objectContaining({ id: shiftAfternoonId, active: false }),
          ]),
        }),
      );
    });
  });

  it("supports pickup priority indicator, active lodging filter, no_active_shift & null pickup in Comprobador", async () => {
    const apis = makeMockApis({
      excursions: {
        checkAvailability: vi.fn().mockResolvedValue({
          excursion_id: excursionId,
          date: "2026-12-25",
          available: false,
          reasons: ["closed_date", "no_active_shift"],
          shifts: [],
        } satisfies ExcursionAvailability),
        resolvePickup: vi.fn().mockResolvedValue(null),
      },
    });

    const user = userEvent.setup();
    renderExcursions({
      ...apis,
      initialSearch: { ...defaultCatalogUrlSearch, tab: "excursiones", excursion_id: excursionId },
    });

    // Wait for detail & pickups table
    expect(await screen.findByRole("heading", { name: "Isla Saona Clásica" })).toBeTruthy();

    // Test Checker: unavailable with no_active_shift + closed_date, and "Sin punto configurado"
    const checkerRegion = screen.getByRole("region", {
      name: es.catalog.excursions.checker.heading,
    });
    await user.click(
      within(checkerRegion).getByRole("button", {
        name: es.catalog.excursions.checker.checkAvailabilityAction,
      }),
    );
    expect(
      await within(checkerRegion).findByText(es.catalog.excursions.checker.reasons.no_active_shift),
    ).toBeTruthy();
    expect(
      within(checkerRegion).getByText(es.catalog.excursions.checker.reasons.closed_date),
    ).toBeTruthy();

    await user.selectOptions(
      within(checkerRegion).getByLabelText(es.catalog.excursions.checker.lodgingLabel),
      hotelCapCanaId,
    );
    await user.click(
      within(checkerRegion).getByRole("button", {
        name: es.catalog.excursions.checker.checkPickupAction,
      }),
    );
    expect(
      await within(checkerRegion).findByText(es.catalog.excursions.checker.noPickupFound),
    ).toBeTruthy();

    // Open New Pickup form & verify live priority indicator transitions
    const pickupsRegion = screen.getByRole("region", {
      name: es.catalog.excursions.pickups.heading,
    });
    await user.click(
      within(pickupsRegion).getByRole("button", {
        name: es.catalog.excursions.pickups.createAction,
      }),
    );

    const pickupFormRegion = await screen.findByRole("region", {
      name: es.catalog.excursions.pickups.form.createHeading,
    });
    expect(within(pickupFormRegion).getByText("General")).toBeTruthy();

    await user.selectOptions(
      within(pickupFormRegion).getByLabelText(es.catalog.excursions.pickups.form.shiftLabel),
      shiftMorningId,
    );
    expect(within(pickupFormRegion).getByText("De turno")).toBeTruthy();

    await user.selectOptions(
      within(pickupFormRegion).getByLabelText(es.catalog.excursions.pickups.form.supplierLabel),
      supplierSaonaId,
    );
    expect(within(pickupFormRegion).getByText("Específico de turno y proveedor")).toBeTruthy();

    await user.selectOptions(
      within(pickupFormRegion).getByLabelText(es.catalog.excursions.pickups.form.lodgingLabel),
      hotelCapCanaId,
    );
    await user.type(
      within(pickupFormRegion).getByLabelText(es.catalog.excursions.pickups.form.pickupTimeLabel),
      "07:05",
    );
    await user.type(
      within(pickupFormRegion).getByLabelText(es.catalog.excursions.pickups.form.locationLabel),
      "Garita principal",
    );
    await user.click(
      within(pickupFormRegion).getByRole("button", { name: es.catalog.actions.save }),
    );

    await waitFor(() => {
      expect(apis.excursionsApi.createPickup).toHaveBeenCalledWith(
        adminMembership,
        "csrf-token-valid-123",
        excursionId,
        expect.objectContaining({
          expected_revision: 0,
          place_id: hotelCapCanaId,
          shift_id: shiftMorningId,
          supplier_id: supplierSaonaId,
          pickup_time: "07:05",
          location: "Garita principal",
        }),
      );
    });
  });

  it("allows Reservations read-only profile to see and select suppliers in Comprobador while keeping write disabled", async () => {
    const apis = makeMockApis();
    const user = userEvent.setup();
    renderExcursions({
      membership: reservationsReaderMembership,
      initialSearch: { ...defaultCatalogUrlSearch, tab: "excursiones", excursion_id: excursionId },
      ...apis,
    });

    expect(await screen.findByRole("heading", { name: "Isla Saona Clásica" })).toBeTruthy();
    expect(screen.getByText(/acceso de solo lectura/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.catalog.actions.edit })).toBeNull();
    expect(screen.getByText("1 ene – 30 dic 2026")).toBeTruthy();
    expect(screen.getByText("Incluido por el proveedor")).toBeTruthy();

    const checkerRegion = screen.getByRole("region", {
      name: es.catalog.excursions.checker.heading,
    });
    await within(checkerRegion).findByRole("option", { name: hotelBavaro.name });
    await user.selectOptions(
      within(checkerRegion).getByLabelText(es.catalog.excursions.checker.lodgingLabel),
      hotelBavaroId,
    );
    await user.selectOptions(
      within(checkerRegion).getByLabelText(es.catalog.excursions.checker.supplierLabel),
      supplierSaonaId,
    );
    await user.click(
      within(checkerRegion).getByRole("button", {
        name: es.catalog.excursions.checker.checkPickupAction,
      }),
    );

    await waitFor(() => {
      expect(apis.excursionsApi.resolvePickup).toHaveBeenCalledWith(
        reservationsReaderMembership,
        excursionId,
        expect.objectContaining({
          place_id: hotelBavaroId,
          supplier_id: supplierSaonaId,
        }),
      );
    });
  });
});
