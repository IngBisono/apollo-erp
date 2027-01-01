// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EXCURSION_DATE,
  EXCURSION_ID,
  EXCURSION_NAME,
  EXCURSION_SHIFT,
  excursionProduct,
  PERSON_RATE_ID,
  personExcursionRate,
  quoteExcursionRate,
  SHIFT_ID,
  SUPPLIERS,
  UNIT_RATE_ID,
  unitExcursionRate,
} from "../e2e/reservations-fixture";
import type { CatalogApi, CatalogPlace } from "../src/api/catalog-api";
import {
  createExcursionRatesApi,
  type ExcursionRateOption,
  type ExcursionRatesApi,
} from "../src/api/excursion-rates-api";
import type { ExcursionsApi, ExcursionUnavailabilityReason } from "../src/api/excursions-api";
import { createExcursionsApi } from "../src/api/excursions-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartyAgencyRead, PartyContactRead } from "../src/api/parties-api";
import type { RatesApi, TransferRateOption } from "../src/api/rates-api";
import type {
  ExcursionReservation,
  Reservation,
  ReservationOperationalStatus,
  ReservationRepresentative,
  ReservationRevision,
  ReservationRoute,
  ReservationServiceOperationalState,
  ReservationSnapshot,
  ReservationsApi,
  ReservationVoucher,
  ReservationVoucherIssue,
  TransferReservationCreate,
} from "../src/api/reservations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { visibleBusinessSections } from "../src/app/navigation";
import { ReservationsPage } from "../src/app/pages/ReservationsPage";
import { scopedQueryKey } from "../src/app/query-client";
import { createBusinessRouter } from "../src/app/router";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { LodgingPicker } from "../src/features/reservations/LodgingPicker";
import { ReservationDetailView } from "../src/features/reservations/ReservationDetailView";
import { ReservationFormView } from "../src/features/reservations/ReservationFormView";
import { ReservationsListView } from "../src/features/reservations/ReservationsListView";
import { ReservationVoucherPreview } from "../src/features/reservations/ReservationVoucherPreview";
import {
  buildReservationConflictComparison,
  formatReservationChangeSummary,
  formatReservationTotal,
  reservationRouteScheduleLabel,
  reservationToFormValues,
} from "../src/features/reservations/reservation-helpers";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
  msUntilNextSantoDomingoMidnight,
  resolvePlaceZoneOnDate,
  todayInSantoDomingo,
} from "../src/features/reservations/santo-domingo-time";
import { es } from "../src/i18n/es";
import { ApiRequestError, parseApiFailure } from "../src/lib/server-errors";
import {
  createDefaultReservationsUrlSearch,
  parseReservationsUrlSearch,
  parseReservationType,
  type ReservationsUrlSearch,
  serializeReservationsUrlSearch,
} from "../src/lib/url-filters";
import { voucherDetails } from "./voucher-fixture";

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
  child_amount: null,
  infant_amount: null,
  charge_unit: "service",
  currency: "USD",
  vehicle: "Van Ejecutiva",
  max_passengers: 6,
};

const inheritedRouteTravelers = {
  lead_name: null,
  adults: null,
  children: null,
  infants: null,
  effective: { lead_name: "Elena Navarro", adults: 2, children: 1, infants: 0 },
};

const sampleReservation: Reservation = {
  id: "77777777-7777-4777-8777-777777777771",
  code: "R-0001",
  status: "active",
  status_reason: null,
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
      kind: "arrival",
      ...inheritedRouteTravelers,
      mode: "private",
      scheduled_at: "2026-12-20T14:30:00-04:00",
      business_date: "2026-12-20",
      flight: "AA 1042",
      flight_departure_at: null,
      zone_id: zoneBavaroId,
      rate_status: "authorized",
      rate: {
        id: singleRateOption.id,
        revision: 1,
        amount: "55.00",
        child_amount: null,
        infant_amount: null,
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
  ...voucherDetails,
  type: "transfer",
  code: "R-0001",
  status: "active",
  revision: 1,
  holder_name: "Elena Navarro",
  holder_phone: "809-555-0177",
  holder_email: "elena@example.invalid",
  language: "es",
  members: ["Marco Navarro", "Lucas Navarro"],
  adults: 2,
  children: 1,
  infants: 0,
  public_notes: "Cartel con nombre en llegada.",
  agency_name: agencyRequired.name,
  agency_reference: "REF-884",
  routes: [
    {
      kind: "arrival",
      mode: "private",
      origin_name: airportOrigin.name,
      origin_zone_name: null,
      destination_name: hotelWithZone.name,
      destination_zone_name: "Bávaro",
      scheduled_at: "2026-12-20T14:30:00-04:00",
      flight: "AA 1042",
      flight_departure_at: null,
      lead_name: null,
      passengers: null,
    },
  ],
};

const sampleIssue: ReservationVoucherIssue = {
  id: "77777777-7777-4777-8777-777777777777",
  reservation_id: sampleReservation.id,
  revision: 1,
  issued_at: "2026-12-17T12:00:00+00:00",
};

function requireTransferRevision(command: ReservationRevision) {
  if (command.type !== "transfer") throw new Error("Expected a transfer revision");
  return command;
}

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
  prepare?: (queryClient: QueryClient) => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  prepare?.(queryClient);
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
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones/$reservationId/reactivar",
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
    getReservationCalendar: vi.fn().mockResolvedValue([]),
    listReservationCalendarDay: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    listRepresentatives: vi.fn().mockResolvedValue([representativeMember]),
    getReservation: vi.fn().mockResolvedValue(sampleReservation),
    getReservationOperationalStatus: vi.fn().mockResolvedValue({
      reservation_id: sampleReservation.id,
      type: "transfer",
      routes:
        sampleReservation.type === "transfer"
          ? sampleReservation.routes.map((route) => ({
              route_id: route.id,
              operational: {
                mission: "open",
                planning_status: "unassigned",
                execution_status: "pending",
              },
            }))
          : [],
    }),
    getReservationVoucher: vi.fn().mockResolvedValue(sampleVoucher),
    issueReservationVoucher: vi.fn().mockResolvedValue(sampleIssue),
    downloadReservationVoucher: vi.fn().mockResolvedValue(new Blob(["%PDF-"])),
    getVoucherSettings: vi.fn(),
    saveVoucherSettings: vi.fn(),
    getVoucherSettingsHistory: vi.fn(),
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
    reactivateReservation: vi.fn().mockResolvedValue({ ...sampleReservation, revision: 3 }),
    suspendReservation: vi
      .fn()
      .mockResolvedValue({ ...sampleReservation, status: "suspended", revision: 2 }),
    cancelReservation: vi
      .fn()
      .mockResolvedValue({ ...sampleReservation, status: "cancelled", revision: 2 }),
    restoreReservation: vi.fn().mockResolvedValue({ ...sampleReservation, revision: 3 }),
    ...overrides?.reservations,
  };

  return { catalogApi, partiesApi, ratesApi, reservationsApi };
}

