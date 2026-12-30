// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogApi } from "../src/api/catalog-api";
import type { ExcursionsApi } from "../src/api/excursions-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi } from "../src/api/parties-api";
import {
  createSupplierRatesApi,
  pickSupplierRateTerms,
  type SupplierRate,
  type SupplierRatesApi,
} from "../src/api/supplier-rates-api";
import { hasCatalogTabAccess } from "../src/app/navigation";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { SupplierRatesSection } from "../src/features/supplier-rates/SupplierRatesSection";
import {
  buildSupplierRateTerms,
  readAgreedAgeAmount,
  type SupplierRateDraft,
  summarizeSupplierRateChange,
  supplierRateDraft,
} from "../src/features/supplier-rates/supplier-rate-model";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  parseCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../src/lib/url-filters";
import {
  airport,
  boatRate,
  excursion,
  retiredSupplierRate,
  seatRate,
  shift,
  supplierIds,
  suppliers,
  vanRate,
  zone,
} from "./supplier-rates-fixture";

afterEach(cleanup);

const copy = es.catalog.supplierRates;

function membership(...capabilities: string[]): Membership {
  return {
    id: "12345678-1234-1234-1234-123456789abc",
    profile: "operations",
    label: "Operaciones",
    package_version: 1,
    revision: 4,
    additional_package: null,
    capabilities,
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
  } as Membership;
}
const operations = membership("operations.view", "operations.costs");
const finance = membership("finance.view", "finance.payable");
const names = {
  supplier: () => "Transporte Ficticio",
  origin: () => "PUJ",
  zone: () => "BAV",
  excursion: () => "Isla Saona",
  shift: (_: string, id: string) => (id ? "Mañana" : "Todos los turnos"),
};
const page = <T,>(data: readonly T[]) => ({ data, page: 1, has_more: false });
const conflict = (code: string, details = {}) =>
  new ApiRequestError(409, code, "Conflicto", { uncertain: false, ...details });
const lostAnswer = () => new ApiRequestError(0, "network", "Sin respuesta", { uncertain: true });

function SectionHarness({
  initialSearch,
  onSearch,
  ...section
}: {
  initialSearch: CatalogUrlSearch;
  onSearch: (next: CatalogUrlSearch) => void;
} & Omit<ComponentProps<typeof SupplierRatesSection>, "csrfToken" | "search" | "onSearchChange">) {
  const [search, setSearch] = useState(initialSearch);
  return (
    <SupplierRatesSection
      {...section}
      csrfToken="csrf-1"
      search={search}
      onSearchChange={(next) => {
        onSearch(next);
        setSearch(next);
      }}
    />
  );
}

function setup({
  rates = [vanRate, seatRate, retiredSupplierRate],
  api = {},
  actor = operations,
  search: initial = {},
}: {
  rates?: SupplierRate[];
  api?: Partial<SupplierRatesApi>;
  actor?: Membership;
  search?: Partial<CatalogUrlSearch>;
} = {}) {
  const ratesApi = {
    list: vi.fn().mockResolvedValue(page(rates)),
    get: vi.fn(async (_actor: Membership, _kind: string, id: string) =>
      rates.find((rate) => rate.id === id),
    ),
    create: vi.fn().mockResolvedValue(vanRate),
    revise: vi.fn(async (_actor, _csrf, rate, terms) => ({
      ...terms,
      id: rate.id,
      revision: rate.revision + 1,
    })),
    history: vi.fn().mockResolvedValue(page([])),
    ...api,
  } as unknown as { [K in keyof SupplierRatesApi]: ReturnType<typeof vi.fn> };
  const catalogApi = {
    listPlaces: vi.fn(async (_actor, filter) => page(filter.type === "airport" ? [airport] : [])),
    listZones: vi.fn().mockResolvedValue(page([zone])),
    getZone: vi.fn().mockResolvedValue(zone),
  };
  const excursionsApi = { listExcursions: vi.fn().mockResolvedValue(page([excursion])) };
  const partiesApi = { listSuppliers: vi.fn().mockResolvedValue(page(suppliers)) };
  const onSearch = vi.fn();

  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/app/catalogo",
    component: () => (
      <SectionHarness
        initialSearch={{ ...defaultCatalogUrlSearch, tab: "tarifas-proveedor", ...initial }}
        onSearch={onSearch}
        ratesApi={ratesApi as unknown as SupplierRatesApi}
        catalogApi={catalogApi as unknown as CatalogApi}
        partiesApi={partiesApi as unknown as PartiesApi}
        excursionsApi={excursionsApi as unknown as ExcursionsApi}
        membership={actor}
      />
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=tarifas-proveedor"] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
    >
      <UnsavedChangesProvider>
        <RouterProvider router={router as never} />
      </UnsavedChangesProvider>
    </QueryClientProvider>,
  );
  return { ratesApi, catalogApi, excursionsApi, partiesApi, onSearch };
}

