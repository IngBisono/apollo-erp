// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogApi, CatalogPlace, CatalogZone } from "../src/api/catalog-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartyAgencyRead } from "../src/api/parties-api";
import type { RatesApi, TransferRate } from "../src/api/rates-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { hasCatalogTabAccess } from "../src/app/navigation";
import { CatalogPage } from "../src/app/pages/CatalogPage";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import {
  exclusiveEndToInclusiveLastDay,
  inclusiveLastDayToExclusiveEnd,
  isValidCalendarDate,
} from "../src/features/catalog/catalog-format";
import {
  findVisibleOverlappingRate,
  formatTransferAmountDisplay,
  formatTransferRateChangeSummary,
  formatTransferValidityWindow,
  normalizeDecimalAmountInput,
  parsePositivePassengerCount,
} from "../src/features/catalog/rates-helpers";
import { TransferRatesSection } from "../src/features/catalog/TransferRatesSection";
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
  revision: 4,
  additional_package: null,
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "sales.view",
    "finance.view",
    "operations.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const reservationsMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const salesMembership: Membership = {
  id: "32345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Ventas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const financeMembership: Membership = {
  id: "42345678-1234-1234-1234-123456789abc",
  profile: "finance",
  label: "Finanzas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["finance.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const operationsMembership: Membership = {
  id: "52345678-1234-1234-1234-123456789abc",
  profile: "operations",
  label: "Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const activeAirport: CatalogPlace = {
  id: "11111111-1111-4111-8111-111111111111",
  type: "airport",
  name: "Aeropuerto Punta Cana",
  iata_code: "PUJ",
  aliases: [],
  access_instructions: null,
  active: true,
  revision: 1,
  zone_assignments: [],
};

const inactiveSeaport: CatalogPlace = {
  id: "11111111-1111-4111-8111-111111111112",
  type: "seaport",
  name: "Puerto Antiguo",
  iata_code: null,
  aliases: [],
  access_instructions: null,
  active: false,
  revision: 2,
  zone_assignments: [],
};

const activeZone: CatalogZone = {
  id: "22222222-2222-4222-8222-222222222221",
  code: "PUJ-NORTE",
  name: "Bávaro Norte",
  active: true,
  revision: 1,
};

const inactiveZone: CatalogZone = {
  id: "22222222-2222-4222-8222-222222222222",
  code: "Z-OLD",
  name: "Zona Retirada",
  active: false,
  revision: 3,
};

const activeAgency: PartyAgencyRead = {
  id: "33333333-3333-4333-8333-333333333331",
  partner_id: 101,
  active: true,
  revision: 1,
  reference_policy: "optional",
  name: "Viajes Caribe",
  email: null,
  phone: null,
  tax_id: "101202303",
  partner_version: "v1",
  partner_status: "available",
  available: true,
};

const inactiveAgency: PartyAgencyRead = {
  id: "33333333-3333-4333-8333-333333333332",
  partner_id: 102,
  active: false,
  revision: 2,
  reference_policy: "optional",
  name: "Agencia Cerrada",
  email: null,
  phone: null,
  tax_id: null,
  partner_version: "v1",
  partner_status: "available",
  available: false,
};

const baseRate: TransferRate = {
  id: "44444444-4444-4444-8444-444444444441",
  origin_id: activeAirport.id,
  zone_id: activeZone.id,
  mode: "private",
  vehicle: "Sedán 1–3 pax",
  max_passengers: 3,
  charge_unit: "service",
  currency: "USD",
  amount: "45.00",
  child_amount: null,
  infant_amount: null,
  starts_on: "2026-12-01",
  ends_on: null,
  agency_id: null,
  active: true,
  applies_both_directions: false,
  revision: 1,
};

function createFakeAuthGateway(membership: Membership): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "synthetic-csrf",
    identity: {
      user_id: 7,
      operator_id: "alcega-rd",
      memberships: [membership],
    },
    membership,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    bootstrap: vi.fn(),
    selectMembership: vi.fn(),
    logout: vi.fn(),
    revalidateActiveMembership: vi.fn(),
    invalidate: vi.fn(),
    syncFromAccessWorkspace: vi.fn(),
    getLoginUrl: vi.fn(() => "/access"),
    navigateToLogin: vi.fn(),
    onCacheClear: vi.fn(() => () => {}),
  };
}

function RatesRouterHarness({
  initialSearch,
  uiFactory,
}: {
  initialSearch: CatalogUrlSearch;
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode;
}) {
  const [search, setSearch] = useState<CatalogUrlSearch>(initialSearch);
  return <>{uiFactory({ search, setSearch })}</>;
}

function renderWithRatesRouter(
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode,
  initialSearch: CatalogUrlSearch = { ...defaultCatalogUrlSearch, tab: "tarifas" },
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
    component: () => <RatesRouterHarness initialSearch={initialSearch} uiFactory={uiFactory} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([catalogRoute]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=tarifas"] }),
  });

  return {
    queryClient,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <UnsavedChangesProvider>
          <RouterProvider router={router} />
        </UnsavedChangesProvider>
      </QueryClientProvider>,
    ),
  };
}

function buildMockApis(overrides?: {
  rates?: Partial<RatesApi>;
  catalog?: Partial<CatalogApi>;
  parties?: Partial<PartiesApi>;
}) {
  const catalogApi: CatalogApi = {
    listZones: vi.fn().mockResolvedValue({ data: [activeZone], page: 1, has_more: false }),
    getZone: vi.fn().mockResolvedValue(activeZone),
    createZone: vi.fn(),
    reviseZone: vi.fn(),
    getZoneHistory: vi.fn(),
    listPlaces: vi.fn().mockImplementation(async (_actor, filters) => {
      if (filters.type === "airport") {
        return { data: [activeAirport], page: 1, has_more: false };
      }
      if (filters.type === "seaport") {
        return { data: [], page: 1, has_more: false };
      }
      return { data: [activeAirport], page: 1, has_more: false };
    }),
    getPlace: vi.fn().mockResolvedValue(activeAirport),
    createPlace: vi.fn(),
    revisePlace: vi.fn(),
    getPlaceHistory: vi.fn(),
    ...overrides?.catalog,
  };

  const partiesApi: PartiesApi = {
    listAgencies: vi.fn().mockResolvedValue({ data: [activeAgency], page: 1, has_more: false }),
    getAgency: vi.fn().mockResolvedValue(activeAgency),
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
    ...overrides?.parties,
  };

  const ratesApi: RatesApi = {
    listTransferRates: vi.fn().mockResolvedValue({ data: [baseRate], page: 1, has_more: false }),
    getTransferRate: vi.fn().mockResolvedValue(baseRate),
    createTransferRate: vi.fn(),
    reviseTransferRate: vi.fn(),
    getTransferRateHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getTransferRateOptions: vi.fn().mockResolvedValue({ data: [] }),
    ...overrides?.rates,
  };

  return { catalogApi, partiesApi, ratesApi };
}