describe("F22c excursion reservations", () => {
  const c = es.reservations.excursion;
  const { routes: _routes, ...header } = sampleReservation;
  const reservation: ExcursionReservation = {
    ...header,
    type: "excursion",
    source: "office",
    channel: "b2c",
    adults: 1,
    children: 0,
    agency_id: null,
    agency_name: null,
    agency_reference: null,
    contact_id: null,
    members: [],
    excursion: {
      excursion_id: EXCURSION_ID,
      excursion_name: EXCURSION_NAME,
      service_date: EXCURSION_DATE,
      shift_id: SHIFT_ID,
      shift_name: "Mañana",
      shift_time: "08:00",
      lodging_id: hotelWithZone.id,
      supplier_id: SUPPLIERS[0].id,
      details: "Muestra inicial",
      pickup: {
        time: "07:30",
        location: "Lobby",
        instructions: "Recepción",
        configured_time: "07:30",
        configured_location: "Lobby",
        time_overridden: false,
        location_overridden: false,
        configuration_id: null,
        configuration_revision: null,
        pending: false,
      },
      rate_status: "pending",
      rate: null,
      lines: [],
      total: null,
      total_status: "rate_pending",
    },
  };
  const activeReservation = reservation;
  const pricedReservation: ExcursionReservation = {
    ...reservation,
    excursion: {
      ...reservation.excursion,
      rate_status: "authorized",
      rate: {
        id: singleRateOption.id,
        revision: 1,
        amount: "0.00",
        child_amount: null,
        infant_amount: null,
        charge_unit: "person",
        currency: "USD",
        max_passengers: null,
        unit_name: null,
        unit_capacity: null,
        units: null,
      },
      lines: [{ concept: "adult", quantity: 1, unit_amount: "0.00", subtotal: "0.00" }],
      total: "0.00",
      total_status: "calculated",
    },
  };
  function open(
    options: {
      edit?: boolean;
      reactivate?: boolean;
      noType?: boolean;
      hidden?: boolean;
      inactive?: boolean;
      reasons?: ExcursionUnavailabilityReason[];
      error?: ApiRequestError;
      priced?: boolean;
      saved?: ExcursionReservation;
      rates?: readonly Omit<ExcursionRateOption, "quote">[];
    } = {},
  ) {
    const saved = options.saved ?? (options.priced ? pricedReservation : activeReservation);
    const { reactivate, noType, hidden, inactive, reasons = [], error } = options;
    const edit = options.edit || reactivate;
    const reservation: ExcursionReservation = reactivate
      ? { ...saved, status: "suspended" }
      : saved;
    const backend = buildMockApis({
      reservations: {
        getReservation: vi
          .fn()
          .mockResolvedValueOnce(reservation)
          .mockResolvedValue({
            ...reservation,
            revision: 2,
            excursion: { ...reservation.excursion, details: "Muestra del servidor" },
          }),
        createReservation: error
          ? vi.fn().mockRejectedValue(error)
          : vi.fn().mockResolvedValue(reservation),
        reviseReservation: error
          ? vi.fn().mockRejectedValue(error)
          : vi.fn().mockResolvedValue({ ...reservation, revision: 2 }),
        reactivateReservation: error
          ? vi.fn().mockRejectedValue(error)
          : vi.fn().mockResolvedValue({ ...saved, revision: 2 }),
      },
    });
    const product = { ...excursionProduct, active: !inactive };
    const excursionsApi: ExcursionsApi = {
      ...createExcursionsApi(),
      listExcursions: vi
        .fn()
        .mockResolvedValue({ data: inactive ? [] : [product], page: 1, has_more: false }),
      getExcursion: vi.fn().mockResolvedValue(product),
      checkAvailability: vi
        .fn()
        .mockResolvedValue({ available: !reasons.length, reasons, shifts: [EXCURSION_SHIFT] }),
      resolvePickup: vi
        .fn()
        .mockImplementation(async (_actor, _id, input) =>
          input.supplier_id === SUPPLIERS[1].id
            ? { pickup_time: "08:10", location: "Entrada exterior" }
            : { pickup_time: "07:30", location: "Lobby" },
        ),
    };
    const getExcursionRateOptions = vi
      .fn<ExcursionRatesApi["getExcursionRateOptions"]>()
      .mockImplementation(async (_actor, search) => ({
        data: (options.rates ?? []).map((rate) => quoteExcursionRate(rate, search)),
      }));
    const excursionRatesApi = { ...createExcursionRatesApi(), getExcursionRateOptions };
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={excursionRatesApi}
          mode={edit ? "edit" : "create"}
          reactivate={reactivate}
          initialType={noType ? undefined : "excursion"}
          reservationId={reservation.id}
          catalogApi={backend.catalogApi}
          ratesApi={backend.ratesApi}
          partiesApi={backend.partiesApi}
          reservationsApi={backend.reservationsApi}
          excursionsApi={excursionsApi}
          membership={hidden ? salesMembership : adminMembership}
          csrfToken="test-token"
        />
      ),
      edit ? `/app/reservaciones/${reservation.id}/editar` : "/app/reservaciones/nueva",
    );
    return {
      ...backend.reservationsApi,
      excursionsApi,
      getExcursionRateOptions,
      user: userEvent.setup(),
    };
  }
  const productField = () => screen.findByRole<HTMLSelectElement>("combobox", { name: c.label });
  const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label, { exact: true });
  const save = () => screen.getByRole("button", { name: es.catalog.actions.save });
  const confirmation = () =>
    screen.findByRole<HTMLInputElement>("checkbox", { name: c.pendingConfirm });

  async function fill(user: ReturnType<typeof userEvent.setup>, contact = true, confirm = true) {
    await screen.findByRole("option", { name: EXCURSION_NAME });
    await user.selectOptions(await productField(), EXCURSION_ID);
    fireEvent.change(field(c.date), { target: { value: EXCURSION_DATE } });
    await screen.findByRole("option", { name: /Mañana/ });
    await user.selectOptions(field(c.shift), SHIFT_ID);
    await user.type(field(es.reservations.form.fields.holder_name), "Persona de prueba");
    if (contact) await user.type(field(c.email), "prueba@example.invalid");
    await user.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    if (confirm) await user.click(await confirmation());
  }

  it("revalidates unchanged selections when reactivating and puts the 409 beside the date", async () => {
    const lifecycle = es.reservations.lifecycle;
    const submit = () => screen.findByRole("button", { name: lifecycle.reactivateSubmit });
    const blocked = open({ reactivate: true, reasons: ["closed_date"] });
    expect(await screen.findByText(lifecycle.reactivateNotice.excursion)).toBeTruthy();
    await waitFor(() => expect(blocked.excursionsApi.checkAvailability).toHaveBeenCalled());
    await waitFor(() => expect(field(c.date).getAttribute("aria-invalid")).toBe("true"));
    await blocked.user.click(await submit());
    expect(blocked.reactivateReservation).not.toHaveBeenCalled();

    cleanup();
    const { user, reactivateReservation } = open({
      reactivate: true,
      error: new ApiRequestError(409, "reschedule_required", "Servidor", { uncertain: false }),
    });
    await waitFor(() => expect(field(c.pickupTime).value).toBe("07:30"));
    await user.click(await submit());
    await waitFor(() => expect(reactivateReservation).toHaveBeenCalledTimes(1));
    expect(
      (await screen.findAllByText(lifecycle.conflicts.reschedule_required.excursion)).length,
    ).toBeGreaterThan(0);
    await waitFor(() => expect(document.activeElement).toBe(field(c.date)));
  });

  it("sends the creation body, preserves manual pickup on supplier change and reconfirms pending price", async () => {
    const { user, createReservation } = open();
    await fill(user);
    fireEvent.change(field(es.reservations.form.fields.adults), { target: { value: "2" } });
    expect((await confirmation()).checked).toBe(false);
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    await user.click(await confirmation());
    await user.selectOptions(field(c.lodging), hotelWithZone.id);
    await waitFor(() => expect(field(c.pickupTime).value).toBe("07:30"));
    expect(field(c.pickupTime).readOnly).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: c.modifyTime }));
    fireEvent.change(field(c.pickupTime), { target: { value: "07:45" } });
    await user.selectOptions(field(c.supplier), SUPPLIERS[1].id);
    await waitFor(() => expect(field(c.pickupLocation).value).toBe("Entrada exterior"));
    expect(field(c.pickupTime).value).toBe("07:45");
    await user.type(field(c.details), "Muestra nueva");
    await user.click(save());
    await waitFor(() =>
      expect(createReservation).toHaveBeenCalledWith(
        adminMembership,
        "test-token",
        expect.objectContaining({
          type: "excursion",
          source: "office",
          adults: 2,
          email: "prueba@example.invalid",
          operation_id: expect.any(String),
          expected_revision: 0,
          excursion: {
            excursion_id: EXCURSION_ID,
            shift_id: SHIFT_ID,
            service_date: EXCURSION_DATE,
            lodging_id: hotelWithZone.id,
            supplier_id: SUPPLIERS[1].id,
            pickup: { time: "07:45", location: null },
            details: "Muestra nueva",
            rate: { choice: "pending" },
          },
        }),
      ),
    );
  });

  it("keeps the excursion draft and requests a reason only after an unrated assignment conflict", async () => {
    const { user, createReservation } = open({
      error: new ApiRequestError(409, "supplier_rate_reason_required", "Sin tarifa", {
        uncertain: false,
      }),
    });
    await fill(user);
    await user.selectOptions(field(c.supplier), SUPPLIERS[1].id);
    await user.click(save());
    const reason = await screen.findByLabelText(new RegExp(c.supplierReason));
    expect(field(c.supplier).value).toBe(SUPPLIERS[1].id);
    await user.type(reason, "Servicio urgente");
    await user.click(save());
    await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(2));
    expect(vi.mocked(createReservation).mock.calls[1][2]).toMatchObject({
      excursion: { supplier_reason: "Servicio urgente" },
    });
    await user.selectOptions(field(c.supplier), SUPPLIERS[0].id);
    expect(screen.queryByLabelText(new RegExp(c.supplierReason))).toBeNull();
  });

  it("focuses the missing contact field", async () => {
    const { user, createReservation } = open();
    await fill(user, false);
    await user.click(save());
    const email = field(c.email);
    await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(email);
    expect(createReservation).not.toHaveBeenCalled();
  });

  it("maps restrictions to children, date and quantities", async () => {
    const { user, createReservation } = open({
      reasons: ["children_not_allowed", "weekday", "below_minimum"],
    });
    await fill(user);
    for (const label of [
      es.reservations.form.fields.children,
      c.date,
      es.reservations.form.fields.adults,
    ]) {
      expect(field(label).getAttribute("aria-invalid")).toBe("true");
    }
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
  });

  it("clears a restriction once its cause is corrected, even after a blocked save", async () => {
    const { user, createReservation, excursionsApi } = open();
    vi.mocked(excursionsApi.checkAvailability).mockImplementation(async (_actor, id, query) => ({
      excursion_id: id,
      date: query.date,
      available: query.children === 0,
      reasons: query.children === 0 ? [] : ["above_maximum"],
      shifts: [EXCURSION_SHIFT],
    }));
    await fill(user);
    const adults = field(es.reservations.form.fields.adults);
    const children = field(es.reservations.form.fields.children);
    fireEvent.change(children, { target: { value: "1" } });
    await waitFor(() => expect(adults.getAttribute("aria-invalid")).toBe("true"));
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    fireEvent.change(children, { target: { value: "0" } });
    await waitFor(() => expect(adults.getAttribute("aria-invalid")).not.toBe("true"));
    await user.click(await confirmation());
    await user.click(save());
    await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
  });

  it.each(["availability", "rates"])(
    "holds the save until the %s arrive instead of refusing it",
    async (missing) => {
      const { user, excursionsApi, getExcursionRateOptions, createReservation } = open();
      await fill(user);
      let answer = () => {};
      const waiting = new Promise<void>((resolve) => (answer = resolve));
      const held =
        <T,>(value: T) =>
        () =>
          waiting.then(() => value);
      if (missing === "rates") getExcursionRateOptions.mockImplementation(held({ data: [] }));
      else
        vi.mocked(excursionsApi.checkAvailability).mockImplementation(
          held({
            excursion_id: EXCURSION_ID,
            date: EXCURSION_DATE,
            available: true,
            reasons: [],
            shifts: [EXCURSION_SHIFT],
          }),
        );
      fireEvent.change(field(es.reservations.form.fields.adults), { target: { value: "2" } });
      await waitFor(() => expect(save().getAttribute("aria-busy")).toBe("true"));
      answer();
      await waitFor(() => expect(save().getAttribute("aria-busy")).not.toBe("true"));
      await user.click(await confirmation());
      await user.click(save());
      await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    },
  );

  it("keeps the configured pickup on screen while availability reloads", async () => {
    const { user, excursionsApi } = open();
    await fill(user);
    await user.selectOptions(field(c.lodging), hotelWithZone.id);
    await waitFor(() => expect(field(c.pickupTime).value).toBe("07:30"));
    vi.mocked(excursionsApi.checkAvailability).mockReturnValue(new Promise(() => {}));
    fireEvent.change(field(es.reservations.form.fields.adults), { target: { value: "2" } });
    expect(await screen.findByText(c.checking)).toBeTruthy();
    expect(field(c.pickupTime).value).toBe("07:30");
    expect(field(c.shift).value).toBe(SHIFT_ID);
    expect(screen.queryByText(c.pickupPending)).toBeNull();
  });

  it("saves with only a phone and a pending pickup", async () => {
    const { user, createReservation } = open();
    await fill(user, false);
    await user.click(save());
    const email = field(c.email);
    await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
    await user.type(field(c.phone), "809-555-0100");
    expect(email.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.getByText(c.pickupPending)).toBeTruthy();
    await user.click(save());
    await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    expect(vi.mocked(createReservation).mock.calls[0][2]).toMatchObject({
      email: null,
      phone: "809-555-0100",
      excursion: { lodging_id: null, pickup: { time: null, location: null } },
    });
  });

  it("clears the shift and an unauthorized supplier when the excursion changes", async () => {
    const other = {
      ...excursionProduct,
      id: "a1111111-1111-4111-8111-111111111120",
      name: "Cueva Clara",
      supplier_ids: [SUPPLIERS[1].id],
      suppliers: [SUPPLIERS[1]],
    };
    const { user, excursionsApi } = open({ edit: true });
    vi.mocked(excursionsApi.listExcursions).mockResolvedValue({
      data: [excursionProduct, other],
      page: 1,
      has_more: false,
    });
    vi.mocked(excursionsApi.getExcursion).mockImplementation(async (_actor, id) =>
      id === other.id ? other : excursionProduct,
    );
    const product = await productField();
    await screen.findByRole("option", { name: other.name });
    await user.selectOptions(product, other.id);
    expect(await screen.findByText(c.supplierCleared)).toBeTruthy();
    expect(field(c.supplier).value).toBe("");
    expect(field(c.shift).value).toBe("");
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
    expect(screen.getByText(c.rateNeedsData)).toBeTruthy();
  });

  it("explains and focuses a lodging rejected by the server", async () => {
    const { user } = open({
      edit: true,
      error: new ApiRequestError(422, "validation_failed", "Datos no válidos", {
        fieldErrors: { "excursion.lodging_id": "Datos no válidos" },
      }),
    });
    await user.type(await screen.findByLabelText(c.details, { exact: true }), " ampliada");
    await user.click(save());
    expect(await screen.findByText(c.lodgingUnavailable)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field(c.lodging)));
  });

  it("shows the excursion in detail and hides the supplier from an actor who cannot read it", async () => {
    const { supplier_id: _hidden, ...excursion } = reservation.excursion;
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue({ ...reservation, excursion }),
        getReservationVoucher: vi.fn().mockRejectedValue(new Error("Sin voucher de prueba")),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationId={reservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={salesMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    expect(await screen.findByText(EXCURSION_NAME)).toBeTruthy();
    expect(screen.getByText("15 feb 2027")).toBeTruthy();
    expect(screen.getByText("Muestra inicial")).toBeTruthy();
    expect(await screen.findByText(hotelWithZone.name)).toBeTruthy();
    expect(screen.queryByText(c.supplier)).toBeNull();
    expect(screen.getAllByText(es.reservations.pricing.ratePendingBadge).length).toBeGreaterThan(0);
  });

  it("shows the authorized total of an excursion in detail, even when it is free", async () => {
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(pricedReservation),
        getReservationVoucher: vi.fn().mockRejectedValue(new Error("Sin voucher de prueba")),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationId={reservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    expect(await screen.findByText("0.00 USD", { selector: "dd strong" })).toBeTruthy();
    expect(screen.queryByText(es.reservations.pricing.ratePendingBadge)).toBeNull();
    expect(screen.queryByText("Sin importe")).toBeNull();
  });

  it("maps the single field named by a server 422", () => {
    const body = { error: { code: "validation_failed", field: "excursion.lodging_id" } };
    expect(parseApiFailure(422, body, "Datos no válidos").fieldErrors).toEqual({
      "excursion.lodging_id": "Datos no válidos",
    });
  });

  it("reads the requested type from the address without guessing one", () => {
    expect(parseReservationType("excursión")).toBe("excursion");
    expect(parseReservationType("excursion")).toBe("excursion");
    expect(parseReservationType("traslado")).toBe("transfer");
    expect(parseReservationType("otro")).toBeUndefined();
    expect(parseReservationType(undefined)).toBeUndefined();
  });

  it("handles a server availability rejection while preserving the draft", async () => {
    const { user } = open({
      error: new ApiRequestError(409, "excursion_unavailable", "Unavailable"),
    });
    await fill(user);
    await user.click(save());
    expect(await screen.findByText(c.unavailable)).toBeTruthy();
    expect(field(es.reservations.form.fields.holder_name).value).toBe("Persona de prueba");
  });

  it("edits notes on an inactive excursion with its frozen name and service", async () => {
    const { user, reviseReservation } = open({ edit: true, inactive: true, reasons: ["inactive"] });
    expect((await productField()).selectedOptions[0].textContent).toBe(EXCURSION_NAME);
    const notes = field(es.reservations.form.fields.internal_notes);
    await user.clear(notes);
    await user.type(notes, "Nota nueva");
    await user.click(save());
    await waitFor(() =>
      expect(reviseReservation).toHaveBeenCalledWith(
        adminMembership,
        "test-token",
        reservation.id,
        expect.objectContaining({
          expected_revision: reservation.revision,
          type: "excursion",
          internal_notes: "Nota nueva",
          excursion: expect.objectContaining({
            excursion_id: EXCURSION_ID,
            details: "Muestra inicial",
            pickup: { time: null, location: null },
          }),
        }),
      ),
    );
  });

  it("keeps the price of an unchanged excursion and asks again when a priced field changes", async () => {
    const { user, reviseReservation } = open({ edit: true, priced: true });
    expect(await screen.findByText(/· 0\.00 USD$/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
    await user.type(field(es.reservations.form.fields.internal_notes), "Nota");
    await user.click(save());
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(1));
    expect(vi.mocked(reviseReservation).mock.calls[0][3]).toMatchObject({
      excursion: { rate: { choice: "keep" } },
    });

    cleanup();
    const changed = open({ edit: true, priced: true });
    await screen.findByText(/· 0\.00 USD$/);
    fireEvent.change(field(es.reservations.form.fields.adults), { target: { value: "2" } });
    expect(screen.queryByText(/· 0\.00 USD$/)).toBeNull();
    expect((await confirmation()).checked).toBe(false);
    await changed.user.click(save());
    expect(changed.reviseReservation).not.toHaveBeenCalled();
  });

  const form = es.reservations.form;
  const adultsField = () => field(form.fields.adults);
  const unitsField = () => screen.findByRole<HTMLInputElement>("spinbutton", { name: c.units });
  const option = (name: RegExp) => screen.findByRole<HTMLInputElement>("radio", { name });
  const both = [personExcursionRate, unitExcursionRate];
  function sentRate(write: ReservationsApi["createReservation"], call = 0) {
    const body = vi.mocked(write).mock.calls[call][2];
    if (body.type !== "excursion") throw new Error("Expected an excursion");
    return body.excursion.rate;
  }
  /** Two buggies frozen at an older price than the current one. */
  const unitReservation: ExcursionReservation = {
    ...reservation,
    adults: 3,
    excursion: {
      ...reservation.excursion,
      rate_status: "authorized",
      rate: { ...unitExcursionRate, amount: "110.00", units: 2 },
      lines: [{ concept: "unit", quantity: 2, unit_amount: "110.00", subtotal: "220.00" }],
      total: "220.00",
      total_status: "calculated",
    },
  };

  it("asks for the missing data before consulting any rate", async () => {
    const { user, getExcursionRateOptions } = open({ rates: both });
    expect(await screen.findByText(c.rateNeedsData)).toBeTruthy();
    expect(getExcursionRateOptions).not.toHaveBeenCalled();
    await fill(user, true, false);
    await option(/Por persona/);
    expect(screen.queryByText(c.rateNeedsData)).toBeNull();
    expect(getExcursionRateOptions).toHaveBeenCalledTimes(1);
    expect(getExcursionRateOptions.mock.calls[0][1]).toEqual({
      excursion_id: EXCURSION_ID,
      shift_id: SHIFT_ID,
      agency_id: undefined,
      date: EXCURSION_DATE,
      adults: 1,
      children: 0,
      infants: 0,
    });
  });

  it("offers the rates with their breakdown, without preselecting one or saving as pending", async () => {
    const { user, createReservation } = open({ rates: both });
    await fill(user, true, false);
    fireEvent.change(field(form.fields.infants), { target: { value: "1" } });
    const person = await option(/Por persona · Todos los turnos · USD/);
    const unit = await option(/Por unidad · Mañana · 08:00 · USD/);
    expect(person.checked || unit.checked).toBe(false);
    expect(
      screen.getByText(/Precio de niño: 50\.00 USD · Precio de infante: Sin declarar/),
    ).toBeTruthy();
    // The infant has no declared price, so the server gives no total and none is made up.
    expect(screen.getByText(es.catalog.excursionRates.checker.totalPending)).toBeTruthy();
    expect(screen.getByText(c.estimatedTotal("120.00 USD"))).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
    await user.click(save());
    expect(await screen.findByText(form.rateSelectionRequiredError)).toBeTruthy();
    expect(createReservation).not.toHaveBeenCalled();
    await user.click(person);
    expect(screen.queryByText(form.rateSelectionRequiredError)).toBeNull();
    await user.click(save());
    await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    expect(sentRate(createReservation)).toEqual({
      choice: "authorized",
      id: PERSON_RATE_ID,
      revision: 1,
    });
  });

  it("retries a failed consultation without letting the reservation through", async () => {
    const { user, createReservation, getExcursionRateOptions } = open({ rates: both });
    getExcursionRateOptions.mockRejectedValueOnce(new ApiRequestError(500, "server", "Fallo"));
    await fill(user, true, false);
    const alert = (await screen.findAllByText(form.optionsError))[0].closest("div");
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    if (!alert) throw new Error("Expected the retry block");
    await user.click(within(alert).getByRole("button", { name: es.catalog.actions.retry }));
    expect(await option(/Por persona/)).toBeTruthy();
  });

  it("shows no price and offers no pending save to whom the server denies the rates", async () => {
    const { user, createReservation, getExcursionRateOptions } = open({ hidden: true });
    getExcursionRateOptions.mockRejectedValue(new ApiRequestError(403, "forbidden", "Sin permiso"));
    await fill(user, true, false);
    expect(await screen.findByText(form.optionsError)).toBeTruthy();
    expect(screen.queryByText(/USD/)).toBeNull();
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
  });

  it("says that the rates are loading", async () => {
    const { user, getExcursionRateOptions, createReservation } = open({ rates: both });
    getExcursionRateOptions.mockReturnValue(new Promise(() => {}));
    await fill(user, true, false);
    expect(await screen.findByText(form.optionsLoading)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
  });

  it("raises the units with the server's total and never goes below the minimum", async () => {
    const { user, createReservation, getExcursionRateOptions } = open({ rates: both });
    await fill(user, true, false);
    fireEvent.change(adultsField(), { target: { value: "3" } });
    await user.click(await option(/Por unidad/));
    const units = await unitsField();
    expect(units.value).toBe("2");
    expect(screen.getByText(c.estimatedTotal("240.00 USD"))).toBeTruthy();

    fireEvent.change(units, { target: { value: "1" } });
    expect(units.getAttribute("aria-invalid")).toBe("true");
    expect(units).toBe(await unitsField());
    expect(screen.queryByText(c.estimatedTotal("240.00 USD"))).toBeNull();
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(units));

    const before = getExcursionRateOptions.mock.calls.length;
    for (const value of ["3", "4", "5"]) fireEvent.change(units, { target: { value } });
    // Neither the old total nor a made-up one while the server prices the new quantity.
    expect(screen.getByText(c.unitsLoading)).toBeTruthy();
    expect(screen.queryByText(c.estimatedTotal("240.00 USD"))).toBeNull();
    expect(screen.getByText(c.estimatedTotal("285.00 USD"))).toBeTruthy();
    expect(await screen.findByText(c.estimatedTotal("600.00 USD"))).toBeTruthy();
    expect(screen.getByText(c.estimatedTotal("285.00 USD"))).toBeTruthy();
    expect(
      getExcursionRateOptions.mock.calls.slice(before).map(([, query]) => query.units),
    ).toEqual([5]);
    await user.click(save());
    await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    expect(sentRate(createReservation)).toEqual({
      choice: "authorized",
      id: UNIT_RATE_ID,
      revision: 1,
      units: 5,
    });
  });

  it("lets the user retry when the total of a quantity fails", async () => {
    const { user, createReservation, getExcursionRateOptions } = open({
      rates: [unitExcursionRate],
    });
    await fill(user, true, false);
    await user.click(await option(/Por unidad/));
    getExcursionRateOptions.mockRejectedValueOnce(new ApiRequestError(500, "server", "Fallo"));
    fireEvent.change(await unitsField(), { target: { value: "3" } });
    const failure = await screen.findByText(c.unitsQuoteError);
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    const block = failure.closest("div");
    if (!block) throw new Error("Expected the retry block");
    await user.click(within(block).getByRole("button", { name: es.catalog.actions.retry }));
    expect(await screen.findByText(c.estimatedTotal("360.00 USD"))).toBeTruthy();
  });

  it.each([
    ["date", () => fireEvent.change(field(c.date), { target: { value: "2027-02-22" } })],
    ["passengers", () => fireEvent.change(adultsField(), { target: { value: "2" } })],
  ])("invalidates the choice and says so when the %s changes", async (_name, change) => {
    const { user, createReservation } = open({ rates: [personExcursionRate] });
    await fill(user, true, false);
    await user.click(await option(/Por persona/));
    expect(screen.queryByText(form.rateChangedParamsNotice)).toBeNull();
    change();
    expect(await screen.findByText(form.rateChangedParamsNotice)).toBeTruthy();
    await waitFor(async () => expect((await option(/Por persona/)).checked).toBe(false));
    await user.click(save());
    expect(createReservation).not.toHaveBeenCalled();
    await user.click(await option(/Por persona/));
    expect(screen.queryByText(form.rateChangedParamsNotice)).toBeNull();
  });

  it("invalidates the choice when the agency changes and consults that agency's rates", async () => {
    const { user, getExcursionRateOptions } = open({ rates: [personExcursionRate] });
    await fill(user, true, false);
    await user.click(await option(/Por persona/));
    await user.click(screen.getByRole("radio", { name: es.reservations.sources.agency }));
    expect(await screen.findByText(c.rateNeedsData)).toBeTruthy();
    const agency = await screen.findByLabelText<HTMLSelectElement>(
      es.catalog.rates.agencyPickerSelectLabel,
    );
    await screen.findByRole("option", { name: agencyRequired.name ?? "" });
    await user.selectOptions(agency, agencyRequired.id);
    expect(await screen.findByText(form.rateChangedParamsNotice)).toBeTruthy();
    expect((await option(/Por persona/)).checked).toBe(false);
    expect(getExcursionRateOptions.mock.lastCall?.[1].agency_id).toBe(agencyRequired.id);
  });

  it.each(["rate_changed", "rate_available", "rate_selection_required"] as const)(
    "refreshes the rates after %s and asks for a new choice without losing the draft",
    async (code) => {
      const { user, createReservation, getExcursionRateOptions } = open({
        rates: [personExcursionRate],
        error: new ApiRequestError(409, code, "Servidor", { uncertain: false }),
      });
      await fill(user, true, false);
      await user.click(await option(/Por persona/));
      const before = getExcursionRateOptions.mock.calls.length;
      await user.click(save());
      expect((await screen.findAllByText(form.conflicts[code])).length).toBeGreaterThan(0);
      await waitFor(() =>
        expect(getExcursionRateOptions.mock.calls.length).toBeGreaterThan(before),
      );
      expect((await option(/Por persona/)).checked).toBe(false);
      expect(field(form.fields.holder_name).value).toBe("Persona de prueba");
      expect(field(c.email).value).toBe("prueba@example.invalid");
      await user.click(save());
      expect(createReservation).toHaveBeenCalledTimes(1);
      await user.click(await option(/Por persona/));
      await user.click(save());
      await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(2));
    },
  );

  it("turns a pending excursion into a choice when a rate appears meanwhile", async () => {
    const { user, getExcursionRateOptions } = open({
      error: new ApiRequestError(409, "rate_available", "Servidor", { uncertain: false }),
    });
    await fill(user);
    getExcursionRateOptions.mockImplementation(async (_actor, search) => ({
      data: [quoteExcursionRate(personExcursionRate, search)],
    }));
    await user.click(save());
    expect((await option(/Por persona/)).checked).toBe(false);
    expect(screen.queryByRole("checkbox", { name: c.pendingConfirm })).toBeNull();
  });

  it("puts a rejected quantity beside its field", async () => {
    const { user } = open({
      rates: [unitExcursionRate],
      error: new ApiRequestError(422, "validation_failed", "Datos no válidos", {
        fieldErrors: { "excursion.rate.units": "Datos no válidos" },
      }),
    });
    await fill(user, true, false);
    await user.click(await option(/Por unidad/));
    await user.click(save());
    expect(await screen.findByText(c.unitsRejected)).toBeTruthy();
    const units = await unitsField();
    expect(units.getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(units));
    expect(units.value).toBe("1");
  });

  it("keeps a frozen price until another rate is chosen explicitly", async () => {
    const { user, reviseReservation, getExcursionRateOptions } = open({
      edit: true,
      saved: unitReservation,
      rates: both,
    });
    expect(
      await screen.findByText(/110\.00 USD por unidad.*Buggy.*2 × Buggy · 220\.00 USD$/),
    ).toBeTruthy();
    expect(getExcursionRateOptions).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: es.reservations.actions.consultCurrentRates }),
    );
    expect((await option(/Por unidad/)).checked).toBe(false);
    await user.click(save());
    expect(reviseReservation).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: es.reservations.actions.keepFrozenRate }));
    expect(await screen.findByText(/220\.00 USD$/)).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: es.reservations.actions.consultCurrentRates }),
    );
    await user.click(await option(/Por persona/));
    await user.click(save());
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledOnce());
    expect(vi.mocked(reviseReservation).mock.calls[0][3]).toMatchObject({
      excursion: { rate: { choice: "authorized", id: PERSON_RATE_ID, revision: 1 } },
    });
  });

  it("sends another quantity of the saved rate as an explicit choice", async () => {
    const { user, reviseReservation } = open({
      edit: true,
      saved: unitReservation,
      rates: both,
    });
    await user.click(await screen.findByRole("button", { name: c.changeUnits }));
    expect((await option(/Por unidad/)).checked).toBe(true);
    const units = await unitsField();
    expect(units.value).toBe("2");
    fireEvent.change(units, { target: { value: "3" } });
    // The current price, not the frozen one.
    expect(await screen.findByText(c.estimatedTotal("360.00 USD"))).toBeTruthy();
    expect(screen.queryByText(form.rateChangedParamsNotice)).toBeNull();
    await user.click(save());
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledOnce());
    expect(vi.mocked(reviseReservation).mock.calls[0][3]).toMatchObject({
      excursion: { rate: { choice: "authorized", id: UNIT_RATE_ID, revision: 1, units: 3 } },
    });
  });

  it("explains that the saved rate is no longer current when its quantity changes", async () => {
    const { user, reviseReservation } = open({
      edit: true,
      saved: unitReservation,
      rates: [{ ...unitExcursionRate, revision: 2 }],
    });
    await user.click(await screen.findByRole("button", { name: c.changeUnits }));
    expect(await screen.findByText(c.rateGone)).toBeTruthy();
    expect((await option(/Por unidad/)).checked).toBe(false);
    await user.click(save());
    expect(reviseReservation).not.toHaveBeenCalled();
  });

  it("uses the reactivation notices of a transfer for the rate of an excursion", async () => {
    const lifecycle = es.reservations.lifecycle;
    open({ reactivate: true, saved: unitReservation });
    expect(await screen.findByText(lifecycle.reactivateKeepRate)).toBeTruthy();
    cleanup();
    open({ reactivate: true });
    expect(await screen.findByText(lifecycle.reactivateKeepPending)).toBeTruthy();
  });

  it("shows the frozen rate, its lines and quantity in detail, and what changed in the history", async () => {
    const change = {
      operation_id: "op-hist-2",
      entity_id: reservation.id,
      actor_user_id: 7,
      actor_name: "Sofía Peña",
      occurred_at: "2026-12-17T11:00:00Z",
      restored_from_revision: null,
      before: { ...unitReservation },
      after: {
        ...unitReservation,
        revision: 2,
        excursion: {
          ...unitReservation.excursion,
          rate: { ...unitExcursionRate, units: 3 },
          total: "360.00",
        },
      },
    };
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(unitReservation),
        getReservationVoucher: vi.fn().mockRejectedValue(new Error("Sin voucher de prueba")),
        getReservationHistory: vi
          .fn()
          .mockResolvedValue({ data: [change], page: 1, has_more: false }),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationId={reservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    const table = await screen.findByRole("table", { name: c.breakdown });
    expect(
      within(table).getByRole("row", { name: /Buggy.*2.*110\.00 USD.*220\.00 USD/ }),
    ).toBeTruthy();
    expect(screen.getByText("220.00 USD", { selector: "dd strong" })).toBeTruthy();
    expect(screen.getByText("2 × Buggy")).toBeTruthy();

    const summary = formatReservationChangeSummary(change, {
      resolvePlaceName: (id) => id,
      resolveAgencyName: () => "",
      resolveRepresentativeName: () => "",
    });
    const all = Array.isArray(summary) ? summary.join(" | ") : String(summary);
    expect(all).toMatch(/110\.00 USD por unidad.*120\.00 USD por unidad/);
    expect(all).toMatch(/2 × Buggy.*3 × Buggy/);
    expect(all).toMatch(/220\.00 USD.*360\.00 USD/);
  });

  it("compares the price of an excursion before restoring an earlier version", async () => {
    const after: ExcursionReservation = {
      ...unitReservation,
      revision: 2,
      excursion: {
        ...unitReservation.excursion,
        rate: { ...unitExcursionRate, units: 3 },
        lines: [{ concept: "unit", quantity: 3, unit_amount: "120.00", subtotal: "360.00" }],
        total: "360.00",
      },
    };
    const event = {
      entity_id: reservation.id,
      actor_user_id: 7,
      actor_name: "Sofía Peña",
      restored_from_revision: null,
      occurred_at: "2026-12-18T12:00:00Z",
    };
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(after),
        getReservationVoucher: vi.fn().mockRejectedValue(new Error("Sin voucher de prueba")),
        getReservationHistory: vi.fn().mockResolvedValue({
          data: [
            { ...event, operation_id: "op-2", before: unitReservation, after },
            { ...event, operation_id: "op-1", before: null, after: unitReservation },
          ],
          page: 1,
          has_more: false,
        }),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationId={reservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    const { actionForRevision, comparisonTitle } = es.reservations.restore;
    await userEvent.click(
      await screen.findByRole("button", { name: actionForRevision(unitReservation.revision) }),
    );
    const comparison = within(await screen.findByRole("region", { name: comparisonTitle }));
    expect(
      comparison.getByRole("row", {
        name: /Tarifa.*120\.00 USD por unidad.*110\.00 USD por unidad/,
      }),
    ).toBeTruthy();
    expect(comparison.getByRole("row", { name: /3 × Buggy.*2 × Buggy/ })).toBeTruthy();
    expect(comparison.getByRole("row", { name: /360\.00 USD.*220\.00 USD/ })).toBeTruthy();
  });

  it("shows the child and infant prices of a person rate in a transfer", async () => {
    if (sampleReservation.type !== "transfer") throw new Error("Expected a transfer");
    const [route] = sampleReservation.routes;
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue({
          ...sampleReservation,
          routes: [
            {
              ...route,
              rate: { ...route.rate, charge_unit: "person", child_amount: "0.00" },
            },
          ],
        }),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationId={sampleReservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}`,
    );
    const age = es.catalog.rates.age;
    expect((await screen.findByText(age.childKind)).nextElementSibling?.textContent).toBe("Gratis");
    expect(screen.getByText(age.infantKind).nextElementSibling?.textContent).toBe("Sin declarar");
  });

  it("compares excursion fields on edit conflict", async () => {
    const { user } = open({
      edit: true,
      error: new ApiRequestError(409, "conflict", "Conflicto", { currentRevision: 2 }),
    });
    const details = await screen.findByLabelText<HTMLInputElement>(c.details, { exact: true });
    await user.clear(details);
    await user.type(details, "Borrador");
    await user.click(save());
    expect(await screen.findByText("Muestra del servidor")).toBeTruthy();
    expect(details.value).toBe("Borrador");
  });

  it("defers hidden pickup preview in edit and omits supplier_id", async () => {
    const { user, reviseReservation, excursionsApi } = open({ edit: true, hidden: true });
    expect((await screen.findByLabelText<HTMLInputElement>(c.pickupTime)).value).toBe("07:30");
    expect(screen.queryByLabelText(c.supplier, { exact: true })).toBeNull();
    await screen.findByRole("option", { name: hotelWithoutZone.name });
    await user.selectOptions(field(c.lodging), hotelWithoutZone.id);
    expect(await screen.findByText(c.recalculated)).toBeTruthy();
    expect(excursionsApi.resolvePickup).not.toHaveBeenCalled();
    await user.click(save());
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledOnce());
    const body = vi.mocked(reviseReservation).mock.calls[0][3];
    if (body.type !== "excursion") throw new Error("Expected an excursion revision");
    expect(body.excursion).not.toHaveProperty("supplier_id");
  });

  it("shows an assignment 422 by the excursion without exposing the supplier", async () => {
    const { user } = open({
      edit: true,
      hidden: true,
      error: new ApiRequestError(422, "validation_failed", "Proveedor incompatible", {
        fieldErrors: { "excursion.supplier_id": "Proveedor incompatible" },
      }),
    });
    const details = await screen.findByLabelText<HTMLInputElement>(c.details, { exact: true });
    await user.type(details, " ampliada");
    await user.click(save());
    expect(await screen.findByText(c.assignmentConflict)).toBeTruthy();
    expect(screen.queryByText("Proveedor incompatible")).toBeNull();
    expect(details.value).toBe("Muestra inicial ampliada");
  });

  it("starts without a type and preserves shared fields on a confirmed switch", async () => {
    const { user } = open({ noType: true });
    const transfer = await screen.findByRole<HTMLInputElement>("radio", { name: "Traslado" });
    const excursion = screen.getByRole<HTMLInputElement>("radio", { name: "Excursión" });
    expect(transfer.checked || excursion.checked).toBe(false);
    await user.click(excursion);
    await user.type(field(es.reservations.form.fields.holder_name), "Titular común");
    await user.click(transfer);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: es.reservations.changeType }));
    expect(transfer.checked).toBe(true);
    expect(field(es.reservations.form.fields.holder_name).value).toBe("Titular común");
  });
});

function PickerHarness({ catalogApi }: { catalogApi: CatalogApi }) {
  const [placeType, setPlaceType] = useState<"lodging" | "airport">("lodging");
  const [value, setValue] = useState("");
  return (
    <>
      <button type="button" onClick={() => setPlaceType("airport")}>
        Cambiar tipo
      </button>
      <LodgingPicker
        catalogApi={catalogApi}
        membership={adminMembership}
        placeType={placeType}
        value={value}
        onChange={setValue}
        label="Lugar"
      />
    </>
  );
}

describe("F22c fix1 lodging picker, block numbers and combined total", () => {
  it("restarts the picker search when the place type changes, not when the value does", async () => {
    const listPlaces = vi
      .fn<CatalogApi["listPlaces"]>()
      .mockImplementation(async (_actor, filters) => ({
        data: filters?.type === "airport" ? [airportOrigin] : [hotelWithZone, hotelWithoutZone],
        page: filters?.page ?? 1,
        has_more: filters?.type === "lodging",
      }));
    const mocks = buildMockApis({ catalog: { listPlaces } });
    const user = userEvent.setup();
    renderWithReservationRouter(() => <PickerHarness catalogApi={mocks.catalogApi} />);
    const search = await screen.findByRole<HTMLInputElement>("searchbox");
    await user.type(search, "hotel");
    await waitFor(() =>
      expect(listPlaces.mock.lastCall?.[1]).toEqual({
        type: "lodging",
        active: "true",
        q: "hotel",
        page: 1,
      }),
    );
    const next = screen.getByRole("button", { name: es.catalog.places.zonePickerNext });
    await waitFor(() => expect(next).toHaveProperty("disabled", false));
    await user.click(next);
    await waitFor(() => expect(listPlaces.mock.lastCall?.[1]).toMatchObject({ page: 2 }));
    await screen.findByText(es.reservations.lodgingPicker.pageInfo(2));

    const calls = listPlaces.mock.calls.length;
    await user.selectOptions(screen.getByLabelText("Lugar"), hotelWithZone.id);
    expect(search.value).toBe("hotel");
    expect(screen.getByText(es.reservations.lodgingPicker.pageInfo(2))).toBeTruthy();
    expect(listPlaces).toHaveBeenCalledTimes(calls);

    await user.click(screen.getByRole("button", { name: "Cambiar tipo" }));
    expect(search.value).toBe("");
    // The previous type's places must not be offered while the new list loads.
    expect(screen.queryByRole("option", { name: hotelWithoutZone.name })).toBeNull();
    await screen.findByRole("option", { name: airportOrigin.name });
    expect(listPlaces.mock.calls.slice(calls).map(([, filters]) => filters)).toEqual([
      { type: "airport", active: "true", page: 1 },
    ]);
  });

  it.each([
    [
      "transfer",
      ["1. Rutas del traslado", "2. Titular", "3. Pasajeros", "4. Procedencia", "5. Notas"],
    ],
    [
      "excursion",
      [
        "1. Excursión",
        "2. Recogida",
        "3. Tarifa",
        "4. Titular",
        "5. Pasajeros",
        "6. Procedencia",
        "7. Notas",
      ],
    ],
  ] as const)("numbers every %s block in one sequence", async (initialType, expected) => {
    const mocks = buildMockApis();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType={initialType}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      "/app/reservaciones/nueva",
    );
    await screen.findByRole("group", { name: expected[0] });
    const numbered = [...document.querySelectorAll("legend")]
      .map((legend) => legend.textContent ?? "")
      .filter((text) => /^\d/.test(text));
    expect(numbered).toHaveLength(expected.length);
    for (const [index, prefix] of expected.entries())
      expect(numbered[index].startsWith(prefix)).toBe(true);
  });

  it("adds route totals only when every amount has exactly two decimals", () => {
    const [route] = sampleReservation.type === "transfer" ? sampleReservation.routes : [];
    const total = (...amounts: string[]) =>
      formatReservationTotal(amounts.map((amount) => ({ ...route, total: amount })));
    expect(total("55.00", "70.05")).toBe("125.05 USD");
    for (const amount of ["10.125", "10.5", "10", "-1.00", "1,000.00", "abc"])
      expect(total("55.00", amount)).toBeNull();
    expect(
      formatReservationTotal([route, { ...route, total: null, total_status: "rate_pending" }]),
    ).toBeNull();
  });
});

describe("F22c fix1 transfers with several routes", () => {
  const { fields, validation } = es.reservations.form;

  const conflicts = es.reservations.form.conflicts;
  const routesCopy = es.reservations.routes;
  const [arrival] = sampleReservation.type === "transfer" ? sampleReservation.routes : [];
  const departure: ReservationRoute = {
    ...arrival,
    id: "88888888-8888-4888-8888-888888888882",
    origin_id: hotelWithZone.id,
    origin_name: hotelWithZone.name,
    destination_id: airportOrigin.id,
    destination_name: airportOrigin.name,
    kind: "departure",
    scheduled_at: "2026-12-27T11:15:00-04:00",
    business_date: "2026-12-27",
    flight: "DL 408",
  };
  const local: ReservationRoute = {
    ...departure,
    id: "88888888-8888-4888-8888-888888888883",
    destination_id: hotelWithoutZone.id,
    destination_name: hotelWithoutZone.name,
    kind: "local",
    rate_status: "pending",
    rate: null,
    total: null,
    total_status: "rate_pending",
  };
  const group = (number: number) => screen.getByRole("group", { name: routesCopy.title(number) });
  const offer = (number: number) =>
    within(group(number)).findByRole<HTMLInputElement>("radio", { name: /Van Ejecutiva/ });
  const kept = (number: number) =>
    within(group(number)).queryByText(es.reservations.form.keepFrozenNotice);

  async function edit(routes: ReservationRoute[], code: string, options: Partial<RatesApi> = {}) {
    const record = { ...sampleReservation, routes } as Reservation;
    const revise = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockImplementationOnce(async () => {
        // A real response never arrives in the same task, so the pending state gets rendered.
        await new Promise((resolve) => window.setTimeout(resolve));
        throw new ApiRequestError(409, code, "Conflicto");
      })
      .mockResolvedValue(record);
    const mocks = buildMockApis({
      rates: options,
      reservations: {
        getReservation: vi.fn().mockResolvedValue(record),
        reviseReservation: revise,
      },
    });
    const user = userEvent.setup();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={record.id}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${record.id}/editar`,
    );
    await screen.findByRole("group", { name: routesCopy.title(routes.length) });
    const consult = (number: number) =>
      user.click(
        within(group(number)).getByRole("button", {
          name: es.reservations.actions.consultCurrentRates,
        }),
      );
    const save = () => user.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    const sentRates = (call: number) =>
      requireTransferRevision(revise.mock.calls[call][3]).routes.map((route) => route.rate.choice);
    return { user, revise, consult, save, sentRates, rates: mocks.ratesApi };
  }

  it("rate_changed refreshes and focuses the authorized route, keeping the frozen one", async () => {
    const { user, consult, save, sentRates, revise } = await edit(
      [arrival, departure],
      "rate_changed",
    );
    await consult(2);
    await user.click(await offer(2));
    await save();
    await screen.findByText(conflicts.rate_changed);
    expect(sentRates(0)).toEqual(["keep", "authorized"]);
    await waitFor(() => expect(document.activeElement).toBe(group(2)));
    expect((await offer(2)).checked).toBe(false);
    expect(kept(1)).toBeTruthy();
    await user.click(await offer(2));
    await save();
    await waitFor(() => expect(revise).toHaveBeenCalledTimes(2));
    expect(sentRates(1)).toEqual(["keep", "authorized"]);
  });

  it("rate_changed keeps the still valid choice of another authorized route", async () => {
    let stale = false;
    const { user, consult, save } = await edit([arrival, departure], "rate_changed", {
      getTransferRateOptions: vi.fn().mockImplementation(async (_actor, filters) => ({
        data: [
          stale && filters.direction === "departure"
            ? { ...singleRateOption, revision: 2 }
            : singleRateOption,
        ],
      })),
    });
    await consult(1);
    await user.click(await offer(1));
    await consult(2);
    await user.click(await offer(2));
    stale = true;
    await save();
    await screen.findByText(conflicts.rate_changed);
    await waitFor(() => expect(document.activeElement).toBe(group(2)));
    expect((await offer(1)).checked).toBe(true);
    expect((await offer(2)).checked).toBe(false);
  });

  it("rate_available refreshes and focuses the priced route, keeping a confirmed local one", async () => {
    let published = false;
    const { user, consult, save, sentRates } = await edit([local, departure], "rate_available", {
      getTransferRateOptions: vi
        .fn()
        .mockImplementation(async () => ({ data: published ? [singleRateOption] : [] })),
    });
    await consult(1);
    const confirmed = await within(group(1)).findByRole<HTMLInputElement>("checkbox", {
      name: routesCopy.pendingConfirm,
    });
    await user.click(confirmed);
    await consult(2);
    await within(group(2)).findByText(es.reservations.form.optionsEmptyPendingNotice);
    published = true;
    await save();
    await screen.findByText(conflicts.rate_available);
    expect(sentRates(0)).toEqual(["pending", "pending"]);
    await waitFor(() => expect(document.activeElement).toBe(group(2)));
    expect((await offer(2)).checked).toBe(false);
    expect(confirmed.checked).toBe(true);
  });

  it("rate_selection_required refreshes and focuses the kept route, not the authorized one", async () => {
    const { user, consult, save, sentRates } = await edit(
      [arrival, departure],
      "rate_selection_required",
    );
    await consult(1);
    await user.click(await offer(1));
    await save();
    await screen.findByText(conflicts.rate_selection_required);
    expect(sentRates(0)).toEqual(["authorized", "keep"]);
    await waitFor(() => expect(document.activeElement).toBe(group(2)));
    expect((await offer(2)).checked).toBe(false);
    expect((await offer(1)).checked).toBe(true);
  });

  it("service_in_progress focuses the changed route and leaves every rate as it was", async () => {
    const { user, save, sentRates, rates } = await edit(
      [arrival, departure],
      "service_in_progress",
    );
    const flight = within(group(2)).getByLabelText<HTMLInputElement>(
      es.reservations.form.fields.flight,
    );
    await user.clear(flight);
    await user.type(flight, "DL 999");
    await save();
    await screen.findByText(conflicts.service_in_progress);
    expect(sentRates(0)).toEqual(["keep", "keep"]);
    await waitFor(() => expect(document.activeElement).toBe(group(2)));
    expect(flight.value).toBe("DL 999");
    expect(kept(1)).toBeTruthy();
    expect(kept(2)).toBeTruthy();
    expect(rates.getTransferRateOptions).not.toHaveBeenCalled();
  });

  it("offers the flight departure only on departures and never before the pickup", async () => {
    const { user, save, revise } = await edit([arrival, departure, local], "conflict");
    for (const number of [1, 3])
      expect(within(group(number)).queryByLabelText(fields.flightDepartureDate)).toBeNull();
    const date = within(group(2)).getByLabelText<HTMLInputElement>(fields.flightDepartureDate);
    const time = within(group(2)).getByLabelText<HTMLInputElement>(fields.flightDepartureTime);
    await user.type(date, "2026-12-27");
    await save();
    expect(await screen.findAllByText(validation.flightDepartureIncomplete)).not.toHaveLength(0);
    await user.type(time, "11:14");
    await save();
    expect(await screen.findAllByText(validation.flightDepartureBeforePickup)).not.toHaveLength(0);
    expect(revise).not.toHaveBeenCalled();
    await user.clear(time);
    await user.type(time, "14:20");
    await save();
    await waitFor(() => expect(revise).toHaveBeenCalledOnce());
    const { routes } = requireTransferRevision(revise.mock.calls[0][3]);
    expect(routes.map((route) => [route.flight_departure_at, route.rate.choice])).toEqual([
      [null, "keep"],
      ["2026-12-27T14:20:00-04:00", "keep"],
      [null, "keep"],
    ]);
  });

  it("shows the flight departure in the history and in the conflict comparison", () => {
    const base = { ...sampleReservation, routes: [departure] } as Reservation;
    const flying = {
      ...base,
      routes: [{ ...departure, flight_departure_at: "2026-12-27T14:20:00-04:00" }],
    } as Reservation;
    const resolvers = {
      resolvePlaceName: (id: string) => id,
      resolveAgencyName: (id: string | null) => id ?? "",
      resolveRepresentativeName: (id: number | null) => String(id),
    };
    const summary = formatReservationChangeSummary(
      { before: base, after: flying } as unknown as Parameters<
        typeof formatReservationChangeSummary
      >[0],
      resolvers,
    );
    expect(JSON.stringify(summary)).toMatch(/Salida del vuelo.*14:20/);
    const [row] = buildReservationConflictComparison(
      reservationToFormValues(base),
      flying,
      resolvers,
    ).filter(({ label }) => label === routesCopy.title(1));
    expect(row.serverValue).toMatch(/Salida del vuelo: .*14:20/);
    expect(row.draftValue).not.toContain("Salida del vuelo");
  });

  it("service_in_progress focuses the notice of a removed route", async () => {
    const { user, save } = await edit([arrival, departure], "service_in_progress");
    await user.click(within(group(2)).getByRole("button", { name: `${routesCopy.remove} Ruta 2` }));
    await save();
    await screen.findByText(conflicts.service_in_progress);
    await waitFor(() => expect(document.activeElement?.id).toBe(`${departure.id}-removed`));
  });

  function create() {
    const mocks = buildMockApis();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      "/app/reservaciones/nueva",
    );
    return { ...mocks, user: userEvent.setup() };
  }

  it("stops at 20 routes and allows adding again after removing one", async () => {
    create();
    const add = await screen.findByRole<HTMLButtonElement>("button", { name: routesCopy.add });
    for (let count = 1; count < 20; count++) {
      expect(add.disabled).toBe(false);
      fireEvent.click(add);
    }
    expect(group(20)).toBeTruthy();
    expect(add.disabled).toBe(true);
    expect(screen.getByText(routesCopy.max)).toBeTruthy();
    fireEvent.click(add);
    expect(screen.queryByRole("group", { name: routesCopy.title(21) })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `${routesCopy.remove} Ruta 20` }));
    expect(add.disabled).toBe(false);
    expect(screen.queryByText(routesCopy.max)).toBeNull();
  }, 20_000);

  it("drops the rate choice of a new route when it is removed", async () => {
    const { user, reservationsApi } = create();
    const fillArrival = async (scope: ReturnType<typeof within>) => {
      await scope.findByRole("option", { name: airportOrigin.name });
      await user.selectOptions(
        scope.getByLabelText(es.reservations.form.fields.origin_id),
        airportOrigin.id,
      );
      await scope.findByRole("option", { name: hotelWithZone.name });
      await user.selectOptions(
        scope.getByLabelText(es.reservations.lodgingPicker.selectLabel),
        hotelWithZone.id,
      );
    };
    await user.click(await screen.findByRole("button", { name: routesCopy.add }));
    await user.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Titular sintético",
    );
    await user.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    await fillArrival(within(group(1)));
    await fillArrival(within(group(2)));
    await user.click(await offer(1));
    await user.click(await offer(2));
    await user.click(within(group(2)).getByRole("button", { name: `${routesCopy.remove} Ruta 2` }));
    // A route that was never saved leaves nothing to undo.
    expect(screen.queryByRole("button", { name: routesCopy.undo })).toBeNull();

    await user.click(screen.getByRole("button", { name: routesCopy.add }));
    await fillArrival(within(group(2)));
    expect((await offer(2)).checked).toBe(false);
    expect((await offer(1)).checked).toBe(true);
    const save = screen.getByRole("button", { name: es.catalog.actions.save });
    await user.click(save);
    expect(
      await within(group(2)).findByText(es.reservations.form.rateSelectionRequiredError),
    ).toBeTruthy();
    expect(reservationsApi.createReservation).not.toHaveBeenCalled();

    await user.click(within(group(2)).getByRole("button", { name: `${routesCopy.remove} Ruta 2` }));
    await user.click(save);
    await waitFor(() => expect(reservationsApi.createReservation).toHaveBeenCalledOnce());
    const body = vi.mocked(reservationsApi.createReservation).mock
      .calls[0][2] as TransferReservationCreate;
    expect(body.routes.map((route) => route.rate.choice)).toEqual(["authorized"]);
  }, 20_000);
});