async function rowOf(text: string) {
  return within((await screen.findByText(text)).closest("tr") as HTMLElement);
}
async function openRow(text: string, action: string) {
  await userEvent.click((await rowOf(text)).getByRole("button", { name: action }));
}
const editor = async (name: RegExp) => within(await screen.findByRole("region", { name }));
const save = () => userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

describe("supplier rate terms", () => {
  const draft = (patch: Partial<SupplierRateDraft>) => ({
    ...supplierRateDraft("transfer", vanRate),
    ...patch,
  });

  it("keeps an empty age amount undeclared and accepts a written zero", () => {
    expect(readAgreedAgeAmount("  ")).toEqual({ ok: true, value: null });
    expect(readAgreedAgeAmount("0")).toEqual({ ok: true, value: "0.00" });
    expect(readAgreedAgeAmount("0.0")).toEqual({ ok: true, value: "0.00" });
    expect(readAgreedAgeAmount("12.5")).toEqual({ ok: true, value: "12.50" });
    expect(readAgreedAgeAmount("0,5").ok).toBe(false);
    expect(readAgreedAgeAmount("0.005").ok).toBe(false);
  });

  it("sends only the fields of the kind and its unit", () => {
    expect(
      buildSupplierRateTerms(
        "transfer",
        draft({ charge_unit: "service", child_amount: "9", unit_name: "Buggy" }),
      ).terms,
    ).toEqual({
      kind: "transfer",
      supplier_id: vanRate.supplier_id,
      origin_id: airport.id,
      zone_id: zone.id,
      mode: "private",
      vehicle: "Van",
      max_passengers: 6,
      charge_unit: "service",
      currency: "USD",
      amount: "30.00",
      child_amount: null,
      infant_amount: null,
      starts_on: "2026-12-01",
      ends_on: null,
      active: true,
      applies_both_directions: true,
    });
    const boats = supplierRateDraft("excursion", boatRate);
    expect(
      buildSupplierRateTerms("excursion", {
        ...boats,
        charge_unit: "unit",
        unit_name: " Lancha ",
        unit_capacity: "8",
        max_passengers: "4",
        last_valid_on: "2026-12-31",
      }).terms,
    ).toMatchObject({
      child_amount: null,
      max_passengers: null,
      unit_name: "Lancha",
      unit_capacity: 8,
      ends_on: "2027-01-01",
    });
  });

  it("points each problem to its field", () => {
    expect(
      Object.keys(
        buildSupplierRateTerms("transfer", {
          ...supplierRateDraft("transfer", null),
          amount: "0",
        }).errors,
      ).sort(),
    ).toEqual(["amount", "max_passengers", "origin_id", "supplier_id", "vehicle", "zone_id"]);
  });

  it("explains in the history an amount that stopped being agreed", () => {
    const change = {
      operation_id: "op",
      entity_id: seatRate.id,
      actor_user_id: 7,
      actor_name: "Ana",
      occurred_at: "2026-12-20T10:00:00Z",
    };
    expect(
      summarizeSupplierRateChange(
        { ...change, before: seatRate, after: { ...seatRate, infant_amount: null } },
        names,
      ),
    ).toEqual([
      es.catalog.history.fieldChange(copy.age.infant, "0.00 DOP (no cobra)", "No acordado"),
    ]);
  });
});

