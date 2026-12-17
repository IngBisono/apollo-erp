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
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartyAgencyRead, PartyContactRead } from "../src/api/parties-api";
import type { RatesApi, TransferRateOption } from "../src/api/rates-api";
import type {
  Reservation,
  ReservationRepresentative,
  ReservationsApi,
  ReservationVoucher,
} from "../src/api/reservations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { visibleBusinessSections } from "../src/app/navigation";
import { ReservationsPage } from "../src/app/pages/ReservationsPage";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { ReservationDetailView } from "../src/features/reservations/ReservationDetailView";
import { ReservationFormView } from "../src/features/reservations/ReservationFormView";
import { ReservationsListView } from "../src/features/reservations/ReservationsListView";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  resolvePlaceZoneOnDate,
  todayInSantoDomingo,
} from "../src/features/reservations/santo-domingo-time";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  createDefaultReservationsUrlSearch,
  parseReservationsUrlSearch,
  type ReservationsUrlSearch,
  serializeReservationsUrlSearch,
} from "../src/lib/url-filters";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const adminMembership: Membership = {
  id: "12345678-1234-4123-8123-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 4,
  additional_package: null,
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "reservations.write",
    "sales.view",
    "finance.view",
    "operations.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const reservationsReadOnlyMembership: Membership = {
  id: "22345678-1234-4123-8123-123456789abc",
  profile: "reservations",
  label: "Reservaciones Lectura",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const salesMembership: Membership = {
  id: "32345678-1234-4123-8123-123456789abc",
  profile: "sales",
  label: "Ventas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const financeMembership: Membership = {
  id: "42345678-1234-4123-8123-123456789abc",
  profile: "finance",
  label: "Finanzas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["finance.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const operationsMembership: Membership = {
  id: "52345678-1234-4123-8123-123456789abc",
  profile: "operations",
  label: "Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const airportOrigin: CatalogPlace = {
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

const zoneBavaroId = "22222222-2222-4222-8222-222222222221";

const hotelWithZone: CatalogPlace = {
  id: "11111111-1111-4111-8111-111111111122",
  type: "lodging",
  name: "Hotel Sol Bávaro",
  iata_code: null,
  aliases: [],
  access_instructions: "Puerta lobby A",
  active: true,
  revision: 1,
  zone_assignments: [{ zone_id: zoneBavaroId, starts_on: "2026-01-01", ends_on: null }],
};

const hotelWithoutZone: CatalogPlace = {
  id: "11111111-1111-4111-8111-111111111133",
  type: "lodging",
  name: "Villa Sin Zona",
  iata_code: null,
  aliases: [],
  access_instructions: null,
  active: true,
  revision: 1,
  zone_assignments: [],
};

const agencyRequired: PartyAgencyRead = {
  id: "33333333-3333-4333-8333-333333333331",
  partner_id: 101,
  active: true,
  revision: 1,
  reference_policy: "required",
  name: "Viajes Caribe",
  email: null,
  phone: null,
  tax_id: "101202303",
  partner_version: "v1",
  partner_status: "available",
  available: true,
};

const agencyOptional: PartyAgencyRead = {
  ...agencyRequired,
  id: "33333333-3333-4333-8333-333333333332",
  partner_id: 102,
  reference_policy: "optional",
  name: "Sol Tours",
};

const agencyUnused: PartyAgencyRead = {
  ...agencyRequired,
  id: "33333333-3333-4333-8333-333333333333",
  partner_id: 103,
  reference_policy: "unused",
  name: "Destinos Directos",
};

const agencyContact: PartyContactRead = {
  id: "66666666-6666-4666-8666-666666666661",
  agency_id: agencyRequired.id,
  partner_id: 201,
  active: true,
  revision: 1,
  name: "Laura Méndez",
  email: "laura@example.invalid",
  phone: "809-555-0100",
  partner_version: "v1",
  partner_status: "available",
  available: true,
};

const representativeMember: ReservationRepresentative = {
  id: 19,
  name: "Diego Morales",
};

const singleRateOption: TransferRateOption = {
  id: "44444444-4444-4444-8444-444444444441",
  revision: 1,
  amount: "55.00",
  charge_unit: "service",
  currency: "USD",
  vehicle: "Van Ejecutiva",
  max_passengers: 6,
};

const sampleReservation: Reservation = {
  id: "77777777-7777-4777-8777-777777777771",
  code: "R-0001",
  type: "transfer",
  branch_id: "puj-01",
  holder_name: "Elena Navarro",
  email: "elena@example.invalid",
  phone: "809-555-0123",
  adults: 2,
  children: 1,
  infants: 0,
  members: ["Marco Navarro", "Lucas Navarro"],
  language: "es",
  public_notes: "Cartel con nombre en llegada.",
  internal_notes: "SECRETO INTERNO NO IMPRIMIR",
  source: "agency",
  channel: "b2b",
  agency_id: agencyRequired.id,
  agency_name: agencyRequired.name,
  contact_id: agencyContact.id,
  agency_reference: "REF-884",
  representative_user_id: null,
  revision: 1,
  routes: [
    {
      id: "88888888-8888-4888-8888-888888888881",
      origin_id: airportOrigin.id,
      origin_name: airportOrigin.name,
      destination_id: hotelWithZone.id,
      destination_name: hotelWithZone.name,
      classification: "arrival",
      mode: "private",
      scheduled_at: "2026-12-20T14:30:00-04:00",
      business_date: "2026-12-20",
      flight: "AA 1042",
      zone_id: zoneBavaroId,
      rate_status: "authorized",
      rate: {
        id: singleRateOption.id,
        revision: 1,
        amount: "55.00",
        charge_unit: "service",
        currency: "USD",
        vehicle: "Van Ejecutiva",
        max_passengers: 6,
      },
      total: "55.00",
      total_status: "calculated",
    },
  ],
};

const sampleVoucher: ReservationVoucher = {
  code: "R-0001",
  revision: 1,
  holder_name: "Elena Navarro",
  members: ["Marco Navarro", "Lucas Navarro"],
  adults: 2,
  children: 1,
  infants: 0,
  public_notes: "Cartel con nombre en llegada.",
  agency_name: agencyRequired.name,
  agency_reference: "REF-884",
  routes: [
    {
      classification: "arrival",
      mode: "private",
      origin_name: airportOrigin.name,
      destination_name: hotelWithZone.name,
      scheduled_at: "2026-12-20T14:30:00-04:00",
      flight: "AA 1042",
    },
  ],
};

function createFakeAuthGateway(membership: Membership): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-synth",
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

function ReservationRouterHarness({
  renderUi,
}: {
  renderUi: (ctx: {
    search: ReservationsUrlSearch;
    setSearch: (next: ReservationsUrlSearch) => void;
  }) => ReactNode;
}) {
  const [search, setSearch] = useState<ReservationsUrlSearch>(() =>
    createDefaultReservationsUrlSearch(),
  );
  return <>{renderUi({ search, setSearch })}</>;
}

function renderWithReservationRouter(
  ui: (ctx: {
    search: ReservationsUrlSearch;
    setSearch: (next: ReservationsUrlSearch) => void;
  }) => ReactNode,
  initialEntry = "/app/reservaciones",
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
  const renderComponent = () => <ReservationRouterHarness renderUi={ui} />;
  const routes = [
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones",
      component: renderComponent,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones/nueva",
      component: renderComponent,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones/$reservationId",
      component: renderComponent,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones/$reservationId/editar",
      component: renderComponent,
    }),
  ];
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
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
  reservations?: Partial<ReservationsApi>;
  catalog?: Partial<CatalogApi>;
  parties?: Partial<PartiesApi>;
  rates?: Partial<RatesApi>;
}) {
  const fallbackAgencyDetail: PartyAgencyRead = { ...agencyRequired };
  const agencies = [agencyRequired, agencyOptional, agencyUnused];
  const agencyDetails = new Map<string, PartyAgencyRead>(agencies.map((a) => [a.id, a]));

  const catalogApi: CatalogApi = {
    listZones: vi.fn().mockResolvedValue({
      data: [{ id: zoneBavaroId, code: "PUJ-BAV", name: "Bávaro", active: true, revision: 1 }],
      page: 1,
      has_more: false,
    }),
    getZone: vi.fn(),
    createZone: vi.fn(),
    reviseZone: vi.fn(),
    getZoneHistory: vi.fn(),
    listPlaces: vi.fn().mockImplementation(async (_actor, filters) => {
      if (filters.type === "airport") return { data: [airportOrigin], page: 1, has_more: false };
      if (filters.type === "seaport") return { data: [], page: 1, has_more: false };
      if (filters.type === "lodging") {
        const list = [hotelWithZone, hotelWithoutZone].filter(
          (h) => !filters.q || h.name.toLowerCase().includes(filters.q.toLowerCase()),
        );
        return { data: list, page: 1, has_more: false };
      }
      return { data: [airportOrigin, hotelWithZone, hotelWithoutZone], page: 1, has_more: false };
    }),
    getPlace: vi.fn().mockImplementation(async (_actor, id) => {
      if (id === hotelWithoutZone.id) return hotelWithoutZone;
      if (id === hotelWithZone.id) return hotelWithZone;
      return airportOrigin;
    }),
    createPlace: vi.fn(),
    revisePlace: vi.fn(),
    getPlaceHistory: vi.fn(),
    ...overrides?.catalog,
  };

  const partiesApi: PartiesApi = {
    listAgencies: vi.fn().mockResolvedValue({ data: agencies, page: 1, has_more: false }),
    getAgency: vi
      .fn()
      .mockImplementation(async (_actor, id) => agencyDetails.get(id) ?? fallbackAgencyDetail),
    createAgency: vi.fn(),
    reviseAgency: vi.fn(),
    getAgencyHistory: vi.fn(),
    listContacts: vi.fn().mockResolvedValue({ data: [agencyContact], page: 1, has_more: false }),
    getContact: vi.fn().mockResolvedValue(agencyContact),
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
    listTransferRates: vi.fn(),
    getTransferRate: vi.fn(),
    createTransferRate: vi.fn(),
    reviseTransferRate: vi.fn(),
    getTransferRateHistory: vi.fn(),
    getTransferRateOptions: vi.fn().mockResolvedValue({ data: [singleRateOption] }),
    ...overrides?.rates,
  };

  const reservationsApi: ReservationsApi = {
    listReservations: vi
      .fn()
      .mockResolvedValue({ data: [sampleReservation], page: 1, has_more: false }),
    listRepresentatives: vi.fn().mockResolvedValue([representativeMember]),
    getReservation: vi.fn().mockResolvedValue(sampleReservation),
    getReservationVoucher: vi.fn().mockResolvedValue(sampleVoucher),
    getReservationHistory: vi.fn().mockResolvedValue({
      data: [
        {
          operation_id: "op-hist-1",
          entity_id: sampleReservation.id,
          actor_user_id: 7,
          actor_name: "Sofía Peña",
          before: null,
          after: sampleReservation,
          occurred_at: "2026-12-17T11:00:00Z",
        },
      ],
      page: 1,
      has_more: false,
    }),
    createReservation: vi.fn().mockResolvedValue({ ...sampleReservation, code: "R-0099" }),
    reviseReservation: vi.fn().mockResolvedValue({ ...sampleReservation, revision: 2 }),
    ...overrides?.reservations,
  };

  return { catalogApi, partiesApi, ratesApi, reservationsApi };
}