describe("transfer rates pure helpers: amount strings, calendar boundaries, URL filters & history", () => {
  it.each([false, undefined])("summarizes a change to both directions from %s", (previous) => {
    const { applies_both_directions: _direction, ...legacyRate } = baseRate;
    const before = previous === undefined ? legacyRate : baseRate;

    expect(
      formatTransferRateChangeSummary(
        {
          operation_id: "55555555-5555-4555-8555-555555555551",
          entity_id: baseRate.id,
          actor_user_id: 9,
          actor_name: "Lucía Gómez",
          before: before as TransferRate,
          after: { ...baseRate, applies_both_directions: true },
          occurred_at: "2026-12-17T10:00:00Z",
        },
        {
          resolveOriginName: () => activeAirport.name,
          resolveZoneName: () => activeZone.name,
          resolveAgencyName: () => es.catalog.rates.generalAgency,
        },
      ),
    ).toEqual(["Aplica en ambos sentidos: Solo llegadas → Llegadas y salidas"]);
  });

  it("normalizes decimal amount strings strictly without floats and rejects commas/separators", () => {
    expect(normalizeDecimalAmountInput("45")).toEqual({ ok: true, value: "45.00" });
    expect(normalizeDecimalAmountInput("45.5")).toEqual({ ok: true, value: "45.50" });
    expect(normalizeDecimalAmountInput("0.5")).toEqual({ ok: true, value: "0.50" });
    expect(normalizeDecimalAmountInput("0.05")).toEqual({ ok: true, value: "0.05" });
    expect(normalizeDecimalAmountInput("9999999999.99")).toEqual({
      ok: true,
      value: "9999999999.99",
    });

    expect(normalizeDecimalAmountInput("45,50")).toEqual({
      ok: false,
      error: es.catalog.rates.amountNoComma,
    });
    expect(normalizeDecimalAmountInput("1,250.00")).toEqual({
      ok: false,
      error: es.catalog.rates.amountNoComma,
    });
    expect(normalizeDecimalAmountInput("1.250.00")).toEqual({
      ok: false,
      error: es.catalog.rates.amountInvalidFormat,
    });
    expect(normalizeDecimalAmountInput("1 250.00")).toEqual({
      ok: false,
      error: es.catalog.rates.amountNoSpaces,
    });
    expect(normalizeDecimalAmountInput("0.00")).toEqual({
      ok: false,
      error: es.catalog.rates.amountPositive,
    });
    expect(normalizeDecimalAmountInput("12.345")).toEqual({
      ok: false,
      error: es.catalog.rates.amountTooManyDecimals,
    });

    expect(parsePositivePassengerCount("6")).toEqual({ ok: true, value: 6 });
    expect(parsePositivePassengerCount("0").ok).toBe(false);
    expect(formatTransferAmountDisplay(baseRate)).toBe("45.00 USD por vehículo");
    expect(
      formatTransferAmountDisplay({ ...baseRate, charge_unit: "person", amount: "18.50" }),
    ).toBe("18.50 USD por persona");
  });

  it("converts inclusive last valid day <-> exclusive API end date across month-ends, leap years, and single-day rates", () => {
    // Month-end & year-end transitions
    expect(inclusiveLastDayToExclusiveEnd("2026-01-31")).toBe("2026-02-01");
    expect(exclusiveEndToInclusiveLastDay("2026-02-01")).toBe("2026-01-31");
    expect(inclusiveLastDayToExclusiveEnd("2026-12-31")).toBe("2027-01-01");
    expect(exclusiveEndToInclusiveLastDay("2027-01-01")).toBe("2026-12-31");

    // Leap year 2024 vs non-leap year 2026
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(inclusiveLastDayToExclusiveEnd("2024-02-28")).toBe("2024-02-29");
    expect(inclusiveLastDayToExclusiveEnd("2024-02-29")).toBe("2024-03-01");
    expect(exclusiveEndToInclusiveLastDay("2024-03-01")).toBe("2024-02-29");
    expect(inclusiveLastDayToExclusiveEnd("2026-02-28")).toBe("2026-03-01");
    expect(exclusiveEndToInclusiveLastDay("2026-03-01")).toBe("2026-02-28");

    // Single-day validity: inclusive 2026-07-15..2026-07-15 => exclusive ends_on 2026-07-16
    expect(inclusiveLastDayToExclusiveEnd("2026-07-15")).toBe("2026-07-16");
    expect(exclusiveEndToInclusiveLastDay("2026-07-16")).toBe("2026-07-15");
    expect(formatTransferValidityWindow("2026-07-15", "2026-07-16")).toBe(
      "Del 15 jul 2026 al 15 jul 2026",
    );

    // Open-ended
    expect(inclusiveLastDayToExclusiveEnd("")).toBeNull();
    expect(exclusiveEndToInclusiveLastDay(null)).toBeNull();
    expect(formatTransferValidityWindow("2026-12-01", null)).toBe(
      "Desde 1 dic 2026 (Sin fecha de fin)",
    );
  });

  it("parses/serializes rate URL filters safely and formats history with actor_name", () => {
    const parsed = parseCatalogUrlSearch(
      `?tab=tarifas&origin_id=${activeAirport.id}&zone_id=${activeZone.id}&mode=shared&agency_id=${activeAgency.id}&status=active&valid_on=2026-12-20&page=2&q=ignored`,
    );
    expect(parsed).toEqual({
      ...defaultCatalogUrlSearch,
      tab: "tarifas",
      q: "ignored",
      status: "active",
      origin_id: activeAirport.id,
      zone_id: activeZone.id,
      mode: "shared",
      agency_id: activeAgency.id,
      valid_on: "2026-12-20",
      page: 2,
    });
    expect(serializeCatalogUrlSearch(parsed)).toEqual({
      tab: "tarifas",
      status: "active",
      origin_id: activeAirport.id,
      zone_id: activeZone.id,
      mode: "shared",
      agency_id: activeAgency.id,
      valid_on: "2026-12-20",
      page: 2,
    });
    expect(parseCatalogUrlSearch("?tab=tarifas&valid_on=2026-02-29").valid_on).toBe("");

    const summary = formatTransferRateChangeSummary(
      {
        operation_id: "55555555-5555-4555-8555-555555555551",
        entity_id: baseRate.id,
        actor_user_id: 9,
        actor_name: "Lucía Gómez",
        before: baseRate,
        after: {
          ...baseRate,
          amount: "55.00",
          ends_on: "2027-01-01",
        },
        occurred_at: "2026-12-17T10:00:00Z",
      },
      {
        resolveOriginName: () => activeAirport.name,
        resolveZoneName: () => activeZone.name,
        resolveAgencyName: () => es.catalog.rates.generalAgency,
      },
    );
    expect(summary).toEqual([
      "Importe: 45.00 USD por vehículo → 55.00 USD por vehículo",
      "Vigencia: Desde 1 dic 2026 (Sin fecha de fin) → Del 1 dic 2026 al 31 dic 2026",
    ]);
  });

  it("enforces exact tab capabilities: read roles allowed, operations denied without requests", () => {
    expect(hasCatalogTabAccess(reservationsMembership, "tarifas")).toBe(true);
    expect(hasCatalogTabAccess(salesMembership, "tarifas")).toBe(true);
    expect(hasCatalogTabAccess(financeMembership, "tarifas")).toBe(true);
    expect(hasCatalogTabAccess(adminMembership, "tarifas")).toBe(true);
    expect(hasCatalogTabAccess(operationsMembership, "tarifas")).toBe(false);
  });
});