describe("access and address", () => {
  it("is only for operations.costs and finance.payable", () => {
    expect(hasCatalogTabAccess(operations, "tarifas-proveedor")).toBe(true);
    expect(hasCatalogTabAccess(finance, "tarifas-proveedor")).toBe(true);
    expect(
      hasCatalogTabAccess(
        membership("reservations.view", "sales.view", "operations.view", "finance.view"),
        "tarifas-proveedor",
      ),
    ).toBe(false);
  });

  it("keeps the filters of its own kind", () => {
    const search = parseCatalogUrlSearch({
      tab: "tarifas-proveedor",
      service: "excursion",
      supplier_id: supplierIds.boats,
      excursion_id: excursion.id,
      origin_id: airport.id,
      currency: "DOP",
    });
    expect(serializeCatalogUrlSearch(search)).toEqual({
      tab: "tarifas-proveedor",
      service: "excursion",
      supplier_id: supplierIds.boats,
      excursion_id: excursion.id,
      currency: "DOP",
    });
  });
});

describe("supplier rates API", () => {
  it("uses the resource of each kind and never sends the kind", async () => {
    const calls: Request[] = [];
    const api = createSupplierRatesApi("http://localhost", async (input) => {
      const request = input as Request;
      calls.push(request.clone());
      const { kind: _kind, ...rate } = request.url.includes("excursions") ? boatRate : vanRate;
      return new Response(
        JSON.stringify(
          request.method === "GET" ? { data: [rate], page: 1, has_more: false } : { data: rate },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    const listed = await api.list(operations, {
      kind: "transfer",
      supplier_id: supplierIds.transport,
      valid_on: "",
      page: 2,
    });
    expect(listed.data[0]).toEqual(vanRate);
    await api.create(operations, "csrf", boatRate, "op-1");
    await api.revise(operations, "csrf", vanRate, { ...vanRate, active: false }, "op-2");

    expect(calls.map((call) => `${call.method} ${call.url.split("/v1")[1]}`)).toEqual([
      `GET /rates/supplier-transfers?supplier_id=${supplierIds.transport}&page=2`,
      "POST /rates/supplier-excursions",
      `PATCH /rates/supplier-transfers/${vanRate.id}`,
    ]);
    const created = await calls[1]?.json();
    expect(created).not.toHaveProperty("kind");
    expect(created).not.toHaveProperty("id");
    expect(created).toMatchObject({ operation_id: "op-1", expected_revision: 0 });
    expect(await calls[2]?.json()).toMatchObject({ expected_revision: 2, active: false });
  });
});

describe("list", () => {
  it("says who charges, how much, and which age amounts are missing", async () => {
    const { ratesApi, excursionsApi } = setup();
    expect(await screen.findByText("30.00 USD por vehículo")).toBeTruthy();
    expect(screen.getByText(copy.notice)).toBeTruthy();
    const shared = await rowOf("450.00 DOP por adulto");
    expect(shared.getByText("Niño: No acordado")).toBeTruthy();
    expect(shared.getByText("Infante: 0.00 DOP (no cobra)")).toBeTruthy();
    expect(shared.getByText(copy.age.listWarning)).toBeTruthy();
    expect((await rowOf("30.00 USD por vehículo")).queryByText(copy.age.listWarning)).toBeNull();
    expect(
      await screen.findByRole("rowheader", { name: "Buses Retirados (No disponible)" }),
    ).toBeTruthy();
    expect(ratesApi.list.mock.calls[0]?.[1]).toMatchObject({ kind: "transfer", page: 1 });
    expect(excursionsApi.listExcursions).not.toHaveBeenCalled();
  });

  it("switches to excursions and filters by supplier", async () => {
    const { ratesApi, onSearch } = setup();
    await screen.findByText("30.00 USD por vehículo");
    ratesApi.list.mockResolvedValue(page([boatRate]));
    await userEvent.selectOptions(screen.getByLabelText(copy.service), "excursion");
    expect(await screen.findByText("55.00 USD por adulto")).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByLabelText(copy.fields.supplier_id),
      supplierIds.boats,
    );
    await waitFor(() =>
      expect(ratesApi.list.mock.lastCall?.[1]).toMatchObject({
        kind: "excursion",
        supplier_id: supplierIds.boats,
      }),
    );
    expect(onSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ service: "excursion", supplier_id: supplierIds.boats, page: 1 }),
    );
  });

  it("ignores a service preset when the rate editor cannot view operations", async () => {
    setup({
      actor: membership("operations.costs"),
      search: {
        return_service: "aaaa1111-1111-4111-8111-111111111112",
        supplier_id: supplierIds.transport,
        origin_id: airport.id,
        zone_id: zone.id,
        return_departure: 1,
      },
    });
    await screen.findByText("30.00 USD por vehículo");
    expect(screen.queryByRole("link", { name: copy.returnToService.action })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    const form = await editor(/^Nueva tarifa de proveedor/);
    expect((form.getByLabelText(copy.fields.supplier_id) as HTMLSelectElement).value).toBe("");
    expect((form.getByLabelText(/^Origen/) as HTMLSelectElement).value).toBe("");
  });

  it("lets finance read and look at the history without changing anything", async () => {
    setup({ actor: finance });
    const row = await rowOf("30.00 USD por vehículo");
    expect(row.getAllByRole("button").map((button) => button.textContent)).toEqual([
      es.catalog.actions.history,
    ]);
    expect(screen.queryByRole("button", { name: copy.create })).toBeNull();
  });
});

describe("editor", () => {
  it("creates a rate per person, warning about the ages without an amount", async () => {
    const { ratesApi } = setup();
    await screen.findByText("30.00 USD por vehículo");
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    const form = await editor(/^Nueva tarifa de proveedor/);
    const supplier = form.getByLabelText(copy.fields.supplier_id);
    // Only current suppliers of the service.
    expect(within(supplier).getAllByRole("option")).toHaveLength(2);
    await userEvent.selectOptions(supplier, supplierIds.transport);
    await userEvent.selectOptions(form.getByLabelText(/^Origen/), airport.id);
    await userEvent.selectOptions(await form.findByDisplayValue(/zona/i), zone.id);
    await userEvent.type(form.getByLabelText("Vehículo"), "Sedán");
    await userEvent.type(form.getByLabelText("Máximo de pasajeros"), "3");
    await userEvent.selectOptions(form.getByLabelText(copy.fields.charge_unit), "person");
    expect(form.getByText(copy.age.warning("niños ni infantes"))).toBeTruthy();
    await userEvent.type(form.getByLabelText("Cobra por adulto"), "12");
    await userEvent.type(form.getByLabelText(copy.age.infant), "0");
    expect(form.getByText(copy.age.warning("niños"))).toBeTruthy();
    await save();
    expect(await screen.findByText(copy.createdNotice)).toBeTruthy();
    expect(ratesApi.create.mock.calls[0]?.[2]).toMatchObject({
      kind: "transfer",
      amount: "12.00",
      child_amount: null,
      infant_amount: "0.00",
      max_passengers: 3,
    });
  });

  it("keeps what was typed when the rate overlaps and opens the other one", async () => {
    setup({
      api: {
        create: vi.fn().mockRejectedValue(conflict("rate_overlap", { existingId: boatRate.id })),
      } as never,
      rates: [boatRate],
      search: { service: "excursion" },
    });
    await screen.findByText("55.00 USD por adulto");
    await userEvent.click(screen.getByRole("button", { name: copy.create }));
    const form = await editor(/^Nueva tarifa de proveedor/);
    await userEvent.selectOptions(form.getByLabelText(copy.fields.supplier_id), supplierIds.boats);
    await userEvent.selectOptions(form.getByLabelText("Excursión"), excursion.id);
    await userEvent.selectOptions(form.getByLabelText("Turno"), shift.id);
    await userEvent.type(form.getByLabelText("Cobra por adulto"), "60");
    await save();
    expect(await form.findByText(/Lanchas de Prueba · Isla Saona · Todos los turnos/)).toBeTruthy();
    expect(form.getByLabelText<HTMLInputElement>("Cobra por adulto").value).toBe("60");
    await userEvent.click(form.getByRole("button", { name: es.catalog.rates.openOverlappingRate }));
    await userEvent.click(
      await screen.findByRole("button", { name: es.patterns.unsavedChanges.confirmLeave }),
    );
    expect(await editor(/^Corregir lo que cobra Lanchas de Prueba/)).toBeTruthy();
  });

  it("compares both versions when somebody else changed the rate", async () => {
    const { ratesApi } = setup({
      api: { revise: vi.fn().mockRejectedValue(conflict("conflict")) } as never,
    });
    await openRow("30.00 USD por vehículo", es.catalog.actions.edit);
    const form = await editor(/^Corregir lo que cobra/);
    const amount = form.getByLabelText<HTMLInputElement>("Cobra por vehículo");
    await userEvent.clear(amount);
    await userEvent.type(amount, "33");
    ratesApi.get.mockResolvedValue({ ...vanRate, amount: "31.00", revision: 3 });
    await save();
    const comparison = within(await form.findByRole("table"));
    // The only difference is the first row.
    expect(comparison.getAllByRole("rowheader")[0]?.textContent).toBe(copy.fields.amount);
    expect(comparison.getByText("31.00 USD por vehículo")).toBeTruthy();
    expect(comparison.getByText("33.00 USD por vehículo")).toBeTruthy();
    expect(amount.value).toBe("33");
  });

  it("reads and withdraws the rate of a retired supplier but does not keep it active", async () => {
    const { ratesApi } = setup({ rates: [retiredSupplierRate] });
    await openRow("28.00 USD por vehículo", es.catalog.actions.edit);
    const form = await editor(/^Corregir lo que cobra Buses Retirados/);
    expect(form.getByText(copy.supplierInactiveNotice("Buses Retirados"))).toBeTruthy();
    await userEvent.type(form.getByLabelText("Vehículo"), " largo");
    await save();
    expect((await form.findAllByText(copy.supplierInactiveError)).length).toBeGreaterThan(0);
    expect(ratesApi.revise).not.toHaveBeenCalled();
    await userEvent.click(form.getByLabelText(copy.fields.active));
    await save();
    expect(await screen.findByText(copy.updatedNotice)).toBeTruthy();
    expect(ratesApi.revise.mock.calls[0]?.[3]).toMatchObject({ active: false });
  });
});

describe("activation", () => {
  it("keeps the draft when changing the status of the same rate", async () => {
    setup({ rates: [vanRate] });
    await openRow("30.00 USD por vehículo", es.catalog.actions.edit);
    const form = await editor(/^Corregir lo que cobra/);
    const amount = form.getByLabelText<HTMLInputElement>("Cobra por vehículo");
    await userEvent.clear(amount);
    await userEvent.type(amount, "33");
    await openRow("30.00 USD por vehículo", es.catalog.actions.deactivate);
    await userEvent.click(await screen.findByRole("button", { name: "Sí, desactivar" }));
    await screen.findByText(copy.updatedNotice);
    expect(screen.getByLabelText<HTMLInputElement>("Cobra por vehículo").value).toBe("33");
  });

  it("says a rate changed before instead of deactivating it blindly", async () => {
    const { ratesApi } = setup({
      api: { revise: vi.fn().mockRejectedValue(conflict("conflict")) } as never,
    });
    await openRow("30.00 USD por vehículo", es.catalog.actions.deactivate);
    await userEvent.click(await screen.findByRole("button", { name: "Sí, desactivar" }));
    expect(await screen.findByText(copy.toggleConflict)).toBeTruthy();
    await waitFor(() => expect(ratesApi.list.mock.calls.length).toBeGreaterThan(1));
    expect(ratesApi.revise).toHaveBeenCalledTimes(1);
  });
});

describe("new validity", () => {
  async function openPanel(text: string) {
    await openRow(text, es.catalog.actions.newValidity);
    return editor(/^Nueva vigencia/);
  }
  const apply = () => userEvent.click(screen.getByRole("button", { name: copy.newValidity.apply }));
  async function fillDate(value: string) {
    const input = screen.getByLabelText<HTMLInputElement>(copy.newValidity.startsOn);
    await userEvent.clear(input);
    await userEvent.type(input, value);
  }

  it("renews the revision just saved even while the list is still refreshing", async () => {
    const { ratesApi } = setup({ rates: [vanRate] });
    await openRow("30.00 USD por vehículo", es.catalog.actions.edit);
    const form = await editor(/^Corregir lo que cobra/);
    const amount = form.getByLabelText<HTMLInputElement>("Cobra por vehículo");
    await userEvent.clear(amount);
    await userEvent.type(amount, "33");
    ratesApi.list.mockReturnValueOnce(new Promise(() => {}));
    await save();
    const panel = await openPanel("33.00 USD por vehículo");
    await userEvent.type(panel.getByLabelText("Cobra por vehículo (USD)"), "36");
    await fillDate("2027-02-01");
    await apply();
    await screen.findByText(/el nuevo empieza el/);
    expect(ratesApi.revise.mock.calls[1]?.[2]).toMatchObject({ revision: 3, amount: "33.00" });
  });

  it("closes the previous rate and creates the next one with its own age amounts", async () => {
    const { ratesApi } = setup();
    const panel = await openPanel("450.00 DOP por adulto");
    await userEvent.type(panel.getByLabelText("Cobra por adulto (DOP)"), "500");
    await userEvent.type(panel.getByLabelText(copy.age.child), "250");
    await fillDate("2027-02-01");
    await apply();
    expect(await screen.findByText(/el nuevo empieza el/)).toBeTruthy();
    expect(ratesApi.revise.mock.calls[0]?.[3]).toMatchObject({
      amount: "450.00",
      child_amount: null,
      ends_on: "2027-02-01",
    });
    expect(ratesApi.create.mock.calls[0]?.[2]).toMatchObject({
      amount: "500.00",
      child_amount: "250.00",
      infant_amount: "0.00",
      starts_on: "2027-02-01",
      ends_on: null,
    });
  });

  it("repeats the same operation after a lost answer and never closes twice", async () => {
    const { ratesApi } = setup();
    ratesApi.create.mockRejectedValueOnce(lostAnswer());
    const panel = await openPanel("30.00 USD por vehículo");
    await userEvent.type(panel.getByLabelText("Cobra por vehículo (USD)"), "35");
    await fillDate("2027-02-01");
    await apply();
    expect(await panel.findByText(copy.newValidity.closedTitle)).toBeTruthy();
    await userEvent.click(panel.getByRole("button", { name: copy.newValidity.retryCreate }));
    expect(await screen.findByText(/el nuevo empieza el/)).toBeTruthy();
    expect(ratesApi.revise).toHaveBeenCalledTimes(1);
    const sent = ratesApi.create.mock.calls.map(([, , terms, operationId]) => ({
      terms: pickSupplierRateTerms(terms),
      operationId,
    }));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("finds out that the lost closing had been saved", async () => {
    const { ratesApi } = setup();
    ratesApi.revise.mockRejectedValueOnce(lostAnswer());
    const panel = await openPanel("30.00 USD por vehículo");
    await userEvent.type(panel.getByLabelText("Cobra por vehículo (USD)"), "35");
    await fillDate("2027-02-01");
    await apply();
    await panel.findByText(es.patterns.form.uncertainTitle);
    ratesApi.get.mockResolvedValue({ ...vanRate, ends_on: "2027-02-01", revision: 3 });
    await userEvent.click(panel.getByRole("button", { name: es.patterns.form.uncertainDiscard }));
    await userEvent.click(await panel.findByRole("button", { name: copy.newValidity.retryCreate }));
    expect(await screen.findByText(/el nuevo empieza el/)).toBeTruthy();
    expect(ratesApi.revise).toHaveBeenCalledTimes(1);
    expect(ratesApi.create.mock.calls[0]?.[2]).toMatchObject({ amount: "35.00", ends_on: null });
  });

  it("does not resume a lost closing when another edit has the same end date", async () => {
    const { ratesApi } = setup();
    ratesApi.revise.mockRejectedValueOnce(lostAnswer());
    const panel = await openPanel("30.00 USD por vehículo");
    const amount = panel.getByLabelText<HTMLInputElement>("Cobra por vehículo (USD)");
    await userEvent.type(amount, "35");
    await fillDate("2027-02-01");
    await apply();
    await panel.findByText(es.patterns.form.uncertainTitle);
    ratesApi.get.mockResolvedValue({
      ...vanRate,
      active: false,
      ends_on: "2027-02-01",
      revision: 3,
    });
    await userEvent.click(panel.getByRole("button", { name: es.patterns.form.uncertainDiscard }));
    await panel.findByText(copy.newValidity.conflictTitle);
    expect(amount.value).toBe("35");
    await apply();
    expect(await panel.findByText(copy.newValidity.inactive)).toBeTruthy();
    expect(ratesApi.create).not.toHaveBeenCalled();
  });

  it("shows what another person changed and keeps what was typed", async () => {
    const { ratesApi } = setup();
    ratesApi.revise.mockRejectedValueOnce(conflict("conflict"));
    const panel = await openPanel("30.00 USD por vehículo");
    const amount = panel.getByLabelText<HTMLInputElement>("Cobra por vehículo (USD)");
    await userEvent.type(amount, "35");
    ratesApi.get.mockResolvedValue({ ...vanRate, amount: "32.00", revision: 3 });
    await apply();
    expect(
      await panel.findByText(
        es.catalog.history.fieldChange(
          copy.fields.amount,
          "30.00 USD por vehículo",
          "32.00 USD por vehículo",
        ),
      ),
    ).toBeTruthy();
    expect(amount.value).toBe("35");
    expect(ratesApi.create).not.toHaveBeenCalled();
    await apply();
    expect(await screen.findByText(/el nuevo empieza el/)).toBeTruthy();
    expect(ratesApi.revise.mock.calls[1]?.[2]).toMatchObject({ revision: 3 });
  });

  it("does not renew a rate withdrawn by somebody else while the form was open", async () => {
    const { ratesApi } = setup();
    ratesApi.revise.mockRejectedValueOnce(conflict("conflict"));
    ratesApi.get.mockResolvedValue({ ...vanRate, active: false, revision: 3 });
    const panel = await openPanel("30.00 USD por vehículo");
    await userEvent.type(panel.getByLabelText("Cobra por vehículo (USD)"), "35");
    await apply();
    await panel.findByText(copy.newValidity.conflictTitle);
    await apply();
    expect(await panel.findByText(copy.newValidity.inactive)).toBeTruthy();
    expect(ratesApi.revise).toHaveBeenCalledTimes(1);
    expect(ratesApi.create).not.toHaveBeenCalled();
  });

  it("does not close anything when the supplier is no longer available", async () => {
    const { ratesApi } = setup({ rates: [retiredSupplierRate] });
    const panel = await openPanel("28.00 USD por vehículo");
    await userEvent.type(panel.getByLabelText("Cobra por vehículo (USD)"), "35");
    await apply();
    expect(
      await panel.findByText(copy.newValidity.blocked(copy.newValidity.reasons.supplier)),
    ).toBeTruthy();
    expect(ratesApi.revise).not.toHaveBeenCalled();
  });
});