describe("F16c pure timezone converter & privacy URL filters", () => {
  it("converts business date & time to -04:00 identically across two simulated browser timezones", () => {
    const prevTz = process.env.TZ;
    try {
      process.env.TZ = "America/Los_Angeles";
      const instantWest = composeSantoDomingoInstant("2026-12-20", "23:15");
      const backWest = extractSantoDomingoDateTime("2026-12-21T03:15:00Z");

      process.env.TZ = "Asia/Tokyo";
      const instantEast = composeSantoDomingoInstant("2026-12-20", "23:15");
      const backEast = extractSantoDomingoDateTime("2026-12-21T03:15:00Z");

      expect(instantWest).toBe("2026-12-20T23:15:00-04:00");
      expect(instantEast).toBe("2026-12-20T23:15:00-04:00");
      expect(backWest).toEqual({ date: "2026-12-20", time: "23:15" });
      expect(backEast).toEqual({ date: "2026-12-20", time: "23:15" });
    } finally {
      process.env.TZ = prevTz;
    }

    expect(
      resolvePlaceZoneOnDate(
        [
          { zone_id: "z-1", starts_on: "2026-12-01", ends_on: "2026-12-20" },
          { zone_id: "z-2", starts_on: "2026-12-20", ends_on: null },
        ],
        "2026-12-19",
      ),
    ).toBe("z-1");
    expect(
      resolvePlaceZoneOnDate(
        [
          { zone_id: "z-1", starts_on: "2026-12-01", ends_on: "2026-12-20" },
          { zone_id: "z-2", starts_on: "2026-12-20", ends_on: null },
        ],
        "2026-12-20",
      ),
    ).toBe("z-2");
  });

  it("defaults date_from to today in Santo Domingo and strips sensitive fields from URL search", () => {
    const today = todayInSantoDomingo();
    const parsedDefault = parseReservationsUrlSearch(
      "?email=secret@invalid&phone=8095550000&public_notes=x&internal_notes=y&members=a&holder=Ana&rate_status=pending",
    );
    expect(parsedDefault).toEqual({
      date_from: today,
      all_dates: false,
      date_to: "",
      code: "",
      holder: "Ana",
      agency_id: "all",
      mode: "all",
      rate_status: "pending",
      page: 1,
    });
    const serialized = serializeReservationsUrlSearch(parsedDefault);
    expect(serialized).toEqual({ holder: "Ana", rate_status: "pending" });
    expect(JSON.stringify(serialized)).not.toContain("secret@invalid");
    expect(JSON.stringify(serialized)).not.toContain("8095550000");
  });
});