describe("CatalogPage & TransferRatesSection UI behaviors", () => {
  it("hides Tarifas tab and fires zero requests for Operations on direct /app/catalogo?tab=tarifas URL", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error("Should never fetch"));
    vi.stubGlobal("fetch", fetchSpy);

    const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
    const catalogRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/catalogo",
      component: () => (
        <CatalogPage
          authGateway={createFakeAuthGateway(operationsMembership)}
          search={{ ...defaultCatalogUrlSearch, tab: "tarifas" }}
          onNavigateSearch={() => {}}
        />
      ),
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([catalogRoute]),
      history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=tarifas"] }),
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <UnsavedChangesProvider>
          <RouterProvider router={router} />
        </UnsavedChangesProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(es.catalog.tabAccessDeniedTitle)).toBeTruthy();
    const subnav = screen.getByRole("navigation", { name: es.catalog.tabsLabel });
    expect(within(subnav).queryByRole("link", { name: es.catalog.tabs.tarifas })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("reads list as Reservations without write buttons and allows create with normalized amount & exclusive end date + handles 409 rate_overlap preserving draft", async () => {
    const { catalogApi, partiesApi, ratesApi } = buildMockApis();
    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={ratesApi}
        catalogApi={catalogApi}
        partiesApi={partiesApi}
        membership={reservationsMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    expect(await screen.findByText("45.00 USD por vehículo")).toBeTruthy();
    expect(screen.getByText(es.catalog.rates.generalAgency)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.catalog.actions.createRate })).toBeNull();
    expect(screen.queryByRole("button", { name: es.catalog.actions.edit })).toBeNull();
    expect(screen.queryByRole("button", { name: es.catalog.actions.newValidity })).toBeNull();

    // Admin can create, hits 409 rate_overlap, preserves draft, and can open overlapping rate
    cleanup();
    const overlappingRate: TransferRate = {
      ...baseRate,
      id: "99999999-9999-4999-8999-999999999991",
      vehicle: "Van Solapada",
      amount: "65.00",
      starts_on: "2024-02-01",
      ends_on: "2024-03-01",
    };
    const createRateMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "rate_overlap", "Solape", {
          existingId: overlappingRate.id,
          uncertain: false,
        }),
      )
      .mockResolvedValueOnce({ ...baseRate, id: "new-id", amount: "45.50" });

    const adminMocks = buildMockApis({
      rates: {
        createTransferRate: createRateMock,
        getTransferRate: vi.fn().mockResolvedValue(overlappingRate),
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={adminMocks.ratesApi}
        catalogApi={adminMocks.catalogApi}
        partiesApi={adminMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");

    // Quick "Hoy" filter button sets valid_on in URL state
    const filterRegion = screen.getByRole("form", { name: es.patterns.filters.ariaLabel });
    await userEvent.click(
      within(filterRegion).getByRole("button", { name: es.catalog.rates.applyTodayFilter }),
    );
    expect(
      (within(filterRegion).getByLabelText(es.catalog.rates.fields.valid_on) as HTMLInputElement)
        .value,
    ).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createRate }));

    const editor = await screen.findByRole("region", { name: es.catalog.rates.createHeading });
    await userEvent.selectOptions(
      within(editor).getByLabelText(es.catalog.rates.fields.origin_id),
      activeAirport.id,
    );
    await waitFor(() =>
      expect(
        (
          within(editor).getByLabelText(
            es.catalog.places.zonePickerSelectLabel,
          ) as HTMLSelectElement
        ).disabled,
      ).toBe(false),
    );
    await userEvent.selectOptions(
      within(editor).getByLabelText(es.catalog.places.zonePickerSelectLabel),
      activeZone.id,
    );
    await userEvent.type(within(editor).getByLabelText(es.catalog.rates.fields.vehicle), "SUV VIP");
    await userEvent.clear(within(editor).getByLabelText(es.catalog.rates.fields.amount));
    await userEvent.type(within(editor).getByLabelText(es.catalog.rates.fields.amount), "45.5");

    // Server search inside AgencyPicker
    const agencySearch = within(editor).getByLabelText(es.catalog.rates.agencyPickerSearchLabel);
    await userEvent.type(agencySearch, "Caribe");
    await waitFor(() =>
      expect(adminMocks.partiesApi.listAgencies).toHaveBeenCalledWith(
        adminMembership,
        expect.objectContaining({ active: "true", q: "Caribe" }),
        expect.any(AbortSignal),
      ),
    );

    const startsInput = within(editor).getByLabelText(es.catalog.rates.fields.starts_on);
    const lastValidInput = within(editor).getByLabelText(es.catalog.rates.fields.last_valid_on);
    fireEvent.change(startsInput, { target: { value: "2024-02-28" } });
    fireEvent.change(lastValidInput, { target: { value: "2024-02-29" } });

    await userEvent.click(within(editor).getByRole("button", { name: es.catalog.actions.save }));

    // Verify canonical normalized amount string & inclusive -> exclusive leap-day conversion
    expect(createRateMock).toHaveBeenCalledTimes(1);
    expect(createRateMock.mock.calls[0][2]).toMatchObject({
      amount: "45.50",
      applies_both_directions: false,
      starts_on: "2024-02-28",
      ends_on: "2024-03-01",
    });

    // Overlap banner shows existing rate details without losing draft values!
    expect(await screen.findByText(es.catalog.rates.overlapBannerTitle)).toBeTruthy();
    expect(
      await screen.findByText(/Van Solapada .* Del 1 feb 2024 al 29 feb 2024 .* 65\.00 USD/),
    ).toBeTruthy();
    expect(
      (within(editor).getByLabelText(es.catalog.rates.fields.vehicle) as HTMLInputElement).value,
    ).toBe("SUV VIP");
    expect(
      (within(editor).getByLabelText(es.catalog.rates.fields.amount) as HTMLInputElement).value,
    ).toBe("45.5");

    await userEvent.click(
      within(editor).getByRole("button", { name: es.catalog.rates.openOverlappingRate }),
    );
    const leaveDialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(leaveDialog).getByRole("button", { name: es.patterns.unsavedChanges.confirmLeave }),
    );
    expect(
      await screen.findByRole("heading", { name: /Editar tarifa:.*Van Solapada/ }),
    ).toBeTruthy();
  });

  it.each(["create", "change price", "uncheck direction"])(
    "submits the correct direction when choosing to %s",
    async (action) => {
      const rate = { ...baseRate, applies_both_directions: true };
      const create = vi.fn<RatesApi["createTransferRate"]>().mockResolvedValue(rate);
      const revise = vi.fn<RatesApi["reviseTransferRate"]>().mockResolvedValue(rate);
      const { ratesApi, catalogApi, partiesApi } = buildMockApis({
        rates: {
          listTransferRates: vi.fn().mockResolvedValue({ data: [rate], page: 1, has_more: false }),
          getTransferRate: vi.fn().mockResolvedValue(rate),
          createTransferRate: create,
          reviseTransferRate: revise,
        },
      });
      renderWithRatesRouter(({ search, setSearch }) => (
        <TransferRatesSection
          ratesApi={ratesApi}
          catalogApi={catalogApi}
          partiesApi={partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ));

      const creating = action === "create";
      await userEvent.click(
        await screen.findByRole("button", {
          name: creating ? es.catalog.actions.createRate : es.catalog.actions.edit,
        }),
      );
      const editor = within(
        await screen.findByRole("region", {
          name: creating ? es.catalog.rates.createHeading : /Editar tarifa:/,
        }),
      );
      const direction = editor.getByRole<HTMLInputElement>("checkbox", {
        name: es.catalog.rates.fields.applies_both_directions,
      });
      expect(direction.checked).toBe(!creating);
      if (creating) {
        const origin = editor.getByLabelText(es.catalog.rates.fields.origin_id);
        await editor.findByRole("option", { name: activeAirport.name });
        await userEvent.selectOptions(origin, activeAirport.id);
        const zone = editor.getByLabelText<HTMLSelectElement>(
          es.catalog.places.zonePickerSelectLabel,
        );
        await waitFor(() => expect(zone.disabled).toBe(false));
        await userEvent.selectOptions(zone, activeZone.id);
        await userEvent.type(editor.getByLabelText(es.catalog.rates.fields.vehicle), "SUV VIP");
      }
      if (action !== "uncheck direction") {
        const amount = editor.getByLabelText(es.catalog.rates.fields.amount);
        await userEvent.clear(amount);
        await userEvent.type(amount, "49");
      }
      if (action !== "change price") {
        await userEvent.click(direction);
      }
      await userEvent.click(editor.getByRole("button", { name: es.catalog.actions.save }));

      if (creating) {
        await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        expect(create.mock.calls[0]?.[2]).toMatchObject({
          amount: "49.00",
          applies_both_directions: true,
        });
      } else {
        await waitFor(() => expect(revise).toHaveBeenCalledTimes(1));
        expect(revise.mock.calls[0]?.[3]).toMatchObject({
          amount: action === "change price" ? "49.00" : baseRate.amount,
          applies_both_directions: action === "change price",
        });
      }
    },
  );

  describe("child and infant prices", () => {
    const personRate: TransferRate = {
      ...baseRate,
      charge_unit: "person",
      amount: "18.00",
      child_amount: "9.00",
      infant_amount: null,
    };
    const age = es.catalog.rates.age;

    function renderPersonRate() {
      const mocks = buildMockApis({
        rates: {
          listTransferRates: vi
            .fn()
            .mockResolvedValue({ data: [personRate], page: 1, has_more: false }),
          reviseTransferRate: vi
            .fn()
            .mockResolvedValue({ ...personRate, ends_on: "2027-02-01", revision: 2 }),
          createTransferRate: vi.fn().mockResolvedValue(personRate),
        },
      });
      renderWithRatesRouter(({ search, setSearch }) => (
        <TransferRatesSection
          {...mocks}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ));
      return mocks.ratesApi;
    }

    it("lists them and sends the edited values", async () => {
      const ratesApi = renderPersonRate();
      expect(await screen.findByText("Niño: 9.00 USD")).toBeTruthy();
      expect(screen.getByText("Infante: Sin declarar")).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
      const editor = within(await screen.findByRole("region", { name: /Editar tarifa:/ }));
      expect(editor.getByLabelText<HTMLInputElement>(age.childAmount).value).toBe("9.00");
      await userEvent.selectOptions(editor.getByLabelText(age.infantKind), "free");
      await userEvent.click(editor.getByRole("button", { name: es.catalog.actions.save }));
      await waitFor(() => expect(ratesApi.reviseTransferRate).toHaveBeenCalledTimes(1));
      expect(vi.mocked(ratesApi.reviseTransferRate).mock.calls[0]?.[3]).toMatchObject({
        child_amount: "9.00",
        infant_amount: "0.00",
      });
    });

    it("clears them when the rate is charged per vehicle", async () => {
      const ratesApi = renderPersonRate();
      await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.edit }));
      const editor = within(await screen.findByRole("region", { name: /Editar tarifa:/ }));
      await userEvent.selectOptions(
        editor.getByLabelText(es.catalog.rates.fields.charge_unit),
        "service",
      );
      expect(editor.queryByLabelText(age.childKind)).toBeNull();
      await userEvent.click(editor.getByRole("button", { name: es.catalog.actions.save }));
      await waitFor(() => expect(ratesApi.reviseTransferRate).toHaveBeenCalledTimes(1));
      expect(vi.mocked(ratesApi.reviseTransferRate).mock.calls[0]?.[3]).toMatchObject({
        charge_unit: "service",
        child_amount: null,
        infant_amount: null,
      });
    });

    it("carries them to the new validity, where they can be changed", async () => {
      const ratesApi = renderPersonRate();
      await userEvent.click(
        await screen.findByRole("button", { name: es.catalog.actions.newValidity }),
      );
      const panel = within(await screen.findByRole("region", { name: /Nueva vigencia:/ }));
      await userEvent.type(panel.getByLabelText(/^Importe \(/), "20");
      const child = panel.getByLabelText<HTMLInputElement>(age.childAmount);
      expect(child.value).toBe("9.00");
      await userEvent.clear(child);
      await userEvent.type(child, "10");
      fireEvent.change(panel.getByLabelText(es.catalog.rates.fields.starts_on), {
        target: { value: "2027-02-01" },
      });
      await userEvent.click(
        panel.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
      );
      await waitFor(() => expect(ratesApi.createTransferRate).toHaveBeenCalledTimes(1));
      expect(vi.mocked(ratesApi.createTransferRate).mock.calls[0]?.[2]).toMatchObject({
        amount: "20.00",
        child_amount: "10.00",
        infant_amount: null,
      });
    });

    it("records their changes in the history", () => {
      expect(
        formatTransferRateChangeSummary(
          {
            operation_id: "55555555-5555-4555-8555-555555555551",
            entity_id: baseRate.id,
            actor_user_id: 9,
            actor_name: null,
            before: personRate,
            after: { ...personRate, child_amount: "0.00" },
            occurred_at: "2026-12-17T10:00:00Z",
          },
          {
            resolveOriginName: () => "",
            resolveZoneName: () => "",
            resolveAgencyName: () => "",
          },
        ),
      ).toEqual(["Precio de niño: 9.00 USD → Gratis"]);
    });
  });

  it("executes two-step Nueva vigencia: preserves same operation_id when Step 2 fails & shows that Step 1 closed clearly", async () => {
    const step2OpIds: string[] = [];
    const reviseRateMock = vi.fn().mockResolvedValue({
      ...baseRate,
      ends_on: "2027-02-01",
      revision: 2,
    });
    const createRateMock = vi.fn(async (_actor, _csrf, input: { operation_id: string }) => {
      step2OpIds.push(input.operation_id);
      if (step2OpIds.length === 1) {
        throw new ApiRequestError(503, "unavailable", "Red caída", { uncertain: true });
      }
      return {
        ...baseRate,
        id: "new-validity-id",
        amount: "55.00",
        starts_on: "2027-02-01",
        ends_on: null,
        revision: 1,
      };
    });

    const mocks = buildMockApis({
      rates: {
        reviseTransferRate: reviseRateMock,
        createTransferRate: createRateMock,
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.newValidity }));

    const amountInput = screen.getByLabelText(/Importe/i);
    const startInput = screen.getByLabelText(es.catalog.rates.fields.starts_on);
    await userEvent.type(amountInput, "55");
    fireEvent.change(startInput, { target: { value: "2027-02-01" } });

    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );

    // Step 1 closed previous rate the day before (exclusive ends_on = 2027-02-01), Step 2 failed
    expect(await screen.findByText(es.catalog.rates.newValidityStep1ClosedTitle)).toBeTruthy();
    expect(screen.getByText(/La tarifa anterior cerró el 31 ene 2027 \(revisión 2\)/)).toBeTruthy();
    expect(reviseRateMock).toHaveBeenCalledTimes(1);
    expect(reviseRateMock.mock.calls[0][3]).toMatchObject({
      expected_revision: 1,
      ends_on: "2027-02-01",
      amount: "45.00",
    });
    expect(createRateMock).toHaveBeenCalledTimes(1);

    // Retry ONLY Step 2 with EXACT SAME operation_id (never re-running Step 1)
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityRetrySecondStep }),
    );
    await screen.findByText(/31 ene 2027 y la nueva inicia el 1 feb 2027/);
    expect(reviseRateMock).toHaveBeenCalledTimes(1);
    expect(createRateMock).toHaveBeenCalledTimes(2);
    expect(step2OpIds[0]).toBe(step2OpIds[1]);
  });

  it("shows inactive origin/zone/agency with status when editing a rate and allows deactivating it + renders history with actor_name", async () => {
    const rateWithInactiveRefs: TransferRate = {
      ...baseRate,
      id: "77777777-7777-4777-8777-777777777771",
      origin_id: inactiveSeaport.id,
      zone_id: inactiveZone.id,
      agency_id: inactiveAgency.id,
      active: true,
      revision: 3,
    };

    const reviseRateMock = vi.fn().mockResolvedValue({
      ...rateWithInactiveRefs,
      active: false,
      revision: 4,
    });

    const mocks = buildMockApis({
      catalog: {
        listZones: vi
          .fn()
          .mockResolvedValue({ data: [activeZone, inactiveZone], page: 1, has_more: false }),
        listPlaces: vi.fn().mockImplementation(async (_actor, filters) => {
          if (filters.type === "airport") {
            return { data: [activeAirport], page: 1, has_more: false };
          }
          return { data: [inactiveSeaport], page: 1, has_more: false };
        }),
      },
      parties: {
        listAgencies: vi.fn().mockImplementation(async (_actor, filters) => {
          if (filters.active === "true") {
            return { data: [activeAgency], page: 1, has_more: false };
          }
          return { data: [activeAgency, inactiveAgency], page: 1, has_more: false };
        }),
      },
      rates: {
        listTransferRates: vi
          .fn()
          .mockResolvedValue({ data: [rateWithInactiveRefs], page: 1, has_more: false }),
        reviseTransferRate: reviseRateMock,
        getTransferRateHistory: vi.fn().mockResolvedValue({
          data: [
            {
              operation_id: "88888888-8888-4888-8888-888888888881",
              entity_id: rateWithInactiveRefs.id,
              actor_user_id: 14,
              actor_name: "Carlos Medina",
              before: null,
              after: rateWithInactiveRefs,
              occurred_at: "2026-12-17T12:30:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    expect(
      await screen.findByRole("rowheader", { name: /Puerto Antiguo \(Inactivo\)/ }),
    ).toBeTruthy();
    expect(screen.getByRole("cell", { name: /Agencia Cerrada \(Inactiva\)/ })).toBeTruthy();

    // History shows visible actor_name and Spanish diff
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText("Carlos Medina")).toBeTruthy();

    // Edit rate with inactive references -> displays inactive status notices & lets user deactivate cleanly
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    expect(
      await screen.findByText(es.catalog.rates.inactiveOriginNotice("Puerto Antiguo")),
    ).toBeTruthy();
    expect(
      screen.getByText(es.catalog.places.inactiveCurrentZoneNotice("Z-OLD · Zona Retirada")),
    ).toBeTruthy();
    expect(
      screen.getByText(
        es.catalog.rates.inactiveAgencyNotice(
          "Agencia Cerrada",
          es.catalog.agencies.statusInactive,
        ),
      ),
    ).toBeTruthy();

    const activeCheckbox = screen.getByLabelText(es.catalog.rates.activeCheckboxLabel);
    await userEvent.click(activeCheckbox);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => expect(reviseRateMock).toHaveBeenCalledTimes(1));
    expect(reviseRateMock.mock.calls[0][3]).toMatchObject({
      origin_id: inactiveSeaport.id,
      zone_id: inactiveZone.id,
      agency_id: inactiveAgency.id,
      active: false,
    });
  });

  it("keeps active zone & agency selected when outside page 1 and when search excludes them", async () => {
    const activeZonePage2: CatalogZone = {
      id: "22222222-2222-4222-8222-222222222299",
      code: "Z-PAG2",
      name: "Uvero Alto Pág 2",
      active: true,
      revision: 1,
    };
    const activeAgencyPage2: PartyAgencyRead = {
      ...activeAgency,
      id: "33333333-3333-4333-8333-333333333399",
      partner_id: 199,
      name: "Tours Página Dos",
    };
    const page2Rate: TransferRate = {
      ...baseRate,
      id: "44444444-4444-4444-8444-444444444499",
      zone_id: activeZonePage2.id,
      agency_id: activeAgencyPage2.id,
    };

    const mocks = buildMockApis({
      catalog: {
        listZones: vi.fn().mockImplementation(async (_actor, filters) => {
          const q = (filters.q ?? "").toLowerCase();
          if (q) {
            const matched = [activeZone, activeZonePage2].filter((z) =>
              `${z.code} ${z.name}`.toLowerCase().includes(q),
            );
            return { data: matched, page: 1, has_more: false };
          }
          if ((filters.page ?? 1) === 1) {
            return { data: [activeZone], page: 1, has_more: true };
          }
          return { data: [activeZonePage2], page: 2, has_more: false };
        }),
        getZone: vi.fn().mockResolvedValue(activeZonePage2),
      },
      parties: {
        listAgencies: vi.fn().mockImplementation(async (_actor, filters) => {
          const q = (filters.q ?? "").toLowerCase();
          if (q) {
            const matched = [activeAgency, activeAgencyPage2].filter((a) =>
              (a.name ?? "").toLowerCase().includes(q),
            );
            return { data: matched, page: 1, has_more: false };
          }
          if ((filters.page ?? 1) === 1) {
            return { data: [activeAgency], page: 1, has_more: true };
          }
          return { data: [activeAgencyPage2], page: 2, has_more: false };
        }),
        getAgency: vi.fn().mockResolvedValue(activeAgencyPage2),
      },
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [page2Rate],
          page: 1,
          has_more: false,
        }),
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    const tableRegion = await screen.findByRole("region", { name: es.catalog.rates.tableTitle });
    await within(tableRegion).findByText(/Tours Página Dos/);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.edit }));

    const editor = await screen.findByRole("region", { name: /Editar tarifa:/ });
    const zoneSelect = within(editor).getByLabelText<HTMLSelectElement>(
      es.catalog.places.zonePickerSelectLabel,
    );
    const agencySelect = within(editor).getByLabelText<HTMLSelectElement>(
      es.catalog.rates.agencyPickerSelectLabel,
    );

    // On initial load, active references from page 2 must be present and selected (not fallback)
    await waitFor(() => expect(zoneSelect.value).toBe(activeZonePage2.id));
    expect(
      within(zoneSelect).getByRole("option", { name: "Z-PAG2 · Uvero Alto Pág 2" }),
    ).toBeTruthy();
    await waitFor(() => expect(agencySelect.value).toBe(activeAgencyPage2.id));
    expect(within(agencySelect).getByRole("option", { name: "Tours Página Dos" })).toBeTruthy();

    // Searching a term that excludes them must keep them selected in <select>
    await userEvent.type(
      within(editor).getByLabelText(es.catalog.places.zonePickerSearchLabel),
      "Bávaro",
    );
    await waitFor(() =>
      expect(mocks.catalogApi.listZones).toHaveBeenCalledWith(
        adminMembership,
        expect.objectContaining({ q: "Bávaro" }),
        expect.any(AbortSignal),
      ),
    );
    expect(zoneSelect.value).toBe(activeZonePage2.id);
    expect(
      within(zoneSelect).getByRole("option", { name: "Z-PAG2 · Uvero Alto Pág 2" }),
    ).toBeTruthy();

    await userEvent.type(
      within(editor).getByLabelText(es.catalog.rates.agencyPickerSearchLabel),
      "Caribe",
    );
    await waitFor(() =>
      expect(mocks.partiesApi.listAgencies).toHaveBeenCalledWith(
        adminMembership,
        expect.objectContaining({ q: "Caribe" }),
        expect.any(AbortSignal),
      ),
    );
    expect(agencySelect.value).toBe(activeAgencyPage2.id);
    expect(within(agencySelect).getByRole("option", { name: "Tours Página Dos" })).toBeTruthy();
  });

  it("Step 1 uncertain in Nueva vigencia locks amount & start date, retries with exact same operation_id, and completes both steps cleanly", async () => {
    const step1OpIds: string[] = [];
    const step2OpIds: string[] = [];
    const serverClosedRate: TransferRate = {
      ...baseRate,
      ends_on: "2027-03-01",
      revision: 2,
    };
    const reviseRateMock = vi.fn(async (_actor, _csrf, _id, input: { operation_id: string }) => {
      step1OpIds.push(input.operation_id);
      if (step1OpIds.length === 1) {
        // Simulates network drop AFTER the server applied Step 1
        throw new ApiRequestError(504, "timeout", "Tiempo agotado", { uncertain: true });
      }
      return serverClosedRate;
    });
    const createRateMock = vi.fn(async (_actor, _csrf, input: { operation_id: string }) => {
      step2OpIds.push(input.operation_id);
      return {
        ...baseRate,
        id: "new-validity-retried",
        amount: "60.00",
        starts_on: "2027-03-01",
        ends_on: null,
        revision: 1,
      };
    });

    const mocks = buildMockApis({
      rates: {
        reviseTransferRate: reviseRateMock,
        createTransferRate: createRateMock,
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.newValidity }));

    const amountInput = screen.getByLabelText<HTMLInputElement>(/Importe/i);
    const startInput = screen.getByLabelText<HTMLInputElement>(es.catalog.rates.fields.starts_on);
    await userEvent.type(amountInput, "60");
    fireEvent.change(startInput, { target: { value: "2027-03-01" } });

    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );

    // Uncertain outcome banner appears; amount & starts_on inputs are locked
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    expect(amountInput.disabled).toBe(true);
    expect(startInput.disabled).toBe(true);
    expect(screen.getByRole("button", { name: es.patterns.form.uncertainDiscard })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    ).toBeNull();

    // Retry exact same Step 1 operation -> replays same operation_id, then creates Step 2 once
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await screen.findByText(/28 feb 2027 y la nueva inicia el 1 mar 2027/);
    expect(reviseRateMock).toHaveBeenCalledTimes(2);
    expect(step1OpIds[0]).toBe(step1OpIds[1]);
    expect(createRateMock).toHaveBeenCalledTimes(1);
    expect(step2OpIds).toHaveLength(1);
  });

  it("requires confirmation with closed-without-replacement warning when leaving Nueva vigencia (open existing, cancel, or route change)", async () => {
    const overlappingRate: TransferRate = {
      ...baseRate,
      id: "99999999-9999-4999-8999-999999999992",
      vehicle: "Van Posterior",
      starts_on: "2027-04-01",
    };
    const mocks = buildMockApis({
      rates: {
        reviseTransferRate: vi.fn().mockResolvedValue({
          ...baseRate,
          ends_on: "2027-04-01",
          revision: 2,
        }),
        createTransferRate: vi.fn().mockRejectedValue(
          new ApiRequestError(409, "rate_overlap", "Solape en paso 2", {
            existingId: overlappingRate.id,
            uncertain: false,
          }),
        ),
        getTransferRate: vi.fn().mockResolvedValue(overlappingRate),
      },
    });

    const { router } = renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.newValidity }));

    await userEvent.type(screen.getByLabelText(/Importe/i), "70");
    fireEvent.change(screen.getByLabelText(es.catalog.rates.fields.starts_on), {
      target: { value: "2027-04-01" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );

    expect(await screen.findByText(es.catalog.rates.newValidityStep1ClosedTitle)).toBeTruthy();
    expect(await screen.findByText(/Van Posterior/)).toBeTruthy();

    // Navigating away via router shows the specific closed-without-replacement warning
    void router.navigate({ to: "/app/catalogo", search: { tab: "zonas" } as never });
    const navDialog = await screen.findByRole("alertdialog");
    expect(within(navDialog).getByText(es.catalog.rates.newValidityLeaveDescription)).toBeTruthy();
    await userEvent.click(
      within(navDialog).getByRole("button", { name: es.patterns.unsavedChanges.cancelStay }),
    );
    expect(screen.getByText(es.catalog.rates.newValidityStep1ClosedTitle)).toBeTruthy();

    // Clicking Cancel also shows the closed-without-replacement warning
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.cancelForm }));
    const cancelDialog = await screen.findByRole("alertdialog");
    expect(
      within(cancelDialog).getByText(es.catalog.rates.newValidityLeaveDescription),
    ).toBeTruthy();
    await userEvent.click(
      within(cancelDialog).getByRole("button", { name: es.patterns.unsavedChanges.cancelStay }),
    );

    // Clicking "Abrir tarifa existente" asks for confirmation warning that old rate stays closed without replacement
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.openOverlappingRate }),
    );
    const confirmDialog = await screen.findByRole("alertdialog");
    expect(
      within(confirmDialog).getByText(es.catalog.rates.newValidityLeaveDescription),
    ).toBeTruthy();

    // Staying keeps new_validity open
    await userEvent.click(
      within(confirmDialog).getByRole("button", { name: es.patterns.unsavedChanges.cancelStay }),
    );
    expect(screen.getByText(es.catalog.rates.newValidityStep1ClosedTitle)).toBeTruthy();

    // Confirming opens the overlapping existing rate
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.openOverlappingRate }),
    );
    const secondDialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(secondDialog).getByRole("button", { name: es.catalog.rates.newValidityLeaveConfirm }),
    );
    expect(
      await screen.findByRole("heading", { name: /Editar tarifa:.*Van Posterior/ }),
    ).toBeTruthy();
  });

  it("shows origin error with retry, shows Seaport help accurately, and renders Cargando / Nombre no disponible instead of raw UUIDs across table, titles, and history", async () => {
    const activeSeaport: CatalogPlace = {
      ...inactiveSeaport,
      id: "11111111-1111-4111-8111-111111111155",
      name: "Puerto Sans Soucí",
      active: true,
    };

    let resolvePlaces!: (value: { data: CatalogPlace[]; page: number; has_more: boolean }) => void;
    let calls = 0;
    const listPlacesMock = vi.fn().mockImplementation((_actor, filters) => {
      calls += 1;
      if (calls <= 2) {
        return new Promise((resolve) => {
          resolvePlaces = resolve;
        });
      }
      if (calls <= 4) {
        return Promise.reject(
          new ApiRequestError(503, "unavailable", "Sin red", { uncertain: true }),
        );
      }
      if (filters.type === "airport") {
        return Promise.resolve({ data: [activeAirport], page: 1, has_more: false });
      }
      return Promise.resolve({ data: [activeSeaport], page: 1, has_more: false });
    });

    const mocks = buildMockApis({
      catalog: { listPlaces: listPlacesMock },
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [{ ...baseRate, origin_id: activeSeaport.id, agency_id: activeAgency.id }],
          page: 1,
          has_more: false,
        }),
        getTransferRateHistory: vi.fn().mockResolvedValue({
          data: [
            {
              operation_id: "h-1",
              entity_id: baseRate.id,
              actor_user_id: 9,
              actor_name: "Ana Torres",
              before: null,
              after: { ...baseRate, origin_id: activeSeaport.id, agency_id: activeAgency.id },
              occurred_at: "2026-12-17T10:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    // While origins directory is still pending, row shows "Cargando…" (never raw UUID)
    expect(await screen.findByText("45.00 USD por vehículo")).toBeTruthy();
    expect(screen.queryByText(activeSeaport.id)).toBeNull();
    expect(screen.getAllByText(es.catalog.rates.directoryLoadingLabel).length).toBeGreaterThan(0);

    // Reject first fetch & verify failing directory transitions to "Nombre no disponible" + Retry banner
    resolvePlaces({ data: [], page: 1, has_more: false });

    // Force a failing directory state via explicit failure render cleanly
    cleanup();
    let failOrigins = true;
    const controlledPlaces = vi.fn().mockImplementation(async (_actor, filters) => {
      if (failOrigins) {
        throw new ApiRequestError(503, "unavailable", "Fallo orígenes", { uncertain: true });
      }
      if (filters.type === "airport") {
        return { data: [activeAirport], page: 1, has_more: false };
      }
      return { data: [activeSeaport], page: 1, has_more: false };
    });

    const failingMocks = buildMockApis({
      catalog: { listPlaces: controlledPlaces },
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [{ ...baseRate, origin_id: activeSeaport.id, agency_id: activeAgency.id }],
          page: 1,
          has_more: false,
        }),
        getTransferRateHistory: vi.fn().mockResolvedValue({
          data: [
            {
              operation_id: "h-2",
              entity_id: baseRate.id,
              actor_user_id: 9,
              actor_name: "Ana Torres",
              before: null,
              after: { ...baseRate, origin_id: activeSeaport.id, agency_id: activeAgency.id },
              occurred_at: "2026-12-17T10:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={failingMocks.ratesApi}
        catalogApi={failingMocks.catalogApi}
        partiesApi={failingMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    // Directory failed -> shows error alert with Retry and "Nombre no disponible" (never UUID) in table & history
    expect(await screen.findByText(es.catalog.rates.directoriesErrorNotice)).toBeTruthy();
    expect(screen.getAllByText(es.catalog.rates.directoryUnavailableName).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText(activeSeaport.id)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect((await screen.findAllByText(/Nombre no disponible/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(activeSeaport.id)).toBeNull();

    // Opening form shows originPickerError with Retry button (NOT stuck on "Cargando…")
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createRate }));
    const createEditor = await screen.findByRole("region", {
      name: es.catalog.rates.createHeading,
    });
    expect(within(createEditor).getByText(es.catalog.rates.originPickerError)).toBeTruthy();
    expect(within(createEditor).queryByText(es.catalog.rates.originPickerLoading)).toBeNull();

    // Clicking Retry recovers origins, then selecting Seaport shows "Puerto marítimo" help text (not "Aeropuerto")
    failOrigins = false;
    await userEvent.click(
      within(createEditor).getByRole("button", { name: es.catalog.actions.retry }),
    );
    const originSelect = within(createEditor).getByLabelText(es.catalog.rates.fields.origin_id);
    await within(originSelect).findByRole("option", { name: "Puerto Sans Soucí" });
    await userEvent.selectOptions(originSelect, activeSeaport.id);
    expect(within(createEditor).getByText(es.catalog.places.types.seaport)).toBeTruthy();
    expect(within(createEditor).queryByText(es.catalog.places.types.airport)).toBeNull();
  });

  it("handles 409 revision conflict when editing a rate and 409 rate_overlap when reactivating via toggle", async () => {
    const inactiveRate: TransferRate = {
      ...baseRate,
      id: "88888888-8888-4888-8888-888888888882",
      active: false,
      amount: "42.00",
      revision: 3,
    };
    const conflictOverlapRate: TransferRate = {
      ...baseRate,
      id: "88888888-8888-4888-8888-888888888883",
      vehicle: "Sedán 1–3 pax",
      amount: "48.00",
    };

    const reviseMock = vi
      .fn<RatesApi["reviseTransferRate"]>()
      // 1) 409 revision conflict while editing baseRate
      .mockRejectedValueOnce(new ApiRequestError(409, "conflict", "Conflicto de revisión"))
      // 2) Save succeeds after reload latest revision
      .mockResolvedValueOnce({ ...baseRate, revision: 3, amount: "49.00" })
      // 3) 409 rate_overlap when reactivating inactiveRate via toggle
      .mockRejectedValueOnce(
        new ApiRequestError(409, "rate_overlap", "Ya existe otra tarifa activa que se solapa.", {
          existingId: conflictOverlapRate.id,
        }),
      );

    const getRateMock = vi
      .fn<RatesApi["getTransferRate"]>()
      .mockImplementation(async (_actor, id) => {
        if (id === conflictOverlapRate.id) return conflictOverlapRate;
        return { ...baseRate, revision: 2, amount: "49.00" };
      });

    const mocks = buildMockApis({
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [baseRate, inactiveRate],
          page: 1,
          has_more: false,
        }),
        getTransferRate: getRateMock,
        reviseTransferRate: reviseMock,
      },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");

    // 1. Edit baseRate -> type 99.00 -> Save -> 409 revision conflict keeps draft and compares with server 49.00
    await userEvent.click(screen.getAllByRole("button", { name: es.catalog.actions.edit })[0]);
    const editRegion = await screen.findByRole("region", { name: /Editar tarifa/ });
    const amountInput = within(editRegion).getByLabelText<HTMLInputElement>(/Importe/i);
    await userEvent.clear(amountInput);
    await userEvent.type(amountInput, "99");
    await userEvent.click(
      within(editRegion).getByRole("button", { name: es.catalog.actions.save }),
    );

    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(within(editRegion).getByText("49.00 USD por vehículo")).toBeTruthy();
    expect(within(editRegion).getByText("99.00 USD por vehículo")).toBeTruthy();
    expect(amountInput.value).toBe("99");

    // Reload latest remounts editor cleanly on revision 2 with server amount 49.00
    await userEvent.click(
      within(editRegion).getByRole("button", { name: es.patterns.conflict.reloadAction }),
    );
    const reloadedRegion = await screen.findByRole("region", { name: /Editar tarifa/ });
    const reloadedAmount = within(reloadedRegion).getByLabelText<HTMLInputElement>(/Importe/i);
    expect(reloadedAmount.value).toBe("49.00");
    await userEvent.click(
      within(reloadedRegion).getByRole("button", { name: es.catalog.actions.save }),
    );
    await waitFor(() => expect(reviseMock).toHaveBeenCalledTimes(2));
    expect(reviseMock.mock.calls[1][3].expected_revision).toBe(2);

    // 2. Activate inactiveRate via row toggle -> 409 rate_overlap shows error + RateOverlapBanner
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.activate }));
    const confirmDialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(confirmDialog).getByRole("button", { name: "Sí, activar" }));

    expect(await screen.findByText("Ya existe otra tarifa activa que se solapa.")).toBeTruthy();
    expect(await screen.findByText(es.catalog.rates.overlapBannerTitle)).toBeTruthy();
    expect(screen.getByRole("button", { name: es.catalog.rates.openOverlappingRate })).toBeTruthy();
  });

  it("Nueva vigencia: blocks before Step 1 on inactive references or visible overlap, and regenerates operation_ids on definitive Step 1/Step 2 failures", async () => {
    // Part A: Inactive reference blocks before Step 1
    const inactiveZoneMocks = buildMockApis({
      catalog: {
        listZones: vi.fn().mockResolvedValue({
          data: [{ ...activeZone, active: false }],
          page: 1,
          has_more: false,
        }),
      },
      rates: {
        reviseTransferRate: vi.fn(),
        createTransferRate: vi.fn(),
      },
    });
    const inactiveView = renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={inactiveZoneMocks.ratesApi}
        catalogApi={inactiveZoneMocks.catalogApi}
        partiesApi={inactiveZoneMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.newValidity }));
    await userEvent.type(screen.getByLabelText(/Importe/i), "60");
    fireEvent.change(screen.getByLabelText(es.catalog.rates.fields.starts_on), {
      target: { value: "2027-02-01" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );
    expect(await screen.findByText(/referencias inactivas/i)).toBeTruthy();
    expect(screen.getByText(/zona inactiva/)).toBeTruthy();
    expect(inactiveZoneMocks.ratesApi.reviseTransferRate).not.toHaveBeenCalled();
    inactiveView.unmount();

    // Part B: Currency-aware visible overlap: DOP overlapping dates pass through for USD rate; USD overlap blocks before Step 1
    const futureDopRate: TransferRate = {
      ...baseRate,
      id: "88888888-8888-4888-8888-888888888883",
      currency: "DOP",
      vehicle: "  sedán  1–3 pax ",
      starts_on: "2027-03-01",
      ends_on: null,
      amount: "4200.00",
    };
    const futureOverlapRate: TransferRate = {
      ...futureDopRate,
      id: "88888888-8888-4888-8888-888888888884",
      currency: "USD",
      amount: "70.00",
    };
    expect(
      findVisibleOverlappingRate(baseRate, "2027-02-01", null, [baseRate, futureDopRate]),
    ).toBeNull();
    expect(
      findVisibleOverlappingRate(baseRate, "2027-02-01", null, [
        baseRate,
        futureDopRate,
        futureOverlapRate,
      ])?.id,
    ).toBe(futureOverlapRate.id);

    // UI check 1: active DOP rate with same route/vehicle/dates does NOT block USD Nueva vigencia
    const differentCurrencyStep1 = vi
      .fn<RatesApi["reviseTransferRate"]>()
      .mockResolvedValue({ ...baseRate, ends_on: "2027-02-01", revision: 2 });
    const differentCurrencyStep2 = vi.fn<RatesApi["createTransferRate"]>().mockResolvedValue({
      ...baseRate,
      id: "new-usd-id",
      amount: "60.00",
      starts_on: "2027-02-01",
    });
    const dopAllowedMocks = buildMockApis({
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [baseRate, futureDopRate],
          page: 1,
          has_more: false,
        }),
        reviseTransferRate: differentCurrencyStep1,
        createTransferRate: differentCurrencyStep2,
      },
    });
    const dopAllowedView = renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={dopAllowedMocks.ratesApi}
        catalogApi={dopAllowedMocks.catalogApi}
        partiesApi={dopAllowedMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(
      screen.getAllByRole("button", { name: es.catalog.actions.newValidity })[0],
    );
    await userEvent.type(screen.getByLabelText(/Importe/i), "60");
    fireEvent.change(screen.getByLabelText(es.catalog.rates.fields.starts_on), {
      target: { value: "2027-02-01" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );
    await waitFor(() => expect(differentCurrencyStep1).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(differentCurrencyStep2).toHaveBeenCalledTimes(1));
    dopAllowedView.unmount();

    // UI check 2: same-currency (USD) visible overlap blocks before Step 1
    const overlapMocks = buildMockApis({
      rates: {
        listTransferRates: vi.fn().mockResolvedValue({
          data: [baseRate, futureDopRate, futureOverlapRate],
          page: 1,
          has_more: false,
        }),
        getTransferRate: vi.fn().mockResolvedValue(futureOverlapRate),
        reviseTransferRate: vi.fn(),
        createTransferRate: vi.fn(),
      },
    });
    const overlapView = renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={overlapMocks.ratesApi}
        catalogApi={overlapMocks.catalogApi}
        partiesApi={overlapMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(
      screen.getAllByRole("button", { name: es.catalog.actions.newValidity })[0],
    );
    await userEvent.type(screen.getByLabelText(/Importe/i), "60");
    fireEvent.change(screen.getByLabelText(es.catalog.rates.fields.starts_on), {
      target: { value: "2027-02-01" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );
    expect(await screen.findByText(es.catalog.rates.newValidityOverlapBlocked)).toBeTruthy();
    expect(screen.getByText(es.catalog.rates.overlapBannerTitle)).toBeTruthy();
    expect(overlapMocks.ratesApi.reviseTransferRate).not.toHaveBeenCalled();
    overlapView.unmount();

    // Part C: Definitive Step 1 failure regenerates step1OpId; definitive Step 2 regenerates step2OpId; uncertain Step 2 preserves step2OpId
    const step1OpIds: string[] = [];
    const step2OpIds: string[] = [];
    const step1Mock = vi
      .fn<RatesApi["reviseTransferRate"]>()
      .mockImplementation(async (_actor, _csrf, _id, input) => {
        step1OpIds.push(input.operation_id);
        if (step1OpIds.length === 1) {
          throw new ApiRequestError(409, "conflict", "Paso 1 conflicto definitivo");
        }
        return {
          ...baseRate,
          ends_on: input.ends_on ?? null,
          revision: 2,
        };
      });
    const step2Mock = vi
      .fn<RatesApi["createTransferRate"]>()
      .mockImplementation(async (_actor, _csrf, input) => {
        step2OpIds.push(input.operation_id);
        if (step2OpIds.length === 1) {
          throw new ApiRequestError(409, "rate_overlap", "Paso 2 solape definitivo", {
            existingId: futureOverlapRate.id,
          });
        }
        if (step2OpIds.length === 2) {
          throw new ApiRequestError(503, "unavailable", "Corte en paso 2", { uncertain: true });
        }
        return { ...baseRate, id: "new-id", amount: input.amount, starts_on: input.starts_on };
      });

    const retryMocks = buildMockApis({
      rates: {
        reviseTransferRate: step1Mock,
        createTransferRate: step2Mock,
        getTransferRate: vi.fn().mockResolvedValue(futureOverlapRate),
      },
    });
    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={retryMocks.ratesApi}
        catalogApi={retryMocks.catalogApi}
        partiesApi={retryMocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.newValidity }));
    await userEvent.type(screen.getByLabelText(/Importe/i), "60");
    fireEvent.change(screen.getByLabelText(es.catalog.rates.fields.starts_on), {
      target: { value: "2027-02-01" },
    });

    // Submit 1 -> Step 1 definitive failure
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );
    expect(await screen.findByText("Paso 1 conflicto definitivo")).toBeTruthy();
    expect(step1OpIds).toHaveLength(1);
    expect(step2Mock).not.toHaveBeenCalled();

    // Submit 2 (same inputs!) -> Step 1 uses NEW operation_id -> Step 1 succeeds -> Step 2 hits definitive 409
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityStartButton }),
    );
    expect(await screen.findByText(es.catalog.rates.newValidityStep1ClosedTitle)).toBeTruthy();
    expect(await screen.findByText("Paso 2 solape definitivo")).toBeTruthy();
    expect(step1OpIds).toHaveLength(2);
    expect(step1OpIds[1]).not.toBe(step1OpIds[0]);
    expect(step2OpIds).toHaveLength(1);

    // Retry Step 2 after definitive 409 -> MUST generate a NEW step2OpId, then hits 503 uncertain
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityRetrySecondStep }),
    );
    expect(await screen.findByText(es.patterns.form.uncertainDescription)).toBeTruthy();
    expect(step2OpIds).toHaveLength(2);
    expect(step2OpIds[1]).not.toBe(step2OpIds[0]);

    // Retry Step 2 after uncertain 503 -> MUST preserve the SAME step2OpId
    await userEvent.click(
      screen.getByRole("button", { name: es.catalog.rates.newValidityRetrySecondStep }),
    );
    await screen.findByText(/31 ene 2027 y la nueva inicia el 1 feb 2027/);
    expect(step2OpIds).toHaveLength(3);
    expect(step2OpIds[2]).toBe(step2OpIds[1]);
  });

  it("shows AgencyPicker error with retry when active agencies fail to load", async () => {
    let failAgencyPicker = true;
    const listAgenciesMock = vi.fn().mockImplementation(async (_actor, filters) => {
      // Directory loads without `active` filter; AgencyPicker queries `active: "true"`
      if (filters.active === "true" && failAgencyPicker) {
        throw new Error("Fallo carga de agencias");
      }
      return { data: [activeAgency], page: 1, has_more: false };
    });

    const mocks = buildMockApis({
      parties: { listAgencies: listAgenciesMock },
    });

    renderWithRatesRouter(({ search, setSearch }) => (
      <TransferRatesSection
        ratesApi={mocks.ratesApi}
        catalogApi={mocks.catalogApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("45.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createRate }));
    const createEditor = await screen.findByRole("region", {
      name: es.catalog.rates.createHeading,
    });

    expect(await within(createEditor).findByText(es.catalog.rates.agencyPickerError)).toBeTruthy();
    expect(within(createEditor).queryByText(es.catalog.rates.agencyPickerLoading)).toBeNull();

    failAgencyPicker = false;
    await userEvent.click(
      within(createEditor).getByRole("button", { name: es.catalog.actions.retry }),
    );
    const agencySelect = within(createEditor).getByLabelText(
      es.catalog.rates.agencyPickerSelectLabel,
    );
    await within(agencySelect).findByRole("option", { name: "Viajes Caribe" });
  });
});