describe("F16c pure timezone converter & privacy URL filters", () => {
  it("handles 23:59, 00:00 and UTC vs UTC-4 day-rollover boundaries in America/Santo_Domingo", () => {
    expect(composeSantoDomingoInstant("2026-12-20", "23:59")).toBe("2026-12-20T23:59:00-04:00");
    expect(composeSantoDomingoInstant("2026-12-21", "00:00")).toBe("2026-12-21T00:00:00-04:00");
    expect(composeSantoDomingoInstant("2026-12-20", "24:00")).toBeNull();
    expect(composeSantoDomingoInstant("2026-02-30", "12:00")).toBeNull();

    // 03:59Z on Dec 21 is still 23:59 on Dec 20 in Santo Domingo (UTC-4)
    expect(extractSantoDomingoDateTime("2026-12-21T03:59:00Z")).toEqual({
      date: "2026-12-20",
      time: "23:59",
    });
    // 04:00Z on Dec 21 rolls over to 00:00 on Dec 21 in Santo Domingo
    expect(extractSantoDomingoDateTime("2026-12-21T04:00:00Z")).toEqual({
      date: "2026-12-21",
      time: "00:00",
    });
    // Midnight UTC on Dec 21 is 20:00 on Dec 20 in Santo Domingo
    expect(extractSantoDomingoDateTime("2026-12-21T00:00:00Z")).toEqual({
      date: "2026-12-20",
      time: "20:00",
    });

    const beforeMidnight = formatSantoDomingoDateTime("2026-12-21T03:59:00Z");
    const afterMidnight = formatSantoDomingoDateTime("2026-12-21T04:00:00Z");
    expect(beforeMidnight).toContain("20");
    expect(beforeMidnight).toMatch(/23:59$/);
    expect(afterMidnight).toContain("21");
    expect(afterMidnight).toMatch(/00:00$/);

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

  it("leaves omitted date_from empty (relative today) and strips sensitive fields (including holder) from URL search", () => {
    const parsedDefault = parseReservationsUrlSearch(
      "?email=secret@invalid&phone=8095550000&public_notes=x&internal_notes=y&members=a&holder=Ana&code=R-0001&rate_status=pending",
    );
    expect(parsedDefault).toEqual({
      date_from: "",
      all_dates: false,
      type: "all",
      status: "all",
      date_to: "",
      search_by: "code",
      search: "R-0001",
      search_destination: "",
      agency_id: "all",
      mode: "all",
      rate_status: "pending",
      page: 1,
    });
    expect("holder" in parsedDefault).toBe(false);
    const serialized = serializeReservationsUrlSearch(parsedDefault);
    expect(serialized).toEqual({
      search_by: "code",
      search: "R-0001",
      rate_status: "pending",
    });
    expect("holder" in serialized).toBe(false);
    expect(JSON.stringify(serialized)).not.toContain("Ana");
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
        csrfToken="csrf-1"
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
          csrfToken="csrf-1"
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
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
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
    expect(requireTransferRevision(reviseMock.mock.calls[0][3]).routes[0].id).toBe(
      sampleReservation.routes[0].id,
    );
    expect(requireTransferRevision(reviseMock.mock.calls[0][3]).routes[0].rate).toEqual({
      choice: "keep",
    });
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
    expect(requireTransferRevision(reviseMock.mock.calls[2][3]).routes[0].rate).toEqual({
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
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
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

  it("renders voucher preview exclusively from /voucher (with the holder contact, no internal notes or prices) with print container isolation", async () => {
    const mocks = buildMockApis();
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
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
    for (const [label, value] of [
      [es.reservations.voucher.phone, "809-555-0177"],
      [es.reservations.voucher.email, "elena@example.invalid"],
      [es.reservations.voucher.languages, "Español"],
      [es.reservations.voucher.members, "Marco Navarro, Lucas Navarro"],
      [es.reservations.voucher.passengers, "2 adultos · 1 niño"],
    ])
      expect(within(voucherSection).getByText(label).nextElementSibling?.textContent).toBe(value);
    expect(within(voucherSection).getByText(/Por: Usuario Sintético/)).toBeTruthy();
    expect(within(voucherSection).getByText(voucherDetails.instructions[0])).toBeTruthy();

    // History button opens audit log with actor_name
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText("Sofía Peña")).toBeTruthy();
  });
});

describe("Review points 1 to 10 on #203", () => {
  const secondRateOption: TransferRateOption = {
    id: "44444444-4444-4444-8444-444444444499",
    revision: 3,
    amount: "70.00",
    child_amount: null,
    infant_amount: null,
    charge_unit: "service",
    currency: "USD",
    vehicle: "SUV VIP",
    max_passengers: 4,
  };

  it("Point 1 (create): retries byte-for-byte identical body when options change/fail after uncertainty, and treats rate-only change as modified content", async () => {
    const getOptions = vi
      .fn<RatesApi["getTransferRateOptions"]>()
      .mockResolvedValueOnce({ data: [singleRateOption, secondRateOption] })
      .mockRejectedValue(new Error("Fallo de red recargando tarifas"));

    const createReservation = vi
      .fn<ReservationsApi["createReservation"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(503, "timeout", "Tiempo agotado", { uncertain: true }),
      )
      .mockResolvedValueOnce({ ...sampleReservation, code: "R-0101" });

    const mocks = buildMockApis({
      rates: { getTransferRateOptions: getOptions },
      reservations: { createReservation },
    });

    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
    await within(lodgingSelect).findByRole("option", { name: hotelWithZone.name });
    await userEvent.selectOptions(lodgingSelect, hotelWithZone.id);
    await userEvent.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    await userEvent.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Diego Prueba",
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();

    // Force options query failure/replacement after uncertainty
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "rate-options"),
    });
    expect(await screen.findByText(es.reservations.form.optionsError)).toBeTruthy();

    // Retry must succeed with exact byte-for-byte identical body & operation_id
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await screen.findByText(es.reservations.form.createdTitle("R-0101"));
    expect(createReservation).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(createReservation.mock.calls[1][2])).toBe(
      JSON.stringify(createReservation.mock.calls[0][2]),
    );

    // Second scenario: changing ONLY the rate radio after uncertain must block new dispatch
    cleanup();
    const getOptions2 = vi
      .fn<RatesApi["getTransferRateOptions"]>()
      .mockResolvedValue({ data: [singleRateOption, secondRateOption] });
    const createReservation2 = vi
      .fn<ReservationsApi["createReservation"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "timeout", "Red", { uncertain: true }))
      .mockResolvedValueOnce({ ...sampleReservation, code: "R-0102" });
    const mocks2 = buildMockApis({
      rates: { getTransferRateOptions: getOptions2 },
      reservations: { createReservation: createReservation2 },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
          reservationsApi={mocks2.reservationsApi}
          catalogApi={mocks2.catalogApi}
          partiesApi={mocks2.partiesApi}
          ratesApi={mocks2.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      "/app/reservaciones/nueva",
    );

    const originSelect2 = await screen.findByLabelText(es.reservations.form.fields.origin_id);
    await within(originSelect2).findByRole("option", { name: airportOrigin.name });
    await userEvent.selectOptions(originSelect2, airportOrigin.id);
    const lodgingSelect2 = screen.getByLabelText(es.reservations.lodgingPicker.selectLabel);
    await within(lodgingSelect2).findByRole("option", { name: hotelWithZone.name });
    await userEvent.selectOptions(lodgingSelect2, hotelWithZone.id);
    await userEvent.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    await userEvent.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "María Tarifa",
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();

    // Change ONLY selected rate radio and submit -> treated as modified content (blocked, zero POSTs)
    await userEvent.click(screen.getByRole("radio", { name: /SUV VIP/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.form.uncertainBlockedEdit)).toBeTruthy();
    expect(createReservation2).toHaveBeenCalledTimes(1);
  });

  it("Point 1 (edit): retries byte-for-byte identical body when options reload/change, and blocks rate-only change after uncertainty", async () => {
    const getOptions = vi
      .fn<RatesApi["getTransferRateOptions"]>()
      .mockResolvedValueOnce({ data: [singleRateOption, secondRateOption] })
      .mockResolvedValueOnce({ data: [{ ...secondRateOption, revision: 99 }] });

    const reviseReservation = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "timeout", "Red", { uncertain: true }))
      .mockResolvedValueOnce({ ...sampleReservation, revision: 2 });

    const mocks = buildMockApis({
      rates: { getTransferRateOptions: getOptions },
      reservations: { reviseReservation },
    });

    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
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

    await screen.findByText(es.reservations.form.keepFrozenNotice);
    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.actions.consultCurrentRates }),
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();

    // Options refresh removes singleRateOption and returns another option
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "rate-options"),
    });
    await screen.findByRole("radio", { name: /SUV VIP/ });
    expect(screen.queryByRole("radio", { name: /Van Ejecutiva/ })).toBeNull();

    // Trying to switch to keepFrozenRate after uncertain is detected as modified content!
    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.actions.keepFrozenRate }),
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.form.uncertainBlockedEdit)).toBeTruthy();
    expect(reviseReservation).toHaveBeenCalledTimes(1);

    // Retry original sends byte-for-byte identical body with singleRateOption + same operation_id!
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(reviseReservation.mock.calls[1][3])).toBe(
      JSON.stringify(reviseReservation.mock.calls[0][3]),
    );
  });

  it("does not take a save before the agency policy arrives, so none is silently lost", async () => {
    let answer: (agency: PartyAgencyRead) => void = () => {};
    const reviseReservation = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockResolvedValue(sampleReservation);
    const mocks = buildMockApis({
      parties: {
        getAgency: vi.fn(() => new Promise<PartyAgencyRead>((resolve) => (answer = resolve))),
      },
      reservations: {
        getReservation: vi.fn().mockResolvedValue(sampleReservation),
        reviseReservation,
      },
    });
    const user = userEvent.setup();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );
    await user.type(await screen.findByLabelText(es.reservations.form.fields.holder_name), " Gil");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: es.catalog.actions.save });
    expect(save.disabled).toBe(true);
    expect(save.getAttribute("aria-busy")).toBe("true");
    answer(agencyRequired);
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(1));
    expect(reviseReservation.mock.calls[0][3].holder_name).toBe("Elena Navarro Gil");
  });

  it("opens the edit form with the current version, not with the copy another screen left", async () => {
    const current = { ...sampleReservation, revision: 2, holder_name: "Elena Gil" };
    const reviseReservation = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockResolvedValue({ ...current, revision: 3 });
    const mocks = buildMockApis({
      reservations: { getReservation: vi.fn().mockResolvedValue(current), reviseReservation },
    });
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
      (queryClient) =>
        queryClient.setQueryData(
          scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
          sampleReservation,
        ),
    );
    const holder = await screen.findByLabelText<HTMLInputElement>(
      es.reservations.form.fields.holder_name,
    );
    expect(holder.value).toBe("Elena Gil");
    await userEvent.type(holder, " Ruiz");
    const save = screen.getByRole<HTMLButtonElement>("button", { name: es.catalog.actions.save });
    await waitFor(() => expect(save.disabled).toBe(false));
    await userEvent.click(save);
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(1));
    expect(reviseReservation.mock.calls[0][3].expected_revision).toBe(2);
  });

  it.each([
    [500, "server_error", es.reservations.errors.loadDetailFailed],
    [404, "not_found", es.reservations.notFoundTitle],
  ])(
    "does not open the edit form with an old copy when its first read answers %i",
    async (status, code, shown) => {
      const current = { ...sampleReservation, revision: 2, holder_name: "Elena Gil" };
      const mocks = buildMockApis({
        reservations: {
          getReservation: vi
            .fn<ReservationsApi["getReservation"]>()
            .mockRejectedValueOnce(new ApiRequestError(status, code, "Fallo sintético"))
            .mockResolvedValue(current),
        },
      });
      renderWithReservationRouter(
        () => (
          <ReservationFormView
            excursionRatesApi={createExcursionRatesApi()}
            {...mocks}
            excursionsApi={createExcursionsApi()}
            mode="edit"
            reservationId={sampleReservation.id}
            membership={adminMembership}
            csrfToken="csrf-1"
          />
        ),
        `/app/reservaciones/${sampleReservation.id}/editar`,
        (queryClient) =>
          queryClient.setQueryData(
            scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
            sampleReservation,
          ),
      );
      expect(await screen.findByText(shown)).toBeTruthy();
      expect(screen.queryByLabelText(es.reservations.form.fields.holder_name)).toBeNull();
      if (status === 404) return;

      await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
      const holder = await screen.findByLabelText<HTMLInputElement>(
        es.reservations.form.fields.holder_name,
      );
      expect(holder.value).toBe("Elena Gil");
    },
  );

  it("Point 2: background detail refetch with revision +1 preserves typed draft and sends pinned base expected_revision", async () => {
    const getReservation = vi
      .fn<ReservationsApi["getReservation"]>()
      .mockResolvedValueOnce(sampleReservation)
      .mockResolvedValue({
        ...sampleReservation,
        revision: 2,
        public_notes: "Otra nota externa",
      });
    const reviseReservation = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockResolvedValue({ ...sampleReservation, revision: 3 });

    const mocks = buildMockApis({
      reservations: { getReservation, reviseReservation },
    });

    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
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

    const publicNotes = await screen.findByLabelText<HTMLTextAreaElement>(
      es.reservations.form.fields.public_notes,
    );
    await userEvent.clear(publicNotes);
    await userEvent.type(publicNotes, "Borrador que no debe perderse");

    // Simulate background refetch returning revision 2
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
    });
    await waitFor(() => expect(getReservation).toHaveBeenCalledTimes(2));

    expect(
      screen.getByLabelText<HTMLTextAreaElement>(es.reservations.form.fields.public_notes).value,
    ).toBe("Borrador que no debe perderse");

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(1));
    expect(reviseReservation.mock.calls[0][3].expected_revision).toBe(1);
    expect(reviseReservation.mock.calls[0][3].public_notes).toBe("Borrador que no debe perderse");
  });

  it("Point 3: allows spaces in the search text, avoids per-keystroke queries, submits on Enter, and syncs on external clear", async () => {
    const listReservations = vi
      .fn<ReservationsApi["listReservations"]>()
      .mockResolvedValue({ data: [sampleReservation], page: 1, has_more: false });
    const mocks = buildMockApis({ reservations: { listReservations } });

    renderWithReservationRouter(({ search, setSearch }) => (
      <ReservationsListView
        reservationsApi={mocks.reservationsApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText(sampleReservation.holder_name);
    const initialCalls = listReservations.mock.calls.length;

    await userEvent.selectOptions(
      screen.getByLabelText(es.reservations.search.criterion),
      "holder",
    );
    const holderInput = screen.getByLabelText<HTMLInputElement>(es.reservations.search.text);
    await userEvent.type(holderInput, "Ana María");
    expect(holderInput.value).toBe("Ana María");
    // No query launched per keystroke
    expect(listReservations).toHaveBeenCalledTimes(initialCalls);

    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(listReservations).toHaveBeenLastCalledWith(
        adminMembership,
        expect.objectContaining({ search_by: "holder", search: "Ana María" }),
        expect.any(AbortSignal),
      ),
    );

    // Removing the search syncs URL back and resets local draft
    await userEvent.click(screen.getByRole("button", { name: es.reservations.search.clear }));
    await waitFor(() => expect(holderInput.value).toBe(""));
  });

  it("Points 4, 5, 6, 8, 9 & 10: validates/sends language, keeps seconds when time untouched, blocks unknown agency policy, uses 'Selecciona una agencia', pending-rate edit flow, and accurate createdDescription", async () => {
    // Part A: agency policy loading/error blocks save; 'Selecciona una agencia'; language + createdDescription (rule_pending / pending)
    const getAgency = vi
      .fn<PartiesApi["getAgency"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "unavailable", "Error temporal"))
      .mockResolvedValue(agencyRequired);

    const rulePendingCreated: Reservation = {
      ...sampleReservation,
      code: "R-0105",
      // The first route has its price; the second one is what the notice has to talk about.
      routes: [
        sampleReservation.routes[0],
        {
          ...sampleReservation.routes[0],
          total: null,
          total_status: "rule_pending",
        },
      ],
    };
    const createReservation = vi
      .fn<ReservationsApi["createReservation"]>()
      .mockResolvedValueOnce(rulePendingCreated);

    const mocks = buildMockApis({
      parties: { getAgency },
      reservations: { createReservation },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
    await within(lodgingSelect).findByRole("option", { name: hotelWithZone.name });
    await userEvent.selectOptions(lodgingSelect, hotelWithZone.id);

    // Point 8: agency empty label
    const agencySelect = screen.getByLabelText(es.catalog.rates.agencyPickerSelectLabel);
    expect(
      within(agencySelect).getByRole("option", { name: es.reservations.form.selectAgencyOption }),
    ).toBeTruthy();
    expect(
      within(agencySelect).queryByRole("option", { name: es.reservations.filters.allAgencies }),
    ).toBeNull();

    // Point 6: agency error inline + Retry blocks save
    await within(agencySelect).findByRole("option", { name: agencyRequired.name ?? "" });
    await userEvent.selectOptions(agencySelect, agencyRequired.id);
    expect(await screen.findByText(es.reservations.form.agencyPolicyError)).toBeTruthy();

    await userEvent.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Claudia Gómez",
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(createReservation).not.toHaveBeenCalled();

    // Retry loads required policy
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
    expect(await screen.findByText(es.reservations.form.agencyReferenceRequiredHint)).toBeTruthy();

    // Point 4: invalid 2-char language blocked; normalized lowercase "fr" sent
    const langInput = screen.getByLabelText(es.reservations.form.fields.language);
    await userEvent.type(langInput, "s1");
    await userEvent.type(screen.getByLabelText(/Referencia de la agencia/), "REF-99");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.reservations.form.validation.languageInvalid)).toBeTruthy();
    expect(createReservation).not.toHaveBeenCalled();

    await userEvent.clear(langInput);
    await userEvent.type(langInput, "FR");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(1));
    expect(createReservation.mock.calls[0][2].language).toBe("fr");
    // Point 10: rule_pending description (does NOT claim precio congelado!)
    expect(
      await screen.findByText(
        es.reservations.form.createdDescriptionFor("authorized", "rule_pending"),
      ),
    ).toBeTruthy();
    expect(es.reservations.form.createdDescriptionFor("pending", "rate_pending")).not.toContain(
      "precio congelado",
    );

    // Part B: Edit pending reservation (Point 5 seconds, Point 4 language edit, Point 9 pending -> consult -> pick OR save pending)
    cleanup();
    const pendingWithSeconds: Reservation = {
      ...sampleReservation,
      source: "office",
      channel: "b2c",
      agency_id: null,
      agency_name: null,
      contact_id: null,
      agency_reference: null,
      language: "en",
      routes: [
        {
          ...sampleReservation.routes[0],
          scheduled_at: "2026-12-20T14:30:45-04:00",
          rate_status: "pending",
          rate: null,
          total: null,
          total_status: "rate_pending",
        },
      ],
    };
    const getOptionsEdit = vi
      .fn<RatesApi["getTransferRateOptions"]>()
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValueOnce({ data: [singleRateOption] });
    const reviseReservation = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockResolvedValue({ ...pendingWithSeconds, revision: 2 });

    const editMocks = buildMockApis({
      rates: { getTransferRateOptions: getOptionsEdit },
      reservations: {
        getReservation: vi.fn().mockResolvedValue(pendingWithSeconds),
        reviseReservation,
      },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={pendingWithSeconds.id}
          reservationsApi={editMocks.reservationsApi}
          catalogApi={editMocks.catalogApi}
          partiesApi={editMocks.partiesApi}
          ratesApi={editMocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${pendingWithSeconds.id}/editar`,
    );

    // Point 9: Pending copy shown (NOT frozen rate notice) + consult rates button visible
    expect(await screen.findByText(es.reservations.form.keepPendingNotice)).toBeTruthy();
    expect(screen.queryByText(es.reservations.form.keepFrozenNotice)).toBeNull();

    // Consult when still empty -> still allows saving as pending + preserves :45 seconds + updates language!
    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.actions.consultCurrentRates }),
    );
    expect(
      await screen.findByText(new RegExp(es.reservations.form.optionsEmptyPendingNotice)),
    ).toBeTruthy();

    const editLang = screen.getByLabelText(es.reservations.form.fields.language);
    await userEvent.clear(editLang);
    await userEvent.type(editLang, "pt");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => expect(reviseReservation).toHaveBeenCalledTimes(1));
    expect(reviseReservation.mock.calls[0][3].language).toBe("pt");
    expect(requireTransferRevision(reviseReservation.mock.calls[0][3]).routes[0].scheduled_at).toBe(
      "2026-12-20T14:30:45-04:00",
    );
    expect(requireTransferRevision(reviseReservation.mock.calls[0][3]).routes[0].rate).toEqual({
      choice: "pending",
    });

    // Re-open pending edit when consult returns rate option -> pick -> save authorized
    cleanup();
    const editMocks2 = buildMockApis({
      rates: {
        getTransferRateOptions: vi.fn().mockResolvedValue({ data: [singleRateOption] }),
      },
      reservations: {
        getReservation: vi.fn().mockResolvedValue(pendingWithSeconds),
        reviseReservation: vi.fn().mockResolvedValue({ ...sampleReservation, revision: 2 }),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={pendingWithSeconds.id}
          reservationsApi={editMocks2.reservationsApi}
          catalogApi={editMocks2.catalogApi}
          partiesApi={editMocks2.partiesApi}
          ratesApi={editMocks2.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${pendingWithSeconds.id}/editar`,
    );
    await screen.findByText(es.reservations.form.keepPendingNotice);
    await userEvent.click(
      screen.getByRole("button", { name: es.reservations.actions.consultCurrentRates }),
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Van Ejecutiva/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() =>
      expect(editMocks2.reservationsApi.reviseReservation).toHaveBeenCalledTimes(1),
    );
    expect(
      (editMocks2.reservationsApi.reviseReservation as ReturnType<typeof vi.fn>).mock.calls[0][3]
        .routes[0].rate,
    ).toEqual({
      choice: "authorized",
      id: singleRateOption.id,
      revision: 1,
    });
  });

  it("Point 7: detail renders language, contact & representative names with 'No disponible' / 'Usuario #N' fallbacks, and history detects contact, same-source rep, language & rate revision/amount diffs", async () => {
    // 1) Detail renders language + contact name on B2B, and 'No disponible' when unresolved (never UUID!)
    const failContactMocks = buildMockApis({
      parties: {
        getContact: vi.fn().mockRejectedValue(new Error("404")),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={failContactMocks.reservationsApi}
          catalogApi={failContactMocks.catalogApi}
          partiesApi={failContactMocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          reservationId={sampleReservation.id}
        />
      ),
      `/app/reservaciones/${sampleReservation.id}`,
    );
    expect(await screen.findByText("es")).toBeTruthy();
    expect(await screen.findByText(es.reservations.unavailableLabel)).toBeTruthy();
    expect(screen.queryByText(agencyContact.id)).toBeNull();

    // 2) Representative detail shows named representative (never 'Usuario #19' when resolved)
    cleanup();
    const repReservation: Reservation = {
      ...sampleReservation,
      source: "representative",
      channel: "b2c",
      agency_id: null,
      agency_name: null,
      contact_id: null,
      agency_reference: null,
      representative_user_id: representativeMember.id,
    };
    const repMocks = buildMockApis({
      reservations: { getReservation: vi.fn().mockResolvedValue(repReservation) },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={repMocks.reservationsApi}
          catalogApi={repMocks.catalogApi}
          partiesApi={repMocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          reservationId={repReservation.id}
        />
      ),
      `/app/reservaciones/${repReservation.id}`,
    );
    expect(await screen.findByText(representativeMember.name)).toBeTruthy();
    expect(screen.queryByText(es.catalog.history.actorUser(representativeMember.id))).toBeNull();

    // 3) History helper detects language, contact_id, same-source representative_user_id, and rate revision/amount with identical total
    const baseSnapshot: ReservationSnapshot = {
      id: sampleReservation.id,
      code: sampleReservation.code,
      status: "active",
      status_reason: null,
      type: "transfer",
      branch_id: "puj-01",
      holder_name: sampleReservation.holder_name,
      email: sampleReservation.email,
      phone: sampleReservation.phone,
      adults: 2,
      children: 0,
      infants: 0,
      members: [],
      language: "es",
      public_notes: null,
      internal_notes: null,
      source: "agency",
      channel: "b2b",
      agency_id: agencyRequired.id,
      contact_id: agencyContact.id,
      agency_reference: "REF-1",
      representative_user_id: null,
      revision: 1,
      routes: [
        {
          id: sampleReservation.routes[0].id,
          origin_id: airportOrigin.id,
          destination_id: hotelWithZone.id,
          kind: "arrival",
          ...inheritedRouteTravelers,
          mode: "private",
          scheduled_at: "2026-12-20T14:30:00-04:00",
          business_date: "2026-12-20",
          flight: null,
          flight_departure_at: null,
          zone_id: zoneBavaroId,
          rate_status: "authorized",
          rate: {
            id: singleRateOption.id,
            revision: 1,
            amount: "25.00",
            child_amount: null,
            infant_amount: null,
            charge_unit: "person",
            currency: "USD",
            vehicle: "Sedán",
            max_passengers: 3,
          },
          total: "50.00",
          total_status: "calculated",
        },
      ],
    };

    const contact2Id = "66666666-6666-4666-8666-666666666669";
    const afterSameTotalDiff: ReservationSnapshot = {
      ...baseSnapshot,
      language: "en",
      contact_id: contact2Id,
      revision: 2,
      routes: [
        {
          ...baseSnapshot.routes[0],
          rate: {
            id: singleRateOption.id,
            revision: 2,
            amount: "50.00",
            child_amount: null,
            infant_amount: null,
            charge_unit: "service",
            currency: "USD",
            vehicle: "Van",
            max_passengers: 6,
          },
          total: "50.00",
        },
      ],
    };

    const diffLines1 = formatReservationChangeSummary(
      {
        operation_id: "op-1",
        entity_id: baseSnapshot.id,
        actor_user_id: 7,
        actor_name: "Sofía Peña",
        before: baseSnapshot,
        after: afterSameTotalDiff,
        occurred_at: "2026-12-17T12:00:00Z",
      },
      {
        resolvePlaceName: (id) => id,
        resolveAgencyName: () => agencyRequired.name ?? "Agencia",
        resolveContactName: (cid) =>
          cid === agencyContact.id
            ? (agencyContact.name ?? "Laura Méndez")
            : es.reservations.unavailableLabel,
        resolveRepresentativeName: (uid) => (uid ? es.catalog.history.actorUser(uid) : "—"),
      },
    );

    expect(diffLines1.some((line) => line.includes("Idioma del pasajero: es → en"))).toBe(true);
    expect(diffLines1.some((line) => line.includes("Laura Méndez → No disponible"))).toBe(true);
    expect(diffLines1.some((line) => line.includes("rev. 1") && line.includes("rev. 2"))).toBe(
      true,
    );

    const suspensionLines = formatReservationChangeSummary(
      {
        operation_id: "op-status",
        entity_id: baseSnapshot.id,
        actor_user_id: 7,
        actor_name: "Sofía Peña",
        before: baseSnapshot,
        after: {
          ...baseSnapshot,
          status: "suspended",
          status_reason: "Vuelo cancelado",
          revision: 2,
        },
        occurred_at: "2026-12-17T12:00:00Z",
      },
      {
        resolvePlaceName: (id) => id,
        resolveAgencyName: () => "Agencia",
        resolveRepresentativeName: () => "—",
      },
    );
    expect(suspensionLines).toHaveLength(2);
    expect(suspensionLines[0]).toContain("Vigente → Suspendida");
    expect(suspensionLines[1]).toContain("Vuelo cancelado");

    // Same-source representative change
    const repBefore: ReservationSnapshot = {
      ...baseSnapshot,
      source: "representative",
      channel: "b2c",
      agency_id: null,
      contact_id: null,
      agency_reference: null,
      representative_user_id: representativeMember.id,
    };
    const repAfter: ReservationSnapshot = {
      ...repBefore,
      representative_user_id: 88,
      revision: 3,
    };
    const diffLines2 = formatReservationChangeSummary(
      {
        operation_id: "op-2",
        entity_id: repBefore.id,
        actor_user_id: 7,
        actor_name: "Sofía Peña",
        before: repBefore,
        after: repAfter,
        occurred_at: "2026-12-17T12:05:00Z",
      },
      {
        resolvePlaceName: (id) => id,
        resolveAgencyName: () => "General",
        resolveContactName: () => es.reservations.unavailableLabel,
        resolveRepresentativeName: (uid) =>
          uid === representativeMember.id
            ? representativeMember.name
            : uid
              ? es.catalog.history.actorUser(uid)
              : "—",
      },
    );
    expect(
      diffLines2.some((line) => line.includes("Diego Morales") && line.includes("Usuario #88")),
    ).toBe(true);
  });

  it("keeps ReservationFormView mounted with typed draft and allows saving when background refetch fails (500 or 404)", async () => {
    const getReservationMock = vi
      .fn<ReservationsApi["getReservation"]>()
      .mockResolvedValueOnce(sampleReservation)
      .mockRejectedValueOnce(new ApiRequestError(500, "server_error", "Fallo temporal de red"))
      .mockRejectedValueOnce(new ApiRequestError(404, "not_found", "No encontrada"));

    const reviseMock = vi.fn<ReservationsApi["reviseReservation"]>().mockResolvedValueOnce({
      ...sampleReservation,
      holder_name: "Elena Navarro Editada",
      revision: 2,
    });

    const mocks = buildMockApis({
      reservations: {
        getReservation: getReservationMock,
        reviseReservation: reviseMock,
      },
    });

    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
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

    const holderInput = await screen.findByLabelText<HTMLInputElement>(
      new RegExp(es.reservations.form.fields.holder_name),
    );
    await userEvent.clear(holderInput);
    await userEvent.type(holderInput, "Elena Navarro Editada");

    // 1) Transient 500 background refetch fails -> form stays mounted with draft
    await queryClient.refetchQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
    });
    await waitFor(() => expect(getReservationMock).toHaveBeenCalledTimes(2));
    expect(
      screen.getByLabelText<HTMLInputElement>(new RegExp(es.reservations.form.fields.holder_name))
        .value,
    ).toBe("Elena Navarro Editada");
    expect(screen.queryByText(es.reservations.errors.loadDetailFailed)).toBeNull();

    // 2) 404 background refetch fails -> form still stays mounted; server decides on save
    await queryClient.refetchQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
    });
    await waitFor(() => expect(getReservationMock).toHaveBeenCalledTimes(3));
    expect(screen.queryByText(es.reservations.notFoundTitle)).toBeNull();
    expect(
      screen.getByLabelText<HTMLInputElement>(new RegExp(es.reservations.form.fields.holder_name))
        .value,
    ).toBe("Elena Navarro Editada");

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(reviseMock).toHaveBeenCalledTimes(1));
    expect(reviseMock.mock.calls[0]?.[3]).toMatchObject({
      expected_revision: 1,
      holder_name: "Elena Navarro Editada",
      routes: [
        {
          id: sampleReservation.routes[0].id,
          flight: sampleReservation.routes[0].flight,
          lead_name: sampleReservation.routes[0].lead_name,
          adults: sampleReservation.routes[0].adults,
          children: sampleReservation.routes[0].children,
          infants: sampleReservation.routes[0].infants,
        },
      ],
    });
  });

  it("keeps ReservationDetailView data with retry banner on transient refetch failure and shows Not Found on 404 refetch", async () => {
    const getReservationMock = vi
      .fn<ReservationsApi["getReservation"]>()
      .mockResolvedValueOnce(sampleReservation)
      .mockRejectedValueOnce(new ApiRequestError(500, "server_error", "Tiempo de espera agotado"))
      .mockResolvedValueOnce({ ...sampleReservation, revision: 2 })
      .mockRejectedValueOnce(new ApiRequestError(404, "not_found", "No encontrada"));

    const mocks = buildMockApis({
      reservations: {
        getReservation: getReservationMock,
      },
    });

    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          reservationId={sampleReservation.id}
        />
      ),
      `/app/reservaciones/${sampleReservation.id}`,
    );

    expect(
      await screen.findByRole("heading", { name: es.reservations.detail.title("R-0001") }),
    ).toBeTruthy();

    // Transient failure preserves data + shows inline error banner with Retry
    await queryClient.refetchQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
    });
    const alertBanner = await screen.findByRole("alert");
    expect(within(alertBanner).getByText(es.reservations.errors.loadDetailFailed)).toBeTruthy();
    expect(within(alertBanner).getByText("Tiempo de espera agotado")).toBeTruthy();
    expect(screen.getAllByText("Elena Navarro").length).toBeGreaterThanOrEqual(1);

    // Clicking Retry recovers and clears alert
    await userEvent.click(
      within(alertBanner).getByRole("button", { name: es.catalog.actions.retry }),
    );
    await waitFor(() =>
      expect(screen.queryByText(es.reservations.errors.loadDetailFailed)).toBeNull(),
    );
    expect(await screen.findByText(/Revisión 2/)).toBeTruthy();

    // 404 on refetch displays Not Found state
    await queryClient.refetchQueries({
      queryKey: scopedQueryKey(adminMembership, "reservations", "detail", sampleReservation.id),
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: es.reservations.notFoundTitle }),
    ).toBeTruthy();
  });

  it("shows single-field 409 conflict diffs for phone-only change, contact-only change, and full comparison fields", async () => {
    const secondContact: PartyContactRead = {
      ...agencyContact,
      id: "44444444-4444-4444-8444-444444444499",
      name: "Carlos Ruiz",
      email: "carlos@caribe.example",
      phone: "+1 809 555 0909",
    };

    // Case A: Server changed ONLY phone
    const serverPhoneUpdated: Reservation = {
      ...sampleReservation,
      revision: 2,
      phone: "+1 829 555 7777",
    };
    const getPhoneRes = vi
      .fn<ReservationsApi["getReservation"]>()
      .mockResolvedValueOnce(sampleReservation)
      .mockResolvedValue(serverPhoneUpdated);
    const revisePhoneMock = vi
      .fn<ReservationsApi["reviseReservation"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "conflict", "Conflicto de revisión", { currentRevision: 2 }),
      );

    const mocksA = buildMockApis({
      reservations: {
        getReservation: getPhoneRes,
        reviseReservation: revisePhoneMock,
      },
    });

    const viewA = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          reservationsApi={mocksA.reservationsApi}
          catalogApi={mocksA.catalogApi}
          partiesApi={mocksA.partiesApi}
          ratesApi={mocksA.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );

    const phoneInput = await screen.findByLabelText<HTMLInputElement>(
      es.reservations.form.fields.phone,
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(await screen.findByText("+1 829 555 7777")).toBeTruthy();
    const phoneRowHeader = screen.getByRole("rowheader", {
      name: es.reservations.form.fields.phone,
    });
    const phoneRow = phoneRowHeader.closest("tr");
    expect(phoneRow).not.toBeNull();
    if (phoneRow) {
      expect(within(phoneRow).getByText("+1 829 555 7777")).toBeTruthy();
      expect(within(phoneRow).getByText(phoneInput.value)).toBeTruthy();
    }
    viewA.unmount();

    // Case B: Server changed ONLY agency contact (resolved via getContact when not in active list)
    const serverContactUpdated: Reservation = {
      ...sampleReservation,
      revision: 2,
      contact_id: secondContact.id,
    };
    const mocksB = buildMockApis({
      reservations: {
        getReservation: vi
          .fn<ReservationsApi["getReservation"]>()
          .mockResolvedValueOnce(sampleReservation)
          .mockResolvedValue(serverContactUpdated),
        reviseReservation: vi
          .fn<ReservationsApi["reviseReservation"]>()
          .mockRejectedValueOnce(
            new ApiRequestError(409, "conflict", "Conflicto de revisión", { currentRevision: 2 }),
          ),
      },
      parties: {
        getContact: vi.fn().mockResolvedValue(secondContact),
      },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          reservationsApi={mocksB.reservationsApi}
          catalogApi={mocksB.catalogApi}
          partiesApi={mocksB.partiesApi}
          ratesApi={mocksB.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );

    await screen.findByLabelText<HTMLSelectElement>(es.reservations.form.fields.contact_id);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    const contactRowHeader = await screen.findByRole("rowheader", {
      name: es.reservations.form.fields.contact_id,
    });
    const contactRow = contactRowHeader.closest("tr");
    expect(contactRow).not.toBeNull();
    if (contactRow) {
      expect(await within(contactRow).findByText("Carlos Ruiz")).toBeTruthy();
      expect(within(contactRow).getByText("Laura Méndez")).toBeTruthy();
    }

    // Unit check for remaining conflict comparison fields: email, flight, members, reference & rate
    const draftValues = reservationToFormValues(sampleReservation);
    const serverAllDiff: Reservation = {
      ...sampleReservation,
      email: "otro@example.com",
      phone: "+1 829 000 0000",
      members: ["Otro Acompañante"],
      contact_id: secondContact.id,
      agency_reference: "REF-SERVER-9",
      routes: [
        {
          ...sampleReservation.routes[0],
          flight: "JB 999",
          rate: {
            id: singleRateOption.id,
            revision: 2,
            amount: "75.00",
            child_amount: null,
            infant_amount: null,
            charge_unit: "service",
            currency: "USD",
            vehicle: "SUV VIP",
            max_passengers: 6,
          },
          total: "75.00",
        },
      ],
    };
    const rows = buildReservationConflictComparison(
      draftValues,
      serverAllDiff,
      {
        resolvePlaceName: (id) => id,
        resolveAgencyName: () => agencyRequired.name ?? "Agencia",
        resolveContactName: (cid) =>
          (cid === secondContact.id ? secondContact.name : agencyContact.name) ??
          es.reservations.unavailableLabel,
        resolveRepresentativeName: () => "—",
      },
      { draftRateLabels: ["Van Ejecutiva · 55.00 USD por vehículo (rev. 1)"] },
    );
    const byLabel = new Map(rows.map((r) => [r.label, r]));
    expect(byLabel.get(es.reservations.form.fields.email)).toEqual({
      label: es.reservations.form.fields.email,
      serverValue: "otro@example.com",
      draftValue: "elena@example.invalid",
    });
    const routeComparison = byLabel.get(es.reservations.routes.title(1));
    expect(routeComparison?.serverValue).toContain("JB 999");
    expect(routeComparison?.draftValue).toContain("AA 1042");
    expect(byLabel.get(es.reservations.form.fields.members)).toEqual({
      label: es.reservations.form.fields.members,
      serverValue: "Otro Acompañante",
      draftValue: "Marco Navarro, Lucas Navarro",
    });
    expect(byLabel.get(es.reservations.form.fields.agency_reference)).toEqual({
      label: es.reservations.form.fields.agency_reference,
      serverValue: "REF-SERVER-9",
      draftValue: "REF-884",
    });
    expect(routeComparison?.serverValue).toContain("SUV VIP · 75.00 USD por vehículo (rev. 2)");
    expect(routeComparison?.draftValue).toContain(
      "Van Ejecutiva · 55.00 USD por vehículo (rev. 1)",
    );
  });

  it("compares reordered, removed, and new routes by saved ID", () => {
    const [first] = sampleReservation.routes;
    const second = { ...first, id: "second-route", flight: "DL 100" };
    const removed = { ...first, id: "removed-route", flight: "IB 501" };
    const base = { ...sampleReservation, routes: [first, second, removed] };
    const draft = reservationToFormValues(base);
    draft.routes = [
      { ...draft.routes[1], flight: "DL 200" },
      draft.routes[0],
      { ...draft.routes[2], routeId: null, flight: "AA 301" },
    ];
    const rows = buildReservationConflictComparison(draft, base, {
      resolvePlaceName: (id) => id,
      resolveAgencyName: (id) => id ?? "",
      resolveRepresentativeName: (id) => String(id),
    });
    const byLabel = new Map(rows.map((row) => [row.label, row]));
    expect(byLabel.get(es.reservations.routes.title(1))).toMatchObject({
      serverValue: expect.stringContaining("DL 100"),
      draftValue: expect.stringContaining("DL 200"),
    });
    expect(byLabel.get(es.reservations.routes.title(2))?.serverValue).toContain(first.flight);
    expect(byLabel.get(es.reservations.routes.title(3))?.serverValue).toBe(
      es.reservations.routes.absent,
    );
    expect(byLabel.get(es.reservations.routes.serverOnly(3))).toMatchObject({
      serverValue: expect.stringContaining("IB 501"),
      draftValue: es.reservations.routes.absent,
    });
  });

  it("renders the routes, combined total and edit link for a multi-route reservation", async () => {
    const multiRouteReservation: Reservation = {
      ...sampleReservation,
      routes: [
        sampleReservation.routes[0],
        {
          id: "88888888-8888-4888-8888-888888888882",
          origin_id: hotelWithZone.id,
          origin_name: hotelWithZone.name,
          destination_id: airportOrigin.id,
          destination_name: airportOrigin.name,
          kind: "departure",
          ...inheritedRouteTravelers,
          mode: "shared",
          scheduled_at: "2026-12-27T11:15:00-04:00",
          business_date: "2026-12-27",
          flight: "DL 408",
          flight_departure_at: "2026-12-27T14:00:30-04:00",
          zone_id: zoneBavaroId,
          rate_status: "authorized",
          rate: {
            id: "44444444-4444-4444-8444-444444444499",
            revision: 3,
            amount: "70.00",
            child_amount: null,
            infant_amount: null,
            charge_unit: "service",
            currency: "USD",
            vehicle: "Minibús Turístico",
            max_passengers: 12,
          },
          total: "70.00",
          total_status: "calculated",
        },
      ],
    };

    const multiVoucher: ReservationVoucher = {
      ...voucherDetails,
      type: "transfer",
      code: multiRouteReservation.code,
      status: "active",
      revision: multiRouteReservation.revision,
      holder_name: multiRouteReservation.holder_name,
      members: multiRouteReservation.members,
      adults: multiRouteReservation.adults,
      children: multiRouteReservation.children,
      infants: multiRouteReservation.infants,
      public_notes: multiRouteReservation.public_notes,
      agency_name: multiRouteReservation.agency_name,
      agency_reference: multiRouteReservation.agency_reference,
      routes: multiRouteReservation.routes.map((routeItem) => ({
        kind: routeItem.kind,
        mode: routeItem.mode,
        origin_name: routeItem.origin_name,
        origin_zone_name: null,
        destination_name: routeItem.destination_name,
        destination_zone_name: null,
        scheduled_at: routeItem.scheduled_at,
        flight: routeItem.flight,
        flight_departure_at: routeItem.flight_departure_at,
        lead_name: null,
        passengers: null,
      })),
    };

    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(multiRouteReservation),
        getReservationVoucher: vi.fn().mockResolvedValue(multiVoucher),
      },
    });

    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          reservationId={multiRouteReservation.id}
        />
      ),
      `/app/reservaciones/${multiRouteReservation.id}`,
    );

    expect((await screen.findAllByText("AA 1042")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Ruta 1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Ruta 2").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Rutas (2)" })).toBeTruthy();
    expect(screen.getAllByText("DL 408").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("55.00 USD")).toBeTruthy();
    expect(screen.getByText("70.00 USD")).toBeTruthy();

    expect(screen.getByText("125.00 USD")).toBeTruthy();
    expect(screen.getAllByText("Fecha y hora de llegada")).toHaveLength(2);
    expect(screen.getAllByText("Fecha y hora de recogida")).toHaveLength(2);
    // The detail and the voucher name it differently.
    for (const label of [
      es.reservations.routes.flightDeparture,
      es.reservations.voucher.flightDeparture,
    ])
      expect(screen.getByText(label).nextElementSibling?.textContent).toMatch(/14:00/);
    expect(screen.getByRole("link", { name: es.catalog.actions.edit })).toBeTruthy();
  });

  it.each([
    ["active", null, true],
    ["suspended", "Vuelo cancelado", true],
    ["cancelled", "Solicitud del cliente", false],
  ] as const)(
    "shows the %s status in list and detail, with edit only while it can change",
    async (status, status_reason, editable) => {
      const reservation: Reservation = { ...sampleReservation, status, status_reason };
      const mocks = buildMockApis({
        reservations: {
          getReservation: vi.fn().mockResolvedValue(reservation),
          listReservations: vi
            .fn()
            .mockResolvedValue({ data: [reservation], page: 1, has_more: false }),
        },
      });
      const list = renderWithReservationRouter(({ search, setSearch }) => (
        <ReservationsListView
          reservationsApi={mocks.reservationsApi}
          partiesApi={mocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ));
      const row = within(await screen.findByRole("row", { name: /R-0001/ }));
      expect(row.getByText(es.reservations.statusNames[status])).toBeTruthy();
      expect(row.queryByRole("link", { name: es.reservations.actions.edit }) !== null).toBe(
        editable,
      );
      list.unmount();

      renderWithReservationRouter(
        () => (
          <ReservationDetailView
            reservationsApi={mocks.reservationsApi}
            catalogApi={mocks.catalogApi}
            partiesApi={mocks.partiesApi}
            membership={adminMembership}
            csrfToken="csrf-1"
            reservationId={reservation.id}
          />
        ),
        `/app/reservaciones/${reservation.id}`,
      );
      expect(await screen.findByText(es.reservations.statusNames[status])).toBeTruthy();
      expect(screen.queryByText(es.reservations.statusReason) !== null).toBe(
        status_reason !== null,
      );
      if (status_reason) expect(screen.getByText(status_reason)).toBeTruthy();
      expect(screen.queryByRole("link", { name: es.reservations.actions.edit }) !== null).toBe(
        editable,
      );
    },
  );

  it.each([
    ["arrival", "de llegada"],
    ["departure", "de recogida"],
    ["local", "de recogida"],
    ["interport", "del servicio"],
    [undefined, "del servicio"],
  ] as const)("labels the schedule for route type %s", (kind, suffix) => {
    expect(reservationRouteScheduleLabel(kind, "date")).toBe(`Fecha ${suffix}`);
    expect(reservationRouteScheduleLabel(kind, "time")).toBe(`Hora ${suffix}`);
    expect(reservationRouteScheduleLabel(kind)).toBe(`Fecha y hora ${suffix}`);
  });

  it("creates an arrival and a departure with explicit rate choices and route traveler overrides", async () => {
    const mocks = buildMockApis();
    const user = userEvent.setup();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
    await user.click(await screen.findByRole("button", { name: es.reservations.routes.add }));
    const first = screen.getByRole("group", { name: "Ruta 1" });
    const second = screen.getByRole("group", { name: "Ruta 2" });
    expect(screen.getByRole("heading", { name: "1. Rutas del traslado" })).toBeTruthy();
    expect(within(second).getByLabelText("Fecha del servicio")).toBeTruthy();
    await within(first).findByRole("option", { name: airportOrigin.name });
    await user.selectOptions(
      within(first).getByLabelText(es.reservations.form.fields.origin_id),
      airportOrigin.id,
    );
    await user.selectOptions(
      within(first).getByLabelText(es.reservations.lodgingPicker.selectLabel),
      hotelWithZone.id,
    );
    expect(await within(first).findByLabelText("Fecha de llegada")).toBeTruthy();
    await user.selectOptions(
      within(second).getByLabelText(es.reservations.form.fields.origin_id),
      "lodging",
    );
    await user.selectOptions(
      within(second).getByLabelText(es.reservations.routes.origin, { exact: true }),
      hotelWithZone.id,
    );
    await user.selectOptions(
      within(second).getByLabelText(es.reservations.routes.placeType),
      "airport",
    );
    await within(within(second).getByLabelText(es.reservations.routes.destination)).findByRole(
      "option",
      { name: airportOrigin.name },
    );
    await user.selectOptions(
      within(second).getByLabelText(es.reservations.routes.destination),
      airportOrigin.id,
    );
    expect(await within(second).findByLabelText("Fecha de recogida")).toBeTruthy();
    expect(within(second).getByLabelText("Hora de recogida")).toBeTruthy();
    await user.click(
      within(second).getByRole("switch", { name: es.reservations.routes.leadOverride }),
    );
    await user.type(
      within(second).getByLabelText(es.reservations.routes.lead, { exact: true }),
      "Encargada sintética",
    );
    await user.click(
      within(second).getByRole("switch", { name: es.reservations.routes.passengerOverride }),
    );
    const adults = within(second).getByLabelText(es.reservations.form.fields.adults);
    await user.clear(adults);
    await user.type(adults, "2");
    await user.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Titular sintético",
    );
    await user.click(screen.getByRole("radio", { name: es.reservations.sources.office }));
    await user.click(await within(first).findByRole("radio", { name: /Van Ejecutiva/ }));
    await user.click(await within(second).findByRole("radio", { name: /Van Ejecutiva/ }));
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(mocks.reservationsApi.createReservation).toHaveBeenCalledOnce());
    for (const [direction, passengers] of [
      ["arrival", 1],
      ["departure", 2],
    ] as const) {
      expect(mocks.ratesApi.getTransferRateOptions).toHaveBeenCalledWith(
        adminMembership,
        expect.objectContaining({
          direction,
          passengers,
          origin_id: airportOrigin.id,
          zone_id: zoneBavaroId,
        }),
        expect.anything(),
      );
    }
    expect(
      (
        vi.mocked(mocks.reservationsApi.createReservation).mock
          .calls[0][2] as TransferReservationCreate
      ).routes,
    ).toEqual([
      expect.objectContaining({
        origin_id: airportOrigin.id,
        destination_id: hotelWithZone.id,
        lead_name: null,
        adults: null,
        children: null,
        infants: null,
        rate: {
          choice: "authorized",
          id: singleRateOption.id,
          revision: singleRateOption.revision,
        },
      }),
      expect.objectContaining({
        origin_id: hotelWithZone.id,
        destination_id: airportOrigin.id,
        lead_name: "Encargada sintética",
        adults: 2,
        children: 0,
        infants: 0,
        rate: {
          choice: "authorized",
          id: singleRateOption.id,
          revision: singleRateOption.revision,
        },
      }),
    ]);
  });

  it("requires renewed pending-rate confirmation when a local route changes", async () => {
    const mocks = buildMockApis();
    const user = userEvent.setup();
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="create"
          initialType="transfer"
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
    const route = within(await screen.findByRole("group", { name: "1. Rutas del traslado" }));
    await user.selectOptions(
      route.getByLabelText(es.reservations.form.fields.origin_id),
      "lodging",
    );
    const origin = await route.findByLabelText(es.reservations.routes.origin, { exact: true });
    await within(origin).findByRole("option", { name: hotelWithZone.name });
    await user.selectOptions(origin, hotelWithZone.id);
    const destination = await route.findByLabelText(es.reservations.lodgingPicker.selectLabel);
    await within(destination).findByRole("option", { name: hotelWithoutZone.name });
    await user.selectOptions(destination, hotelWithoutZone.id);
    await user.type(
      screen.getByLabelText(es.reservations.form.fields.holder_name),
      "Titular sintético",
    );
    await user.click(screen.getByRole("radio", { name: es.reservations.sources.office }));

    const confirmation = () =>
      route.findByRole<HTMLInputElement>("checkbox", {
        name: es.reservations.routes.pendingConfirm,
      });
    const save = screen.getByRole("button", { name: es.catalog.actions.save });
    const createReservation = vi.mocked(mocks.reservationsApi.createReservation);
    await confirmation();
    await user.click(save);
    expect(createReservation).not.toHaveBeenCalled();

    await user.click(await confirmation());
    const date = route.getByLabelText<HTMLInputElement>("Fecha de recogida");
    const originalDate = date.value;
    const nextDate = new Date(originalDate);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    fireEvent.change(date, { target: { value: nextDate.toISOString().slice(0, 10) } });
    expect((await confirmation()).checked).toBe(false);
    fireEvent.change(date, { target: { value: originalDate } });
    expect((await confirmation()).checked).toBe(false);

    await user.click(await confirmation());
    await user.selectOptions(destination, "");
    await user.selectOptions(destination, hotelWithoutZone.id);
    expect((await confirmation()).checked).toBe(false);

    await user.click(await confirmation());
    const adults = screen.getByLabelText(es.reservations.form.fields.adults);
    await user.clear(adults);
    await user.type(adults, "2");
    expect((await confirmation()).checked).toBe(false);
    await user.click(save);
    expect(createReservation).not.toHaveBeenCalled();

    await user.click(await confirmation());
    await user.click(save);
    await waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    expect(
      (createReservation.mock.calls[0][2] as TransferReservationCreate).routes[0].rate,
    ).toEqual({ choice: "pending" });
  });

  it("reorders, removes and restores existing routes and submits both IDs with explicit nullable fields", async () => {
    const multiRouteReservation: Reservation = {
      ...sampleReservation,
      routes: [
        sampleReservation.routes[0],
        {
          id: "88888888-8888-4888-8888-888888888882",
          origin_id: hotelWithZone.id,
          origin_name: hotelWithZone.name,
          destination_id: airportOrigin.id,
          destination_name: airportOrigin.name,
          kind: "departure",
          ...inheritedRouteTravelers,
          mode: "shared",
          scheduled_at: "2026-12-27T11:15:00-04:00",
          business_date: "2026-12-27",
          flight: "DL 408",
          flight_departure_at: "2026-12-27T14:00:30-04:00",
          zone_id: zoneBavaroId,
          rate_status: "authorized",
          rate: {
            id: "44444444-4444-4444-8444-444444444499",
            revision: 3,
            amount: "70.00",
            child_amount: null,
            infant_amount: null,
            charge_unit: "service",
            currency: "USD",
            vehicle: "Minibús Turístico",
            max_passengers: 12,
          },
          total: "70.00",
          total_status: "calculated",
        },
      ],
    };

    const reviseSpy = vi.fn().mockResolvedValue(multiRouteReservation);
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(multiRouteReservation),
        reviseReservation: reviseSpy,
      },
    });

    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={multiRouteReservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${multiRouteReservation.id}/editar`,
    );

    expect(
      await screen.findByRole("heading", {
        name: es.reservations.form.editHeading(multiRouteReservation.code),
      }),
    ).toBeTruthy();
    const second = screen.getByRole("group", { name: "Ruta 2" });
    await userEvent.click(within(second).getByRole("button", { name: "Subir Ruta 2" }));
    const first = screen.getByRole("group", { name: "Ruta 1" });
    expect(first).toBe(document.activeElement);
    await userEvent.click(within(first).getByRole("button", { name: "Quitar Ruta 1" }));
    expect(screen.getByText(/se retirará de Operaciones al guardar/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(screen.getByRole("group", { name: "Ruta 1" })).toBe(document.activeElement);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(reviseSpy).toHaveBeenCalledOnce());
    const [, , , payload] = reviseSpy.mock.calls[0];
    expect(payload.expected_revision).toBe(multiRouteReservation.revision);
    expect(payload.routes).toEqual([
      expect.objectContaining({
        id: multiRouteReservation.routes[1].id,
        flight: "DL 408",
        flight_departure_at: "2026-12-27T14:00:30-04:00",
        lead_name: null,
        adults: null,
        children: null,
        infants: null,
        rate: { choice: "keep" },
      }),
      expect.objectContaining({ id: multiRouteReservation.routes[0].id, rate: { choice: "keep" } }),
    ]);
  });

  it("shows the edit link on every row, including multi-route reservations", async () => {
    const multiRouteRow: Reservation = {
      ...sampleReservation,
      id: "77777777-7777-4777-8777-777777777779",
      code: "R-0009",
      holder_name: "Sofía Blanco",
      routes: [
        sampleReservation.routes[0],
        {
          ...sampleReservation.routes[0],
          id: "88888888-8888-4888-8888-888888888889",
          flight: "IB 6500",
        },
      ],
    };

    const mocks = buildMockApis({
      reservations: {
        listReservations: vi.fn().mockResolvedValue({
          data: [sampleReservation, multiRouteRow],
          page: 1,
          has_more: false,
        }),
      },
    });

    renderWithReservationRouter(({ search, setSearch }) => (
      <ReservationsListView
        reservationsApi={mocks.reservationsApi}
        partiesApi={mocks.partiesApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    const tableRegion = await screen.findByRole("region", { name: es.reservations.tableTitle });
    const singleRow = (await within(tableRegion).findByText("R-0001")).closest("tr");
    const multiRow = (await within(tableRegion).findByText("R-0009")).closest("tr");
    expect(singleRow).not.toBeNull();
    expect(multiRow).not.toBeNull();
    if (singleRow && multiRow) {
      expect(
        within(singleRow)
          .getByRole("link", { name: es.reservations.actions.edit })
          .getAttribute("href"),
      ).toBe(`/app/reservaciones/${sampleReservation.id}/editar`);
      expect(
        within(multiRow)
          .getByRole("link", { name: es.reservations.actions.edit })
          .getAttribute("href"),
      ).toBe(`/app/reservaciones/${multiRouteRow.id}/editar`);
      expect(multiRow.querySelectorAll(".reservation-list-routes li")).toHaveLength(2);
    }
  });

  it("names the page when the reservation to edit does not exist", async () => {
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi
          .fn()
          .mockRejectedValue(new ApiRequestError(404, "not_found", "Recurso no encontrado.")),
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          {...mocks}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          membership={adminMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: es.reservations.notFoundTitle }),
    ).toBeTruthy();
  });

  it.each([
    ["nothing", null, null, []],
    ["the person in charge", "Luis Ruta", null, ["Encargado: Luis Ruta"]],
    [
      "the passengers",
      null,
      { adults: 1, children: 2, infants: 1 },
      ["Pasajeros: 1 adulto · 2 niños · 1 infante"],
    ],
    [
      "both",
      "Luis Ruta",
      { adults: 3, children: 0, infants: 0 },
      ["Encargado: Luis Ruta", "Pasajeros: 3 adultos"],
    ],
  ] as const)(
    "prints on a voucher route what it changes: %s",
    (_case, lead_name, passengers, expected) => {
      render(
        <ReservationVoucherPreview
          voucher={{
            ...sampleVoucher,
            routes: [{ ...sampleVoucher.routes[0], lead_name, passengers }],
          }}
        />,
      );
      const rows = [...document.querySelectorAll(".voucher-route-card dl > div")].map(
        (row) => `${row.querySelector("dt")?.textContent}: ${row.querySelector("dd")?.textContent}`,
      );
      expect(rows.slice(2)).toEqual(expected);
    },
  );

  it("renders both route cards cleanly in ReservationVoucherPreview when two routes share identical time, mode and places", () => {
    const identicalRoute = {
      kind: "arrival" as const,
      mode: "private" as const,
      origin_name: airportOrigin.name,
      origin_zone_name: null,
      destination_name: hotelWithZone.name,
      destination_zone_name: "Bávaro",
      scheduled_at: "2026-12-20T14:30:00-04:00",
      flight: "AA 1042",
      flight_departure_at: null,
      lead_name: null,
      passengers: null,
    };
    const errorSpy = vi.spyOn(console, "error");
    try {
      render(
        <ReservationVoucherPreview
          voucher={{
            ...voucherDetails,
            type: "transfer",
            code: "R-0090",
            status: "active",
            revision: 1,
            holder_name: "Elena Navarro",
            members: [],
            adults: 2,
            children: 0,
            infants: 0,
            public_notes: null,
            agency_name: null,
            agency_reference: null,
            routes: [identicalRoute, { ...identicalRoute }],
          }}
        />,
      );

      const cards = document.querySelectorAll(".voucher-route-card");
      expect(cards).toHaveLength(2);
      expect(screen.getAllByText(airportOrigin.name)).toHaveLength(2);
      expect(screen.getAllByText(hotelWithZone.name)).toHaveLength(2);
      const duplicateKeyWarnings = errorSpy.mock.calls.filter((call) =>
        call.some((arg) => String(arg).includes("same key")),
      );
      expect(duplicateKeyWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("refreshes relative date_from on Santo Domingo midnight and focus while keeping explicitly pinned dates fixed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date("2026-12-18T23:59:50-04:00"));
      expect(
        msUntilNextSantoDomingoMidnight(
          "2026-12-18",
          new Date("2026-12-18T23:59:50-04:00").getTime(),
        ),
      ).toBe(10_050);

      // Explicit ?date_from matching today is preserved directly as explicit date_from in URL
      const explicitSameDay = parseReservationsUrlSearch("?date_from=2026-12-18");
      expect(explicitSameDay.date_from).toBe("2026-12-18");
      expect(serializeReservationsUrlSearch(explicitSameDay)).toEqual({ date_from: "2026-12-18" });
      expect(serializeReservationsUrlSearch(createDefaultReservationsUrlSearch())).toEqual({});

      // 1) Relative date_from (omitted from URL) advances at RD midnight and window focus
      const listRelativeSpy = vi
        .fn<ReservationsApi["listReservations"]>()
        .mockResolvedValue({ data: [sampleReservation], page: 1, has_more: false });
      const relativeMocks = buildMockApis({ reservations: { listReservations: listRelativeSpy } });

      renderWithReservationRouter(({ search, setSearch }) => (
        <ReservationsListView
          reservationsApi={relativeMocks.reservationsApi}
          partiesApi={relativeMocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ));

      await waitFor(() =>
        expect(listRelativeSpy).toHaveBeenCalledWith(
          adminMembership,
          expect.objectContaining({ date_from: "2026-12-18" }),
          expect.any(AbortSignal),
        ),
      );
      const dateFromInput = screen.getByLabelText<HTMLInputElement>(
        es.reservations.filters.dateFrom,
      );
      expect(dateFromInput.value).toBe("2026-12-18");

      // Cross Santo Domingo midnight via scheduled midnight timer
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      await waitFor(() => {
        expect(dateFromInput.value).toBe("2026-12-19");
        expect(listRelativeSpy).toHaveBeenCalledWith(
          adminMembership,
          expect.objectContaining({ date_from: "2026-12-19" }),
          expect.any(AbortSignal),
        );
      });

      // Advance clock past another midnight and regain window focus
      vi.setSystemTime(new Date("2026-12-20T00:05:00-04:00"));
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() => {
        expect(dateFromInput.value).toBe("2026-12-20");
        expect(listRelativeSpy).toHaveBeenCalledWith(
          adminMembership,
          expect.objectContaining({ date_from: "2026-12-20" }),
          expect.any(AbortSignal),
        );
      });

      cleanup();

      // 2) Explicitly pinned date_from must NOT change across midnight or focus
      vi.setSystemTime(new Date("2026-12-18T23:59:50-04:00"));
      const listPinnedSpy = vi
        .fn<ReservationsApi["listReservations"]>()
        .mockResolvedValue({ data: [sampleReservation], page: 1, has_more: false });
      const pinnedMocks = buildMockApis({ reservations: { listReservations: listPinnedSpy } });
      const pinnedSearch = parseReservationsUrlSearch("?date_from=2026-12-18");

      renderWithReservationRouter(() => (
        <ReservationsListView
          reservationsApi={pinnedMocks.reservationsApi}
          partiesApi={pinnedMocks.partiesApi}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={pinnedSearch}
          onSearchChange={vi.fn()}
        />
      ));
      await waitFor(() =>
        expect(listPinnedSpy).toHaveBeenCalledWith(
          adminMembership,
          expect.objectContaining({ date_from: "2026-12-18" }),
          expect.any(AbortSignal),
        ),
      );
      const pinnedInput = screen.getByLabelText<HTMLInputElement>(es.reservations.filters.dateFrom);
      expect(pinnedInput.value).toBe("2026-12-18");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      vi.setSystemTime(new Date("2026-12-19T00:05:00-04:00"));
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });

      expect(pinnedInput.value).toBe("2026-12-18");
      const calledWithNextDay = listPinnedSpy.mock.calls.some(
        ([, filters]) => filters?.date_from === "2026-12-19",
      );
      expect(calledWithNextDay).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("integrates with createBusinessRouter (validateSearch + useSearch) for relative vs fixed date_from across midnight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const requestedReservationUrls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url =
            typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          const parsed = new URL(url, "http://localhost");
          if (parsed.pathname === "/api/apollo/v1/reservations") {
            requestedReservationUrls.push(parsed.search);
            return new Response(
              JSON.stringify({ data: [sampleReservation], page: 1, has_more: false }),
              {
                status: 200,
                headers: { "Content-Type": "application/json" },
              },
            );
          }
          if (parsed.pathname === "/api/apollo/v1/parties/agencies") {
            return new Response(JSON.stringify({ data: [], page: 1, has_more: false }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }),
      );

      // 1) Relative URL (/app/reservaciones without date_from): updates at RD midnight & stays absent on other filter change
      vi.setSystemTime(new Date("2026-12-18T23:59:50-04:00"));
      const relClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const relRouter = createBusinessRouter({
        authGateway: createFakeAuthGateway(adminMembership),
        queryClient: relClient,
        onNavigateExternal: vi.fn(),
        history: createMemoryHistory({ initialEntries: ["/app/reservaciones?view=list"] }),
      });
      render(
        <QueryClientProvider client={relClient}>
          <RouterProvider router={relRouter} />
        </QueryClientProvider>,
      );

      const relDateFrom = await screen.findByLabelText<HTMLInputElement>(
        es.reservations.filters.dateFrom,
      );
      expect(relDateFrom.value).toBe("2026-12-18");
      await waitFor(() =>
        expect(requestedReservationUrls.some((q) => q.includes("date_from=2026-12-18"))).toBe(true),
      );
      expect(relRouter.state.location.searchStr).toBe("?view=list");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      await waitFor(() => {
        expect(relDateFrom.value).toBe("2026-12-19");
        expect(requestedReservationUrls.some((q) => q.includes("date_from=2026-12-19"))).toBe(true);
      });
      expect(relRouter.state.location.searchStr).toBe("?view=list");

      // Changing another filter must NOT write date_from into the URL when relative
      const modeSelect = screen.getByLabelText<HTMLSelectElement>(es.reservations.filters.mode);
      await userEvent.selectOptions(modeSelect, "private");
      await waitFor(() => expect(relRouter.state.location.searchStr).toBe("?mode=private"));
      expect(relRouter.state.location.searchStr).not.toContain("date_from");
      await waitFor(() =>
        expect(
          requestedReservationUrls.some(
            (q) => q.includes("date_from=2026-12-19") && q.includes("mode=private"),
          ),
        ).toBe(true),
      );

      cleanup();
      requestedReservationUrls.length = 0;

      // 2) Fixed date_from equal to today (?date_from=2026-12-18): stays fixed across midnight & stays in URL
      vi.setSystemTime(new Date("2026-12-18T23:59:50-04:00"));
      const fixedTodayClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const fixedTodayRouter = createBusinessRouter({
        authGateway: createFakeAuthGateway(adminMembership),
        queryClient: fixedTodayClient,
        onNavigateExternal: vi.fn(),
        history: createMemoryHistory({
          initialEntries: ["/app/reservaciones?date_from=2026-12-18"],
        }),
      });
      render(
        <QueryClientProvider client={fixedTodayClient}>
          <RouterProvider router={fixedTodayRouter} />
        </QueryClientProvider>,
      );

      const fixedTodayInput = await screen.findByLabelText<HTMLInputElement>(
        es.reservations.filters.dateFrom,
      );
      expect(fixedTodayInput.value).toBe("2026-12-18");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      expect(fixedTodayInput.value).toBe("2026-12-18");
      expect(requestedReservationUrls.some((q) => q.includes("date_from=2026-12-19"))).toBe(false);
      await userEvent.selectOptions(
        screen.getByLabelText<HTMLSelectElement>(es.reservations.filters.mode),
        "private",
      );
      await waitFor(() =>
        expect(fixedTodayRouter.state.location.searchStr).toContain("date_from=2026-12-18"),
      );

      cleanup();
      requestedReservationUrls.length = 0;

      // 3) Fixed past date (?date_from=2026-12-10): stays fixed across midnight
      vi.setSystemTime(new Date("2026-12-18T23:59:50-04:00"));
      const pastClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const pastRouter = createBusinessRouter({
        authGateway: createFakeAuthGateway(adminMembership),
        queryClient: pastClient,
        onNavigateExternal: vi.fn(),
        history: createMemoryHistory({
          initialEntries: ["/app/reservaciones?date_from=2026-12-10"],
        }),
      });
      render(
        <QueryClientProvider client={pastClient}>
          <RouterProvider router={pastRouter} />
        </QueryClientProvider>,
      );

      const pastInput = await screen.findByLabelText<HTMLInputElement>(
        es.reservations.filters.dateFrom,
      );
      expect(pastInput.value).toBe("2026-12-10");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      expect(pastInput.value).toBe("2026-12-10");
      expect(requestedReservationUrls.some((q) => q.includes("date_from=2026-12-19"))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("F25b reservation lifecycle", () => {
  const copy = es.reservations.lifecycle;
  const lifecycleMembership: Membership = {
    ...adminMembership,
    capabilities: [...adminMembership.capabilities, "reservations.suspend", "reservations.cancel"],
  };
  const withCapabilities = (...capabilities: string[]): Membership => ({
    ...reservationsReadOnlyMembership,
    capabilities: ["reservations.view", ...capabilities],
  });
  const suspended: Reservation = {
    ...sampleReservation,
    status: "suspended",
    status_reason: "Vuelo aplazado: dato interno",
    revision: 4,
  };
  const cancelled: Reservation = { ...suspended, status: "cancelled" };
  const conflict = (code: string) =>
    new ApiRequestError(409, code, "Mensaje del servidor", { uncertain: false });

  function openDetail(
    reservation: Reservation,
    reservations: Partial<ReservationsApi> = {},
    membership = lifecycleMembership,
  ) {
    const mocks = buildMockApis({
      reservations: { getReservation: vi.fn().mockResolvedValue(reservation), ...reservations },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={membership}
          csrfToken="csrf-1"
          reservationId={reservation.id}
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    return mocks.reservationsApi;
  }

  function openForm(
    reservation: Reservation,
    reservations: Partial<ReservationsApi> = {},
    { reactivate = true, options = [singleRateOption] as TransferRateOption[] } = {},
  ) {
    const mocks = buildMockApis({
      reservations: { getReservation: vi.fn().mockResolvedValue(reservation), ...reservations },
      rates: { getTransferRateOptions: vi.fn().mockResolvedValue({ data: options }) },
    });
    renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reactivate={reactivate}
          reservationId={reservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={lifecycleMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${reservation.id}/reactivar`,
    );
    return mocks.reservationsApi;
  }

  const openDialog = async (label: string) => {
    await userEvent.click(await screen.findByRole("button", { name: label }));
    return within(await screen.findByRole("alertdialog"));
  };
  const reactivateButton = () => screen.findByRole("button", { name: copy.reactivateSubmit });
  const dateInput = () =>
    screen.getByLabelText<HTMLInputElement>(reservationRouteScheduleLabel("arrival", "date"));

  it.each([
    ["reservations.suspend", "active", [copy.suspend]],
    ["reservations.suspend", "suspended", []],
    ["reservations.cancel", "active", [copy.cancel]],
    ["reservations.cancel", "suspended", [copy.cancel]],
    ["reservations.write", "active", []],
    ["reservations.write", "suspended", []],
    ["reservations.suspend reservations.write", "suspended", [copy.reactivate]],
    [
      "reservations.suspend reservations.write reservations.cancel",
      "active",
      [copy.suspend, copy.cancel],
    ],
    ["reservations.suspend reservations.write reservations.cancel", "cancelled", []],
  ] as const)(
    "with %s offers only the allowed actions on a %s reservation",
    async (granted, status, expected) => {
      openDetail({ ...suspended, status }, {}, withCapabilities(...granted.split(" ")));
      await screen.findByRole("heading", { name: /R-0001/, level: 1 });
      const offered = [copy.suspend, copy.reactivate, copy.cancel].filter(
        (name) => screen.queryByRole("button", { name }) ?? screen.queryByRole("link", { name }),
      );
      expect(offered).toEqual(expected);
    },
  );

  it("suspends the whole reservation with an optional internal reason and moves focus", async () => {
    const suspendReservation = vi.fn().mockResolvedValue({ ...suspended, revision: 2 });
    openDetail(sampleReservation, { suspendReservation });
    const dialog = await openDialog(copy.suspend);
    expect(dialog.getByText(copy.suspendDescription)).toBeTruthy();
    expect(dialog.getByText(copy.reasonHint)).toBeTruthy();
    const reason = dialog.getByLabelText<HTMLTextAreaElement>(copy.reasonOptional);
    expect(document.activeElement).toBe(reason);
    expect(reason.maxLength).toBe(500);

    await userEvent.click(dialog.getByRole("button", { name: copy.back }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: copy.suspend })),
    );

    const again = await openDialog(copy.suspend);
    await userEvent.click(again.getByRole("button", { name: copy.suspend }));
    const notice = await screen.findByText(copy.suspendedNotice("R-0001"));
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(suspendReservation).toHaveBeenCalledWith(
      lifecycleMembership,
      "csrf-1",
      sampleReservation.id,
      { operation_id: expect.any(String), expected_revision: 1 },
    );
  });

  it("requires a reason to cancel, never labels the exit as cancel and sends the trimmed reason", async () => {
    const api = openDetail(suspended);
    const dialog = await openDialog(copy.cancel);
    expect(dialog.getByText(copy.cancelDescription)).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Cancelar" })).toBeNull();
    const reason = dialog.getByLabelText(copy.reasonRequired);
    await userEvent.type(reason, "   ");
    await userEvent.click(dialog.getByRole("button", { name: copy.cancel }));
    expect((await dialog.findAllByText(copy.reasonMissing)).length).toBeGreaterThan(0);
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(reason);
    expect(api.cancelReservation).not.toHaveBeenCalled();

    await userEvent.type(reason, "Desistió el pasajero ");
    await userEvent.click(dialog.getByRole("button", { name: copy.cancel }));
    expect(await screen.findByText(copy.cancelledNotice("R-0001"))).toBeTruthy();
    expect(api.cancelReservation).toHaveBeenCalledWith(
      lifecycleMembership,
      "csrf-1",
      suspended.id,
      {
        operation_id: expect.any(String),
        expected_revision: 4,
        reason: "Desistió el pasajero",
      },
    );
  });

  it("retries an uncertain suspension with the same operation_id", async () => {
    const suspendReservation = vi
      .fn<ReservationsApi["suspendReservation"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "timeout", "Red", { uncertain: true }))
      .mockResolvedValueOnce(suspended);
    openDetail(sampleReservation, { suspendReservation });
    const dialog = await openDialog(copy.suspend);
    await userEvent.type(dialog.getByLabelText(copy.reasonOptional), "Vuelo aplazado");
    await userEvent.click(dialog.getByRole("button", { name: copy.suspend }));
    await userEvent.click(
      await dialog.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await waitFor(() => expect(suspendReservation).toHaveBeenCalledTimes(2));
    expect(suspendReservation.mock.calls[1][3]).toEqual(suspendReservation.mock.calls[0][3]);
  });

  it.each([
    [copy.suspend, "service_in_progress", copy.conflicts.suspend_in_progress],
    [copy.cancel, "service_in_progress", copy.conflicts.cancel_in_progress],
    [copy.suspend, "reservation_cancelled", copy.conflicts.reservation_cancelled],
    [copy.suspend, "invalid_status_change", copy.conflicts.invalid_status_change],
    [copy.cancel, "reservation_cancelled", copy.conflicts.reservation_cancelled],
  ])("explains in the %s dialog the 409 %s", async (action, code, message) => {
    openDetail(sampleReservation, {
      suspendReservation: vi.fn().mockRejectedValue(conflict(code)),
      cancelReservation: vi.fn().mockRejectedValue(conflict(code)),
    });
    const dialog = await openDialog(action);
    await userEvent.type(dialog.getByRole("textbox"), "Prueba");
    await userEvent.click(dialog.getByRole("button", { name: action }));
    expect(await dialog.findByText(message)).toBeTruthy();
    expect(dialog.queryByText("Mensaje del servidor")).toBeNull();
    expect(dialog.queryByRole("button", { name: action })).toBeNull();
    expect(dialog.getByRole("button", { name: copy.back })).toBeTruthy();
  });

  it("shows what changed after a revision conflict and continues with the current one", async () => {
    const suspendReservation = vi
      .fn<ReservationsApi["suspendReservation"]>()
      .mockRejectedValueOnce(conflict("conflict"))
      .mockResolvedValueOnce(suspended);
    openDetail(sampleReservation, {
      suspendReservation,
      getReservation: vi
        .fn()
        .mockResolvedValueOnce(sampleReservation)
        .mockResolvedValue({ ...sampleReservation, holder_name: "Elena Cambiada", revision: 7 }),
    });
    const dialog = await openDialog(copy.suspend);
    await userEvent.type(dialog.getByLabelText(copy.reasonOptional), "Vuelo aplazado");
    await userEvent.click(dialog.getByRole("button", { name: copy.suspend }));
    expect(await dialog.findByText("Elena Cambiada")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: copy.conflictAdopt }));
    await userEvent.click(dialog.getByRole("button", { name: copy.suspend }));
    await waitFor(() => expect(suspendReservation).toHaveBeenCalledTimes(2));
    const [first, second] = suspendReservation.mock.calls.map((call) => call[3]);
    expect(second).toMatchObject({ expected_revision: 7, reason: "Vuelo aplazado" });
    expect(second.operation_id).not.toBe(first.operation_id);
  });

  it("withdraws the action when the current version no longer allows it", async () => {
    openDetail(sampleReservation, {
      suspendReservation: vi.fn().mockRejectedValue(conflict("conflict")),
      getReservation: vi.fn().mockResolvedValueOnce(sampleReservation).mockResolvedValue(cancelled),
    });
    const dialog = await openDialog(copy.suspend);
    await userEvent.click(dialog.getByRole("button", { name: copy.suspend }));
    expect(
      await dialog.findByText(copy.notApplicable(es.reservations.statusNames.cancelled)),
    ).toBeTruthy();
    expect(dialog.queryByRole("button", { name: copy.suspend })).toBeNull();
    expect(dialog.queryByRole("button", { name: copy.conflictAdopt })).toBeNull();
  });

  it("reactivates from the edit form with the new schedule and the revision contract", async () => {
    const api = openForm(suspended);
    expect(
      await screen.findByRole("heading", { name: copy.reactivateHeading("R-0001") }),
    ).toBeTruthy();
    expect(screen.getByText(copy.reactivateNotice.transfer)).toBeTruthy();
    expect(await screen.findByText(copy.reactivateKeepRate)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(reservationRouteScheduleLabel("arrival", "time")), {
      target: { value: "18:45" },
    });
    await userEvent.click(await reactivateButton());
    await waitFor(() => expect(api.reactivateReservation).toHaveBeenCalledTimes(1));
    expect(api.reviseReservation).not.toHaveBeenCalled();
    const body = requireTransferRevision(vi.mocked(api.reactivateReservation).mock.calls[0][3]);
    expect(body).toMatchObject({ expected_revision: 4, operation_id: expect.any(String) });
    expect(body.routes[0]).toMatchObject({
      id: suspended.type === "transfer" ? suspended.routes[0].id : "",
      rate: { choice: "keep" },
    });
    expect(extractSantoDomingoDateTime(body.routes[0].scheduled_at)?.time).toBe("18:45");
  });

  it("retries an uncertain reactivation with the same body and operation_id", async () => {
    const reactivateReservation = vi
      .fn<ReservationsApi["reactivateReservation"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "timeout", "Red", { uncertain: true }))
      .mockResolvedValueOnce(sampleReservation);
    openForm(suspended, { reactivateReservation });
    await screen.findByText(copy.reactivateKeepRate);
    await userEvent.click(await reactivateButton());
    await userEvent.click(
      await screen.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await waitFor(() => expect(reactivateReservation).toHaveBeenCalledTimes(2));
    expect(reactivateReservation.mock.calls[1][3]).toEqual(reactivateReservation.mock.calls[0][3]);
  });

  it.each([
    ["reschedule_required", copy.conflicts.reschedule_required.transfer, true],
    ["service_date_past", copy.conflicts.service_date_past, true],
    ["reservation_cancelled", copy.conflicts.reservation_cancelled, false],
    ["invalid_status_change", copy.conflicts.invalid_status_change, false],
  ])("explains the reactivation 409 %s where it belongs", async (code, message, besideDate) => {
    if (suspended.type !== "transfer") throw new Error("Expected a transfer");
    const past = {
      ...suspended,
      routes: [
        {
          ...suspended.routes[0],
          scheduled_at: "2026-01-10T14:30:00-04:00",
          business_date: "2026-01-10",
        },
      ],
    };
    openForm(past, { reactivateReservation: vi.fn().mockRejectedValue(conflict(code)) });
    await screen.findByText(copy.reactivateKeepRate);
    await userEvent.click(await reactivateButton());
    expect((await screen.findAllByText(message)).length).toBeGreaterThan(0);
    expect(dateInput().getAttribute("aria-invalid")).toBe(besideDate ? "true" : null);
    await waitFor(() => {
      if (besideDate) expect(document.activeElement).toBe(dateInput());
      else expect(document.activeElement?.className).toContain("form-error-summary");
    });
  });

  it("asks to choose the rate again when the kept one is no longer current", async () => {
    openForm(
      suspended,
      { reactivateReservation: vi.fn().mockRejectedValue(conflict("rate_changed")) },
      { options: [{ ...singleRateOption, revision: 2, amount: "72.00" }] },
    );
    await screen.findByText(copy.reactivateKeepRate);
    await userEvent.click(await reactivateButton());
    expect(await screen.findByRole("radio", { name: /72\.00/ })).toBeTruthy();
    expect(screen.queryByText(copy.reactivateKeepRate)).toBeNull();
    expect(
      screen.queryByRole("button", { name: es.reservations.actions.keepFrozenRate }),
    ).toBeNull();
  });

  it("keeps a suspended reservation suspended when it is only edited and says so", async () => {
    const api = openForm(suspended, {}, { reactivate: false });
    expect(await screen.findByText(copy.editSuspendedDescription)).toBeTruthy();
    expect(screen.getByRole("link", { name: copy.reactivate })).toBeTruthy();
    await screen.findByText(es.reservations.form.keepFrozenNotice);
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(api.reviseReservation).toHaveBeenCalledTimes(1));
    expect(api.reactivateReservation).not.toHaveBeenCalled();
  });

  it.each([
    [sampleReservation, true, copy.cannotReactivateTitle],
    [cancelled, true, copy.cannotReactivateTitle],
    [cancelled, false, copy.cannotEditTitle],
  ])(
    "replaces the form when the validity does not allow it (%#)",
    async (record, reactivate, title) => {
      openForm(record, {}, { reactivate });
      expect(await screen.findByText(title)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Guardar/ })).toBeNull();
    },
  );

  it("filters by validity from the URL and opens the reschedule tray for every date", async () => {
    const search = parseReservationsUrlSearch("?status=suspended&all_dates=true");
    expect(search).toMatchObject({ status: "suspended", all_dates: true });
    expect(serializeReservationsUrlSearch(search)).toEqual({
      status: "suspended",
      all_dates: "1",
    });
    expect(parseReservationsUrlSearch("?status=otra").status).toBe("all");

    const listReservations = vi.fn().mockResolvedValue({
      data: [
        sampleReservation,
        { ...suspended, id: "77777777-7777-4777-8777-777777777772", code: "R-0002" },
        { ...cancelled, id: "77777777-7777-4777-8777-777777777773", code: "R-0003" },
      ],
      page: 1,
      has_more: false,
    });
    const mocks = buildMockApis({ reservations: { listReservations } });
    renderWithReservationRouter(({ search: current, setSearch }) => (
      <ReservationsListView
        reservationsApi={mocks.reservationsApi}
        partiesApi={mocks.partiesApi}
        membership={lifecycleMembership}
        csrfToken="csrf-1"
        search={current}
        onSearchChange={setSearch}
      />
    ));
    expect(await screen.findByRole("button", { name: `${copy.suspend} R-0001` })).toBeTruthy();
    expect(screen.getByRole("link", { name: `${copy.reactivate} R-0002` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `${copy.cancel} R-0003` })).toBeNull();
    const rows = screen.getAllByRole("row");
    for (const [code, label] of [
      ["R-0001", "Vigente"],
      ["R-0002", "Suspendida"],
      ["R-0003", "Cancelada"],
    ]) {
      const row = rows.find((item) => item.textContent?.includes(code));
      expect(row?.querySelector(".badge svg")?.parentElement?.textContent).toBe(label);
    }

    await userEvent.selectOptions(screen.getByLabelText(es.reservations.statusLabel), "cancelled");
    await waitFor(() =>
      expect(listReservations.mock.lastCall?.[1]).toMatchObject({ status: "cancelled" }),
    );
    const tray = screen.getByRole("button", { name: copy.rescheduleTrayAction });
    await userEvent.click(tray);
    await waitFor(() =>
      expect(listReservations.mock.lastCall?.[1]).toMatchObject({ status: "suspended" }),
    );
    expect(listReservations.mock.lastCall?.[1].date_from).toBeUndefined();
    expect(tray.getAttribute("aria-pressed")).toBe("true");
  });

  it.each([
    [suspended, "Suspendida"],
    [cancelled, "Cancelada"],
  ])("labels the voucher by validity and never prints the reason (%#)", async (record, label) => {
    openDetail(record, {
      getReservationVoucher: vi.fn().mockResolvedValue({ ...sampleVoucher, status: record.status }),
    });
    const voucher = await screen.findByRole("article", { name: "R-0001" });
    expect(within(voucher).getByText(label)).toBeTruthy();
    expect(within(voucher).getByRole("note").textContent).toContain("no es un voucher válido");
    expect(screen.queryByRole("button", { name: es.reservations.voucher.download })).toBeNull();
    expect(voucher.textContent).not.toContain(record.status_reason);
    expect(voucher.textContent).not.toMatch(/motivo/i);
  });

  describe("voucher download", () => {
    const downloadCopy = es.reservations.voucher;
    const saved: string[] = [];
    beforeEach(() => {
      saved.length = 0;
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        saved.push(this.download);
      });
      // jsdom has neither of them.
      Object.assign(URL, { createObjectURL: () => "blob:voucher", revokeObjectURL: () => {} });
    });

    it("issues the previewed revision and saves it without the holder in the file name", async () => {
      let finish: (file: Blob) => void = () => {};
      const issue = vi.fn().mockResolvedValue(sampleIssue);
      const download = vi.fn(
        () =>
          new Promise<Blob>((resolve) => {
            finish = resolve;
          }),
      );
      openDetail(sampleReservation, {
        issueReservationVoucher: issue,
        downloadReservationVoucher: download,
      });
      await userEvent.click(await screen.findByRole("button", { name: downloadCopy.download }));
      const busy = await screen.findByRole("button", { name: downloadCopy.downloading });
      expect((busy as HTMLButtonElement).disabled).toBe(true);
      await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
      expect(issue.mock.calls[0]?.[2]).toBe(sampleReservation.id);
      expect(issue.mock.calls[0]?.[3]).toEqual({
        operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        expected_revision: 1,
      });
      finish(new Blob(["%PDF-"]));
      expect(await screen.findByRole("button", { name: downloadCopy.download })).toBeTruthy();
      expect(saved).toEqual(["voucher-R-0001.pdf"]);
    });

    it("retries an uncertain download with the same operation", async () => {
      const issue = vi
        .fn()
        .mockRejectedValueOnce(new Error("Sin conexión de prueba"))
        .mockResolvedValue(sampleIssue);
      openDetail(sampleReservation, { issueReservationVoucher: issue });
      await userEvent.click(await screen.findByRole("button", { name: downloadCopy.download }));
      expect((await screen.findByRole("alert")).textContent).toBe("Sin conexión de prueba");
      await userEvent.click(screen.getByRole("button", { name: downloadCopy.download }));
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(issue.mock.calls[1]?.[3]).toEqual(issue.mock.calls[0]?.[3]);
      expect(screen.queryByRole("alert")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: downloadCopy.download }));
      await waitFor(() => expect(saved).toHaveLength(2));
      expect(issue.mock.calls[2]?.[3].operation_id).not.toBe(issue.mock.calls[0]?.[3].operation_id);
    });

    it("reloads the reservation when it changed meanwhile", async () => {
      const voucher = vi.fn().mockResolvedValue(sampleVoucher);
      openDetail(sampleReservation, {
        getReservationVoucher: voucher,
        issueReservationVoucher: vi
          .fn()
          .mockRejectedValue(new ApiRequestError(409, "conflict", "Cambió de prueba")),
      });
      await userEvent.click(await screen.findByRole("button", { name: downloadCopy.download }));
      expect((await screen.findByRole("alert")).textContent).toBe("Cambió de prueba");
      await waitFor(() => expect(voucher).toHaveBeenCalledTimes(2));
      expect(saved).toEqual([]);
    });
  });

  it("opens the creation form with the type from ?type=, like the list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [], page: 1, has_more: false }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    const open = (entry: string) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const router = createBusinessRouter({
        authGateway: createFakeAuthGateway(adminMembership),
        queryClient,
        onNavigateExternal: vi.fn(),
        history: createMemoryHistory({ initialEntries: [entry] }),
      });
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
      return screen.findByRole<HTMLInputElement>("radio", { name: "Excursión" });
    };
    expect((await open("/app/reservaciones/nueva?type=excursion")).checked).toBe(true);
    cleanup();
    expect((await open("/app/reservaciones/nueva?tipo=excursion")).checked).toBe(false);
  });
});