describe("F16c permissions, list, create (B2B/B2C & 3 policies), pricing, conflicts, uncertain, edit & voucher print", () => {
  it("hides Reservaciones from sales, finance and operations and blocks direct URLs with zero requests", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error("Should never fetch"));
    vi.stubGlobal("fetch", fetchSpy);

    for (const membership of [salesMembership, financeMembership, operationsMembership]) {
      expect(visibleBusinessSections(membership).some((s) => s.id === "reservations")).toBe(false);
      renderWithReservationRouter(
        () => (
          <ReservationsPage
            authGateway={createFakeAuthGateway(membership)}
            view={{ kind: "create" }}
          />
        ),
        "/app/reservaciones/nueva",
      );
      expect(await screen.findByText(es.reservations.accessDeniedTitle)).toBeTruthy();
      cleanup();
    }

    // Read-only Reservations profile blocked on /nueva and /editar without writes/representatives fetches
    renderWithReservationRouter(
      () => (
        <ReservationsPage
          authGateway={createFakeAuthGateway(reservationsReadOnlyMembership)}
          view={{ kind: "create" }}
        />
      ),
      "/app/reservaciones/nueva",
    );
    expect(await screen.findByText(es.reservations.writeDeniedTitle)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders list with default RD today filter, Tarifa pendiente shortcut, and rule_pending/rate_pending labels + 404 branch message", async () => {
    const rulePendingRow: Reservation = {
      ...sampleReservation,
      id: "77777777-7777-4777-8777-777777777772",
      code: "R-0002",
      routes: [
        {
          ...sampleReservation.routes[0],
          total: null,
          total_status: "rule_pending",
        },
      ],
    };
    const ratePendingRow: Reservation = {
      ...sampleReservation,
      id: "77777777-7777-4777-8777-777777777773",
      code: "R-0003",
      routes: [
        {
          ...sampleReservation.routes[0],
          rate_status: "pending",
          rate: null,
          total: null,
          total_status: "rate_pending",
        },
      ],
    };
    const mocks = buildMockApis({
      reservations: {
        listReservations: vi.fn().mockResolvedValue({
          data: [sampleReservation, rulePendingRow, ratePendingRow],
          page: 1,
          has_more: false,
        }),
        getReservation: vi
          .fn()
          .mockRejectedValue(new ApiRequestError(404, "not_found", "No encontrado")),
      },
    });

    renderWithReservationRouter(({ search, setSearch }) => (
      <ReservationsListView
        reservationsApi={mocks.reservationsApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        search={search}
        onSearchChange={setSearch}
      />
    ));

    const tableRegion = await screen.findByRole("region", { name: es.reservations.tableTitle });
    expect(await within(tableRegion).findByText("55.00 USD")).toBeTruthy();
    expect(within(tableRegion).getByText(es.reservations.pricing.totalRulePending)).toBeTruthy();
    expect(within(tableRegion).getByText(es.reservations.pricing.ratePendingBadge)).toBeTruthy();
    expect(mocks.reservationsApi.listReservations).toHaveBeenCalledWith(
      adminMembership,
      expect.objectContaining({ date_from: todayInSantoDomingo() }),
      expect.any(AbortSignal),
    );

    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.pendingRateTrayAction }),
    );
    await waitFor(() =>
      expect(mocks.reservationsApi.listReservations).toHaveBeenLastCalledWith(
        adminMembership,
        expect.objectContaining({ rate_status: "pending" }),
        expect.any(AbortSignal),
      ),
    );

    cleanup();
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          reservationId="missing-id"
        />
      ),
      "/app/reservaciones/missing-id",
    );
    expect(await screen.findByText(es.reservations.notFoundDescription)).toBeTruthy();
  });

  it("handles B2B 3 reference policies, requires holder, cleans incompatible source fields, does NOT preselect single rate option, invalidates rate on param change, and supports B2C & Crear otra", async () => {
    const mocks = buildMockApis();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          mode="create"
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      "/app/reservaciones/nueva",
    );

    // Origin + Lodging + save without holder -> blocks client-side
    const originSelect = await screen.findByLabelText(es.reservations.form.fields.origin_id);
    await within(originSelect).findByRole("option", { name: airportOrigin.name });
    await userEvent.selectOptions(originSelect, airportOrigin.id);

    const lodgingSelect = screen.getByLabelText(es.reservations.lodgingPicker.selectLabel);
    await within(lodgingSelect).findByRole("option", { name: hotelWithZone.name });
    await userEvent.selectOptions(lodgingSelect, hotelWithZone.id);

    // Agency required -> reference mandatory
    const agencySelect = screen.getByLabelText(es.catalog.rates.agencyPickerSelectLabel);
    await within(agencySelect).findByRole("option", { name: agencyRequired.name ?? "" });
    await userEvent.selectOptions(agencySelect, agencyRequired.id);

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.reservations.form.validation.holderRequired)).toBeTruthy();
    expect(screen.getByText(es.reservations.form.validation.agencyReferenceRequired)).toBeTruthy();
    expect(mocks.reservationsApi.createReservation).not.toHaveBeenCalled();

    // Check optional and unused reference policies
    await userEvent.selectOptions(agencySelect, agencyUnused.id);
    expect(await screen.findByText(es.reservations.form.agencyReferenceUnusedNotice)).toBeTruthy();
    expect(screen.queryByLabelText(/Referencia de la agencia/)).toBeNull();

    await userEvent.selectOptions(agencySelect, agencyOptional.id);
    expect(await screen.findByText(es.reservations.form.agencyReferenceOptionalHint)).toBeTruthy();

    // Switching to Representative cleans agency fields with notice; switching to Office cleans rep
    await userEvent.click(
      screen.getByRole("radio", { name: es.reservations.sources.representative }),
    );
    expect(
      await screen.findByText(es.reservations.form.sourceCleanedNotice.agencyToOther),
    ).toBeTruthy();
    const repSelect = screen.getByLabelText(es.reservations.form.fields.representative_user_id);
    await within(repSelect).findByRole("option", { name: representativeMember.name });
    await userEvent.selectOptions(repSelect, String(representativeMember.id));

    await userEvent.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    expect(
      await screen.findByText(es.reservations.form.sourceCleanedNotice.repToOther),
    ).toBeTruthy();

    // Rate options appeared for office -> SINGLE option is NOT preselected!
    const rateRadio = await screen.findByRole("radio", { name: /Van Ejecutiva/ });
    expect((rateRadio as HTMLInputElement).checked).toBe(false);
    await userEvent.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Luis Jiménez",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(
      (await screen.findAllByText(es.reservations.form.rateSelectionRequiredError)).length,
    ).toBeGreaterThan(0);

    // Select the rate, then change passengers -> rate selection invalidates and queries options again!
    await userEvent.click(rateRadio);
    expect((rateRadio as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Tarifa seleccionada: 55\.00 USD por vehículo/)).toBeTruthy();
    const adultsInput = screen.getByLabelText(es.reservations.form.fields.adults);
    await userEvent.clear(adultsInput);
    await userEvent.type(adultsInput, "2");
    await waitFor(() =>
      expect(mocks.ratesApi.getTransferRateOptions).toHaveBeenLastCalledWith(
        adminMembership,
        expect.objectContaining({ passengers: 2 }),
        expect.any(AbortSignal),
      ),
    );
    expect((screen.getByRole("radio", { name: /Van Ejecutiva/ }) as HTMLInputElement).checked).toBe(
      false,
    );

    // Non-blocking companions explanation & submit succeeds -> shows R-0099 & "Crear otra"
    expect(screen.getByText(/se esperan 1 acompañante\(s\)/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.reservations.form.createdTitle("R-0099"))).toBeTruthy();
    expect(mocks.reservationsApi.createReservation).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.actions.createAnother }),
    );
    expect(
      await screen.findByRole("heading", { name: es.reservations.form.createHeading }),
    ).toBeTruthy();
  });

  it("handles lodging without zone and empty rate options (pending), all 409 rate conflicts + revision conflict, and uncertain retry with same operation_id", async () => {
    const createOps: string[] = [];
    const getOptionsMock = vi
      .fn<RatesApi["getTransferRateOptions"]>()
      .mockResolvedValueOnce({ data: [singleRateOption] })
      .mockResolvedValueOnce({ data: [singleRateOption] })
      .mockResolvedValue({ data: [] });

    const createReservationMock = vi
      .fn<ReservationsApi["createReservation"]>()
      .mockImplementation(async (_a, _c, input) => {
        createOps.push(input.operation_id);
        if (createOps.length === 1) {
          throw new ApiRequestError(409, "rate_changed", "Cambió tarifa");
        }
        if (createOps.length === 2) {
          throw new ApiRequestError(409, "rate_available", "Hay tarifas");
        }
        if (createOps.length === 3) {
          throw new ApiRequestError(503, "unavailable", "Red caída", { uncertain: true });
        }
        return { ...sampleReservation, code: "R-0100" };
      });

    const mocks = buildMockApis({
      rates: { getTransferRateOptions: getOptionsMock },
      reservations: { createReservation: createReservationMock },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          mode="create"
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      "/app/reservaciones/nueva",
    );

    const originSelect = await screen.findByLabelText(es.reservations.form.fields.origin_id);
    await within(originSelect).findByRole("option", { name: airportOrigin.name });
    await userEvent.selectOptions(originSelect, airportOrigin.id);

    const lodgingSelect = screen.getByLabelText(es.reservations.lodgingPicker.selectLabel);
    await within(lodgingSelect).findByRole("option", { name: hotelWithoutZone.name });
    await userEvent.selectOptions(lodgingSelect, hotelWithoutZone.id);
    expect(await screen.findByText(es.reservations.form.lodgingNoZoneNotice)).toBeTruthy();

    // Switch to lodging with zone
    await userEvent.selectOptions(lodgingSelect, hotelWithZone.id);
    await userEvent.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    await userEvent.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Claudia Pérez",
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));

    // 1st submit -> 409 rate_changed preserves typed holder_name
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(
      (await screen.findAllByText(es.reservations.form.conflicts.rate_changed)).length,
    ).toBeGreaterThan(0);
    expect(
      (screen.getByLabelText(es.reservations.form.fields.holder_name) as HTMLInputElement).value,
    ).toBe("Claudia Pérez");

    // 2nd submit with pending after empty options -> mock rate_available -> reloads options
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(
      (await screen.findAllByText(es.reservations.form.conflicts.rate_available)).length,
    ).toBeGreaterThan(0);

    // Next options fetch returned [] -> pending mode ready to save -> 503 uncertain -> retry reuses exact operation_id!
    await screen.findByText(/La reservación se guardará como Tarifa pendiente/);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    expect(await screen.findByText(es.reservations.form.createdTitle("R-0100"))).toBeTruthy();
    expect(createOps[2]).toBe(createOps[3]);
  });

  it("keeps frozen rate on edit when pricing inputs are unchanged, handles rate_selection_required, service_in_progress & conflict 409", async () => {
    const reviseMock = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockRejectedValueOnce(new ApiRequestError(409, "service_in_progress", "Servicio en curso"))
      .mockRejectedValueOnce(new ApiRequestError(409, "rate_selection_required", "Requiere elegir"))
      .mockResolvedValueOnce({ ...sampleReservation, revision: 2 });

    const mocks = buildMockApis({
      reservations: { reviseReservation: reviseMock },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          mode="edit"
          reservationId={sampleReservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );

    expect(await screen.findByText(es.reservations.form.keepFrozenNotice)).toBeTruthy();
    expect(mocks.ratesApi.getTransferRateOptions).not.toHaveBeenCalled();

    // Edit non-pricing field (flight) -> hits service_in_progress -> explains editable vs locked fields & keeps draft
    const flightInput = screen.getByLabelText(es.reservations.form.fields.flight);
    await userEvent.clear(flightInput);
    await userEvent.type(flightInput, "DL 890");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(reviseMock.mock.calls[0][3].routes[0].rate).toEqual({ choice: "keep" });
    expect(
      (await screen.findAllByText(es.reservations.form.conflicts.service_in_progress)).length,
    ).toBeGreaterThan(0);
    expect((flightInput as HTMLInputElement).value).toBe("DL 890");

    // Next attempt hits simulated rate_selection_required -> preserves flight, loads options
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(
      (await screen.findAllByText(es.reservations.form.conflicts.rate_selection_required)).length,
    ).toBeGreaterThan(0);

    // Choose option and save successfully
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(reviseMock).toHaveBeenCalledTimes(3));
    expect(reviseMock.mock.calls[2][3].routes[0].rate).toEqual({
      choice: "authorized",
      id: singleRateOption.id,
      revision: 1,
    });
  });

  it("handles 409 revision conflict preserving draft, showing comparison and reloading latest version", async () => {
    const updatedServerReservation: Reservation = {
      ...sampleReservation,
      revision: 2,
      public_notes: "Versión actualizada en servidor",
    };
    const getReservationMock = vi
      .fn<ReservationsApi["getReservation"]>()
      .mockResolvedValueOnce(sampleReservation)
      .mockResolvedValue(updatedServerReservation);

    const reviseMock = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "conflict", "Conflicto de revisión", { currentRevision: 2 }),
      )
      .mockResolvedValueOnce({ ...updatedServerReservation, revision: 3 });

    const mocks = buildMockApis({
      reservations: {
        getReservation: getReservationMock,
        reviseReservation: reviseMock,
      },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          mode="edit"
          reservationId={sampleReservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );

    const publicNotesInput = await screen.findByLabelText<HTMLTextAreaElement>(
      es.reservations.form.fields.public_notes,
    );
    await userEvent.clear(publicNotesInput);
    await userEvent.type(publicNotesInput, "Borrador local del operador");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(await screen.findByText("Versión actualizada en servidor")).toBeTruthy();
    expect(publicNotesInput.value).toBe("Borrador local del operador");

    // Reload latest discards typed draft and updates form to revision 2
    await userEvent.click(screen.getByRole("button", { name: es.patterns.conflict.reloadAction }));
    await waitFor(() =>
      expect(
        screen.getByLabelText<HTMLTextAreaElement>(es.reservations.form.fields.public_notes).value,
      ).toBe("Versión actualizada en servidor"),
    );
  });

  it("renders voucher preview exclusively from /voucher (no internal notes, prices, or contact emails) with print container isolation", async () => {
    const mocks = buildMockApis();
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          reservationId={sampleReservation.id}
        />
      ),
      `/app/reservaciones/${sampleReservation.id}`,
    );

    // Internal notes appear inside .no-print detail section, NEVER inside .print-voucher-only voucher card
    expect(await screen.findByText("SECRETO INTERNO NO IMPRIMIR")).toBeTruthy();
    const voucherSection = await screen.findByRole("article", { name: "R-0001" });
    expect(voucherSection.classList.contains("print-voucher-only")).toBe(true);
    expect(within(voucherSection).getByText("Cartel con nombre en llegada.")).toBeTruthy();
    expect(within(voucherSection).queryByText("SECRETO INTERNO NO IMPRIMIR")).toBeNull();
    expect(within(voucherSection).queryByText("55.00 USD")).toBeNull();
    expect(within(voucherSection).queryByText("elena@example.invalid")).toBeNull();

    // History button opens audit log with actor_name
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText("Sofía Peña")).toBeTruthy();
  });
});