describe("F25c restore reservation version", () => {
  const copy = es.reservations.restore;
  const rev1Snapshot: ReservationSnapshot = {
    ...sampleReservation,
    holder_name: "Elena Original",
    public_notes: "Nota v1",
    internal_notes: "Secreta v1",
    revision: 1,
    routes: sampleReservation.routes,
  };
  const rev2Record: Reservation = {
    ...sampleReservation,
    holder_name: "Elena Editada",
    public_notes: "Nota v2",
    internal_notes: "Secreta v2",
    revision: 2,
  };
  const rev2Snapshot: ReservationSnapshot = {
    ...rev2Record,
    revision: 2,
  };

  function openDetailWithHistory(
    reservation: Reservation,
    reservations: Partial<ReservationsApi> = {},
    membership: Membership = adminMembership,
  ) {
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(reservation),
        getReservationHistory: vi.fn().mockResolvedValue({
          data: [
            {
              operation_id: "op-rev-2",
              entity_id: reservation.id,
              actor_user_id: 7,
              actor_name: "Sofía Peña",
              before: rev1Snapshot,
              after: rev2Snapshot,
              restored_from_revision: null,
              reason: null,
              occurred_at: "2026-12-18T12:00:00Z",
            },
            {
              operation_id: "op-rev-1",
              entity_id: reservation.id,
              actor_user_id: 7,
              actor_name: "Sofía Peña",
              before: null,
              after: rev1Snapshot,
              restored_from_revision: null,
              reason: null,
              occurred_at: "2026-12-17T12:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
        ...reservations,
      },
    });
    renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={membership}
          csrfToken="csrf-1"
          reservationId={reservation.id}
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    return mocks.reservationsApi;
  }

  it("shows restore action only on prior revisions when user has reservations.write and reservation is not cancelled", async () => {
    openDetailWithHistory(rev2Record, {}, reservationsReadOnlyMembership);
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(/Elena Original → Elena Editada/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Restaurar esta versión/ })).toBeNull();

    cleanup();
    openDetailWithHistory({ ...rev2Record, status: "cancelled" }, {}, adminMembership);
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(/Elena Original → Elena Editada/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Restaurar esta versión/ })).toBeNull();

    cleanup();
    openDetailWithHistory(rev2Record, {}, adminMembership);
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(copy.currentRevisionBadge)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Restaurar esta versión/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: copy.actionForRevision(1) })).toBeTruthy();
  });

  it("opens field comparison, notices and optional reason, restores version and updates history without leaking reason in voucher", async () => {
    const restoredRecord: Reservation = {
      ...sampleReservation,
      holder_name: "Elena Original",
      public_notes: "Nota v1",
      internal_notes: "Secreta v1",
      revision: 3,
    };
    const restoreReservation = vi.fn().mockResolvedValue(restoredRecord);
    const getReservationHistory = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            operation_id: "op-rev-2",
            entity_id: rev2Record.id,
            actor_user_id: 7,
            actor_name: "Sofía Peña",
            before: rev1Snapshot,
            after: rev2Snapshot,
            restored_from_revision: null,
            reason: null,
            occurred_at: "2026-12-18T12:00:00Z",
          },
          {
            operation_id: "op-rev-1",
            entity_id: rev2Record.id,
            actor_user_id: 7,
            actor_name: "Sofía Peña",
            before: null,
            after: rev1Snapshot,
            restored_from_revision: null,
            reason: null,
            occurred_at: "2026-12-17T12:00:00Z",
          },
        ],
        page: 1,
        has_more: false,
      })
      .mockResolvedValue({
        data: [
          {
            operation_id: "op-rev-3",
            entity_id: rev2Record.id,
            actor_user_id: 7,
            actor_name: "Sofía Peña",
            before: rev2Snapshot,
            after: { ...restoredRecord },
            restored_from_revision: 1,
            reason: "Motivo interno secreto",
            occurred_at: "2026-12-19T12:00:00Z",
          },
        ],
        page: 1,
        has_more: false,
      });
    openDetailWithHistory(rev2Record, {
      restoreReservation,
      getReservationHistory,
    });
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    await userEvent.click(await screen.findByRole("button", { name: copy.actionForRevision(1) }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(copy.dialogTitle("R-0001", 1))).toBeTruthy();
    expect(dialog.getByText(copy.notices.general)).toBeTruthy();
    expect(dialog.getByText(copy.currentColumn(2))).toBeTruthy();
    expect(dialog.getByText(copy.targetColumn(1))).toBeTruthy();
    expect(dialog.getByText("Elena Editada")).toBeTruthy();
    expect(dialog.getByText("Elena Original")).toBeTruthy();

    await userEvent.type(dialog.getByLabelText(copy.reasonOptional), "Motivo interno secreto ");
    await userEvent.click(dialog.getByRole("button", { name: copy.confirm }));

    await waitFor(() => expect(restoreReservation).toHaveBeenCalledTimes(1));
    expect(restoreReservation).toHaveBeenCalledWith(adminMembership, "csrf-1", rev2Record.id, {
      operation_id: expect.any(String),
      expected_revision: 2,
      source_revision: 1,
      reason: "Motivo interno secreto",
    });

    const notice = await screen.findByText(copy.restoredNotice("R-0001", 1, 3));
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(await screen.findByText(copy.historyEntry(1))).toBeTruthy();
    expect(await screen.findByText(/Motivo interno secreto/)).toBeTruthy();
    const voucher = screen.getByRole("article", { name: "R-0001" });
    expect(voucher.textContent).not.toContain("Motivo interno secreto");
  });

  it("explains rate and invalid reference errors clearly and offers going to Edit", async () => {
    openDetailWithHistory(rev2Record, {
      restoreReservation: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiRequestError(409, "rate_changed", "Tarifa", { uncertain: false }),
        )
        .mockRejectedValueOnce(
          new ApiRequestError(422, "validation_failed", "Turno", {
            fieldErrors: { "excursion.shift_id": "Turno inactivo" },
            uncertain: false,
          }),
        ),
    });
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    await userEvent.click(await screen.findByRole("button", { name: copy.actionForRevision(1) }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(dialog.getByRole("button", { name: copy.confirm }));
    expect(await dialog.findByText(copy.errors.rate_changed)).toBeTruthy();
    expect(dialog.getByRole("link", { name: copy.goToEdit })).toBeTruthy();

    await userEvent.click(dialog.getByRole("button", { name: copy.confirm }));
    expect(await dialog.findByText(copy.errors.shiftInvalid)).toBeTruthy();
    expect(dialog.getByRole("link", { name: copy.goToEdit })).toBeTruthy();
  });

  it("handles 409 revision conflict preserving reason and reuses operation_id on uncertain retries", async () => {
    const rev3Server: Reservation = { ...rev2Record, holder_name: "Elena Reciente", revision: 3 };
    const restoreReservation = vi
      .fn<ReservationsApi["restoreReservation"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "conflict", "Conflicto", { uncertain: false }),
      )
      .mockRejectedValueOnce(
        new ApiRequestError(503, "server_error", "Error temporal", { uncertain: true }),
      )
      .mockResolvedValueOnce({ ...rev2Record, holder_name: "Elena Original", revision: 4 });
    openDetailWithHistory(rev2Record, {
      restoreReservation,
      getReservation: vi.fn().mockResolvedValueOnce(rev2Record).mockResolvedValue(rev3Server),
    });
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.history }));
    await userEvent.click(await screen.findByRole("button", { name: copy.actionForRevision(1) }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.type(dialog.getByLabelText(copy.reasonOptional), "Reintentar con motivo");
    await userEvent.click(dialog.getByRole("button", { name: copy.confirm }));

    expect(await dialog.findByText("Elena Reciente")).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: copy.conflictAdopt }));
    await userEvent.click(dialog.getByRole("button", { name: copy.confirm }));
    await userEvent.click(
      await dialog.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await waitFor(() => expect(restoreReservation).toHaveBeenCalledTimes(3));
    expect(restoreReservation.mock.calls[1][3]).toMatchObject({
      expected_revision: 3,
      source_revision: 1,
      reason: "Reintentar con motivo",
    });
    expect(restoreReservation.mock.calls[2][3]).toEqual(restoreReservation.mock.calls[1][3]);
  });
});

describe("F33c operational status in reservation detail", () => {
  const calendarCopy = es.reservations.calendar;
  const detailCopy = es.reservations.detail;
  const opsMembership: Membership = {
    id: "12345678-1234-4123-8123-123456789abc",
    profile: "reservations",
    label: "Reservaciones",
    package_version: 1,
    revision: 1,
    additional_package: null,
    capabilities: [
      "reservations.view",
      "reservations.write",
      "reservations.suspend",
      "reservations.cancel",
    ],
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
  };

  function openDetail(
    reservation: Reservation,
    operationalStatus: ReservationOperationalStatus,
    overrides: Partial<ReservationsApi> = {},
  ) {
    const getReservationOperationalStatus = vi.fn().mockResolvedValue(operationalStatus);
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(reservation),
        getReservationOperationalStatus,
        ...overrides,
      },
    });
    const rendered = renderWithReservationRouter(
      () => (
        <ReservationDetailView
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          membership={opsMembership}
          csrfToken="csrf-1"
          reservationId={reservation.id}
        />
      ),
      `/app/reservaciones/${reservation.id}`,
    );
    return { ...rendered, mocks };
  }

  it.each<[string, ReservationServiceOperationalState, string, string | null]>([
    [
      "none",
      { mission: "none", planning_status: null, execution_status: null },
      calendarCopy.noMission,
      null,
    ],
    [
      "unassigned pending",
      { mission: "open", planning_status: "unassigned", execution_status: "pending" },
      "Sin asignar · Pendiente",
      null,
    ],
    [
      "assigned pending",
      { mission: "open", planning_status: "assigned", execution_status: "pending" },
      "Asignado · Pendiente",
      null,
    ],
    [
      "in_progress",
      { mission: "open", planning_status: "assigned", execution_status: "in_progress" },
      "Asignado · En curso",
      detailCopy.operationalBlockingReason.in_progress,
    ],
    [
      "completed",
      { mission: "open", planning_status: "assigned", execution_status: "completed" },
      "Asignado · Completado",
      detailCopy.operationalBlockingReason.completed,
    ],
    [
      "no_show",
      { mission: "open", planning_status: "assigned", execution_status: "no_show" },
      "Asignado · No-show",
      detailCopy.operationalBlockingReason.no_show,
    ],
    [
      "withdrawn",
      { mission: "withdrawn", planning_status: "assigned", execution_status: "pending" },
      calendarCopy.withdrawn,
      null,
    ],
  ])(
    "renders %s operational status without disabling actions or leaking into voucher",
    async (_label, state, expectedText, expectedReason) => {
      if (sampleReservation.type !== "transfer") throw new Error("Expected transfer");
      openDetail(sampleReservation, {
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [{ route_id: sampleReservation.routes[0].id, operational: state }],
      });
      expect(await screen.findByText(expectedText)).toBeTruthy();
      if (expectedReason) {
        expect(screen.getByText(expectedReason)).toBeTruthy();
      } else {
        expect(screen.queryByText(/cualquier corrección la hace Operaciones/)).toBeNull();
      }
      if (state.mission === "withdrawn") {
        expect(screen.getByText(calendarCopy.lastState("Asignado · Pendiente"))).toBeTruthy();
      }
      expect(screen.getByRole("link", { name: es.reservations.actions.edit })).toBeTruthy();
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: es.reservations.lifecycle.suspend })
          .disabled,
      ).toBe(false);
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: es.reservations.lifecycle.cancel })
          .disabled,
      ).toBe(false);
      const voucher = await screen.findByRole("article", { name: sampleReservation.code });
      expect(voucher.textContent).not.toContain(calendarCopy.columns.operational);
      expect(voucher.textContent).not.toContain(expectedText);
    },
  );

  it("renders distinct operational states per route in multi-route transfers and for excursions", async () => {
    if (sampleReservation.type !== "transfer") throw new Error("Expected transfer");
    const route1 = sampleReservation.routes[0];
    const route2 = {
      ...route1,
      id: "88888888-8888-4888-8888-888888888882",
      kind: "departure" as const,
      scheduled_at: "2026-12-25T16:00:00-04:00",
    };
    const multi: Reservation = { ...sampleReservation, routes: [route1, route2] };
    const { unmount } = openDetail(multi, {
      reservation_id: multi.id,
      type: "transfer",
      routes: [
        {
          route_id: route1.id,
          operational: {
            mission: "open",
            planning_status: "assigned",
            execution_status: "completed",
          },
        },
        {
          route_id: route2.id,
          operational: {
            mission: "open",
            planning_status: "assigned",
            execution_status: "no_show",
          },
        },
      ],
    });
    expect(await screen.findByText("Asignado · Completado")).toBeTruthy();
    expect(screen.getByText("Asignado · No-show")).toBeTruthy();
    expect(screen.getByText(detailCopy.operationalBlockingReason.completed)).toBeTruthy();
    expect(screen.getByText(detailCopy.operationalBlockingReason.no_show)).toBeTruthy();
    unmount();

    const excursionReservation: Reservation = {
      id: "77777777-7777-4777-8777-777777777788",
      code: "R-00088",
      status: "active",
      status_reason: null,
      type: "excursion",
      branch_id: null,
      holder_name: "Ana Excursión",
      email: "ana@example.invalid",
      phone: null,
      adults: 2,
      children: 0,
      infants: 0,
      members: [],
      language: null,
      public_notes: null,
      internal_notes: null,
      source: "office",
      channel: "b2c",
      agency_id: null,
      agency_name: null,
      contact_id: null,
      agency_reference: null,
      representative_user_id: null,
      revision: 1,
      excursion: {
        excursion_id: "99999999-9999-4999-8999-999999999991",
        service_date: "2027-02-15",
        shift_id: "99999999-9999-4999-8999-999999999992",
        lodging_id: null,
        details: null,
        excursion_name: "Isla Saona",
        shift_name: "Mañana",
        shift_time: "08:00",
        pickup: {
          time: "07:30",
          location: "Lobby",
          instructions: null,
          pending: false,
          configuration_id: null,
          configuration_revision: null,
          configured_time: null,
          configured_location: null,
          time_overridden: false,
          location_overridden: false,
        },
        rate_status: "pending",
        rate: null,
        lines: [],
        total: null,
        total_status: "rate_pending",
      },
    };
    openDetail(
      excursionReservation,
      {
        reservation_id: excursionReservation.id,
        type: "excursion",
        operational: {
          mission: "open",
          planning_status: "assigned",
          execution_status: "in_progress",
        },
      },
      { getReservationVoucher: vi.fn().mockRejectedValue(new Error("Sin voucher")) },
    );
    expect(await screen.findByText("Isla Saona")).toBeTruthy();
    expect(await screen.findByText("Asignado · En curso")).toBeTruthy();
    expect(screen.getByText(detailCopy.operationalBlockingReason.in_progress)).toBeTruthy();
  });

  it("keeps the rest of the detail visible while loading or failing, and retries cleanly", async () => {
    if (sampleReservation.type !== "transfer") throw new Error("Expected transfer");
    const getReservationOperationalStatus = vi
      .fn<ReservationsApi["getReservationOperationalStatus"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "unavailable", "Temporalmente caído"))
      .mockResolvedValueOnce({
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [
          {
            route_id: sampleReservation.routes[0].id,
            operational: {
              mission: "open",
              planning_status: "assigned",
              execution_status: "no_show",
            },
          },
        ],
      });
    openDetail(
      sampleReservation,
      {
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [],
      },
      { getReservationOperationalStatus },
    );

    expect(
      await screen.findByRole("heading", {
        name: detailCopy.title(sampleReservation.code),
      }),
    ).toBeTruthy();
    expect(
      await screen.findByText(es.reservations.errors.loadOperationalStatusFailed),
    ).toBeTruthy();
    expect(screen.getByText(detailCopy.operationalStatusUnavailable)).toBeTruthy();
    expect(await screen.findByRole("article", { name: sampleReservation.code })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
    expect(await screen.findByText("Asignado · No-show")).toBeTruthy();
    expect(screen.queryByText(es.reservations.errors.loadOperationalStatusFailed)).toBeNull();
  });

  it("refreshes operational status after a status write and after 409 service_in_progress", async () => {
    if (sampleReservation.type !== "transfer") throw new Error("Expected transfer");
    const getReservationOperationalStatus = vi
      .fn<ReservationsApi["getReservationOperationalStatus"]>()
      .mockResolvedValueOnce({
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [
          {
            route_id: sampleReservation.routes[0].id,
            operational: {
              mission: "open",
              planning_status: "unassigned",
              execution_status: "pending",
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [
          {
            route_id: sampleReservation.routes[0].id,
            operational: {
              mission: "open",
              planning_status: "assigned",
              execution_status: "in_progress",
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [
          {
            route_id: sampleReservation.routes[0].id,
            operational: {
              mission: "withdrawn",
              planning_status: "unassigned",
              execution_status: "pending",
            },
          },
        ],
      });

    openDetail(
      sampleReservation,
      {
        reservation_id: sampleReservation.id,
        type: "transfer",
        routes: [],
      },
      {
        getReservationOperationalStatus,
        suspendReservation: vi
          .fn()
          .mockRejectedValueOnce(
            new ApiRequestError(409, "service_in_progress", "Servicio en curso", {
              uncertain: false,
            }),
          )
          .mockResolvedValueOnce({ ...sampleReservation, status: "suspended", revision: 2 }),
      },
    );

    expect(await screen.findByText("Sin asignar · Pendiente")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.reservations.lifecycle.suspend }));
    let dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(dialog.getByRole("button", { name: es.reservations.lifecycle.suspend }));
    expect(
      await dialog.findByText(es.reservations.lifecycle.conflicts.suspend_in_progress),
    ).toBeTruthy();
    await waitFor(() => expect(getReservationOperationalStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Asignado · En curso")).toBeTruthy();

    await userEvent.click(dialog.getByRole("button", { name: es.reservations.lifecycle.back }));
    await userEvent.click(screen.getByRole("button", { name: es.reservations.lifecycle.suspend }));
    dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(dialog.getByRole("button", { name: es.reservations.lifecycle.suspend }));
    await waitFor(() => expect(getReservationOperationalStatus).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(calendarCopy.withdrawn)).toBeTruthy();
  });

  it("invalidates operational status when editing hits 409 service_in_progress", async () => {
    if (sampleReservation.type !== "transfer") throw new Error("Expected transfer");
    const getReservationOperationalStatus = vi.fn().mockResolvedValue({
      reservation_id: sampleReservation.id,
      type: "transfer",
      routes: [
        {
          route_id: sampleReservation.routes[0].id,
          operational: {
            mission: "open",
            planning_status: "assigned",
            execution_status: "no_show",
          },
        },
      ],
    });
    const mocks = buildMockApis({
      reservations: {
        getReservation: vi.fn().mockResolvedValue(sampleReservation),
        getReservationOperationalStatus,
        reviseReservation: vi
          .fn()
          .mockRejectedValueOnce(
            new ApiRequestError(409, "service_in_progress", "En curso", { uncertain: false }),
          ),
      },
    });
    const { queryClient } = renderWithReservationRouter(
      () => (
        <ReservationFormView
          excursionRatesApi={createExcursionRatesApi()}
          excursionsApi={createExcursionsApi()}
          mode="edit"
          reservationId={sampleReservation.id}
          reservationsApi={mocks.reservationsApi}
          catalogApi={mocks.catalogApi}
          partiesApi={mocks.partiesApi}
          ratesApi={mocks.ratesApi}
          membership={opsMembership}
          csrfToken="csrf-1"
        />
      ),
      `/app/reservaciones/${sampleReservation.id}/editar`,
    );
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const flightInput = await screen.findByLabelText(es.reservations.form.fields.flight);
    await userEvent.clear(flightInput);
    await userEvent.type(flightInput, "DL 999");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(
      (await screen.findAllByText(es.reservations.form.conflicts.service_in_progress)).length,
    ).toBeGreaterThan(0);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: scopedQueryKey(
        opsMembership,
        "reservations",
        "operational-status",
        sampleReservation.id,
      ),
    });
  });
});
