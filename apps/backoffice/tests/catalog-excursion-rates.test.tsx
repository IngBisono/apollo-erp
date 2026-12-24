// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createExcursionRatesApi,
  type ExcursionRate,
  type ExcursionRateOption,
  type ExcursionRatesApi,
} from "../src/api/excursion-rates-api";
import type { Excursion, ExcursionsApi } from "../src/api/excursions-api";
import type { Membership } from "../src/api/identity-response";
import type { PartiesApi, PartyAgencyRead } from "../src/api/parties-api";
import { hasCatalogTabAccess } from "../src/app/navigation";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { ExcursionRatesSection } from "../src/features/catalog/ExcursionRatesSection";
import {
  buildExcursionRateTerms,
  type ExcursionRateFormValues,
  excursionRateFormValues,
  formatExcursionRateChangeSummary,
} from "../src/features/catalog/excursion-rates-helpers";
import { formatAgeAmount, readAgeAmounts } from "../src/features/catalog/rates-helpers";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  parseCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../src/lib/url-filters";

afterEach(cleanup);

const copy = es.catalog.excursionRates;
const age = es.catalog.rates.age;

function membership(...capabilities: string[]): Membership {
  return {
    id: "12345678-1234-1234-1234-123456789abc",
    profile: "administrator",
    label: "Administración General",
    package_version: 1,
    revision: 4,
    additional_package: null,
    capabilities,
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
  } as Membership;
}
const admin = membership("configuration.manage", "reservations.view");
const reader = membership("reservations.view");

function excursion(patch: Partial<Excursion> & Pick<Excursion, "id" | "name">): Excursion {
  return {
    description: null,
    active: true,
    duration_minutes: null,
    transport_included: false,
    children_allowed: true,
    infants_allowed: true,
    min_passengers: null,
    max_passengers: null,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    seasons: [],
    closed_dates: [],
    shifts: [],
    revision: 1,
    ...patch,
  };
}

const morning = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  name: "Mañana",
  departure_time: "08:00",
  active: true,
};
const retiredShift = {
  id: "aaaaaaaa-0000-4000-8000-000000000002",
  name: "Atardecer",
  departure_time: "17:00",
  active: false,
};
const saona = excursion({
  id: "eeeeeeee-0000-4000-8000-000000000001",
  name: "Isla Saona",
  shifts: [morning, retiredShift],
});
const retired = excursion({
  id: "eeeeeeee-0000-4000-8000-000000000002",
  name: "Ruta Retirada",
  active: false,
  shifts: [{ ...morning, id: "aaaaaaaa-0000-4000-8000-000000000003" }],
});

const agency: PartyAgencyRead = {
  id: "33333333-3333-4333-8333-333333333331",
  partner_id: 101,
  active: true,
  revision: 1,
  reference_policy: "optional",
  name: "Viajes Caribe",
  email: null,
  phone: null,
  tax_id: null,
  partner_version: "v1",
  partner_status: "available",
  available: true,
};

const personRate: ExcursionRate = {
  id: "44444444-4444-4444-8444-444444444441",
  excursion_id: saona.id,
  shift_id: null,
  agency_id: null,
  charge_unit: "person",
  currency: "USD",
  amount: "95.00",
  child_amount: "50.00",
  infant_amount: "0.00",
  max_passengers: null,
  unit_name: null,
  unit_capacity: null,
  starts_on: "2026-12-01",
  ends_on: null,
  active: true,
  revision: 3,
};
const groupRate: ExcursionRate = {
  ...personRate,
  id: "44444444-4444-4444-8444-444444444442",
  shift_id: morning.id,
  agency_id: agency.id,
  charge_unit: "group",
  amount: "600.00",
  child_amount: null,
  infant_amount: null,
  max_passengers: 12,
};
const unitRate: ExcursionRate = {
  ...groupRate,
  id: "44444444-4444-4444-8444-444444444443",
  shift_id: retiredShift.id,
  agency_id: null,
  charge_unit: "unit",
  amount: "120.00",
  max_passengers: null,
  unit_name: "Buggy",
  unit_capacity: 2,
  active: false,
};

const resolvers = {
  resolveExcursionName: (id: string) => (id === saona.id ? saona.name : id),
  resolveShiftName: (_excursion: string, id: string | null) => (id ? "Mañana" : copy.allShifts),
  resolveAgencyName: (id: string | null) => (id ? "Viajes Caribe" : "General"),
};

function values(patch: Partial<ExcursionRateFormValues>): ExcursionRateFormValues {
  return {
    ...excursionRateFormValues(null),
    excursion_id: saona.id,
    amount: "95",
    starts_on: "2026-12-01",
    ...patch,
  };
}

function SectionHarness({
  initialSearch,
  onSearch,
  ...section
}: {
  initialSearch: CatalogUrlSearch;
  onSearch: (next: CatalogUrlSearch) => void;
} & Omit<ComponentProps<typeof ExcursionRatesSection>, "csrfToken" | "search" | "onSearchChange">) {
  const [search, setSearch] = useState(initialSearch);
  return (
    <ExcursionRatesSection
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
  rates = [personRate, groupRate, unitRate],
  api = {},
  actor = admin,
  search: initial = {},
}: {
  rates?: ExcursionRate[];
  api?: Partial<ExcursionRatesApi>;
  actor?: Membership;
  search?: Partial<CatalogUrlSearch>;
} = {}) {
  const ratesApi = {
    listExcursionRates: vi.fn().mockResolvedValue({ data: rates, page: 1, has_more: false }),
    getExcursionRate: vi.fn(async (_actor: Membership, id: string) => {
      const found = rates.find((rate) => rate.id === id);
      if (!found) throw new Error("missing");
      return found;
    }),
    createExcursionRate: vi.fn().mockResolvedValue(personRate),
    reviseExcursionRate: vi.fn().mockResolvedValue(personRate),
    getExcursionRateHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getExcursionRateOptions: vi.fn().mockResolvedValue({ data: [] }),
    ...api,
  } as unknown as ExcursionRatesApi;
  const excursionsApi = {
    listExcursions: vi.fn().mockResolvedValue({ data: [saona, retired], page: 1, has_more: false }),
  } as unknown as ExcursionsApi;
  const partiesApi = {
    listAgencies: vi.fn().mockResolvedValue({ data: [agency], page: 1, has_more: false }),
    getAgency: vi.fn().mockResolvedValue(agency),
  } as unknown as PartiesApi;
  const onSearch = vi.fn();

  const initialSearch: CatalogUrlSearch = {
    ...defaultCatalogUrlSearch,
    tab: "tarifas-excursion",
    ...initial,
  };
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/app/catalogo",
    component: () => (
      <SectionHarness
        initialSearch={initialSearch}
        onSearch={onSearch}
        ratesApi={ratesApi}
        excursionsApi={excursionsApi}
        partiesApi={partiesApi}
        membership={actor}
      />
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=tarifas-excursion"] }),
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
  return { ratesApi, onSearch };
}

async function openCreate() {
  await screen.findByText("95.00 USD por adulto");
  await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createRate }));
  return within(await screen.findByRole("region", { name: copy.createHeading }));
}

async function openEdit(index: number) {
  await screen.findByText("95.00 USD por adulto");
  await userEvent.click(
    screen.getAllByRole("button", { name: es.catalog.actions.edit })[index] as HTMLElement,
  );
  return within(await screen.findByRole("region", { name: /^Editar tarifa:/ }));
}

const save = (editor: ReturnType<typeof within>) =>
  userEvent.click(editor.getByRole("button", { name: es.catalog.actions.save }));

describe("age amounts", () => {
  it("keeps undeclared, free and an exact amount apart", () => {
    const draft = {
      child_kind: "free",
      child_amount: "9",
      infant_kind: "undeclared",
      infant_amount: "7",
    } as const;
    expect(readAgeAmounts(draft)).toEqual({
      amounts: { child_amount: "0.00", infant_amount: null },
      errors: {},
    });
    expect(
      readAgeAmounts({ ...draft, child_kind: "amount", child_amount: "9999999999.99" }).amounts
        .child_amount,
    ).toBe("9999999999.99");
    expect(readAgeAmounts({ ...draft, infant_kind: "amount", infant_amount: "0" }).errors).toEqual({
      infant_amount: age.zeroAmount,
    });
    expect(formatAgeAmount(null, "USD")).toBe("Sin declarar");
    expect(formatAgeAmount("0.00", "USD")).toBe("Gratis");
    expect(formatAgeAmount("50.00", "USD")).toBe("50.00 USD");
  });
});

describe("excursion rate terms", () => {
  const leftovers = {
    child_kind: "amount",
    child_amount: "50",
    infant_kind: "free",
    max_passengers: "12",
    unit_name: "Buggy",
    unit_capacity: "2",
  } as const;

  it.each([
    ["person", { child_amount: "50.00", infant_amount: "0.00" }],
    ["group", { max_passengers: 12 }],
    ["unit", { unit_name: "Buggy", unit_capacity: 2 }],
  ] as const)("sends only the fields of a %s rate", (charge_unit, expected) => {
    const result = buildExcursionRateTerms(values({ ...leftovers, charge_unit }));
    expect(result.errors).toEqual({});
    expect(result.terms).toMatchObject({
      charge_unit,
      amount: "95.00",
      shift_id: null,
      agency_id: null,
      child_amount: null,
      infant_amount: null,
      max_passengers: null,
      unit_name: null,
      unit_capacity: null,
      ...expected,
    });
  });

  it("reports each missing or out of range value on its own field", () => {
    expect(
      buildExcursionRateTerms(
        values({ excursion_id: "", charge_unit: "group", amount: "1,5", max_passengers: "1000" }),
      ).errors,
    ).toEqual({
      excursion_id: copy.excursionRequired,
      amount: es.catalog.rates.amountNoComma,
      max_passengers: copy.capacityInvalid,
    });
    expect(
      buildExcursionRateTerms(
        values({
          charge_unit: "unit",
          unit_name: " ",
          unit_capacity: "0",
          last_valid_on: "2026-11-30",
        }),
      ).errors,
    ).toEqual({
      unit_name: copy.unitNameRequired,
      unit_capacity: copy.capacityInvalid,
      last_valid_on: es.catalog.rates.lastValidBeforeStart,
    });
  });

  it("summarizes creation and unit changes in the history", () => {
    const entry = {
      operation_id: "55555555-5555-4555-8555-555555555551",
      entity_id: personRate.id,
      actor_user_id: 9,
      actor_name: "Lucía Gómez",
      occurred_at: "2026-12-17T10:00:00Z",
    };
    const created = formatExcursionRateChangeSummary(
      { ...entry, before: null, after: { ...personRate, child_amount: null } },
      resolvers,
    );
    expect(created).toContain("Precio de niño: Sin declarar");
    expect(created).toContain("Precio de infante: Gratis");
    const changed = formatExcursionRateChangeSummary(
      { ...entry, before: personRate, after: { ...groupRate, shift_id: null, agency_id: null } },
      resolvers,
    );
    expect(changed).toEqual([
      "Unidad de cobro: Por persona → Por grupo · hasta 12 pasajeros",
      "Importe: 95.00 USD por adulto → 600.00 USD por grupo",
      "Precio de niño: 50.00 USD → No aplica",
      "Precio de infante: Gratis → No aplica",
    ]);
  });
});

describe("excursion rate address and permissions", () => {
  it("round-trips the filters and drops a shift without its excursion", () => {
    const address = {
      tab: "tarifas-excursion",
      excursion_id: saona.id,
      shift_id: morning.id,
      agency_id: agency.id,
      charge_unit: "unit",
      currency: "DOP",
      status: "active",
      valid_on: "2026-12-24",
      page: 2,
    };
    expect(serializeCatalogUrlSearch(parseCatalogUrlSearch(address))).toEqual(address);
    expect(
      serializeCatalogUrlSearch(
        parseCatalogUrlSearch({
          tab: "tarifas-excursion",
          shift_id: morning.id,
          charge_unit: "service",
          currency: "GBP",
        }),
      ),
    ).toEqual({ tab: "tarifas-excursion" });
  });

  it("reads the identifiers of an address in lower case", () => {
    expect(
      parseCatalogUrlSearch({
        tab: "tarifas-excursion",
        excursion_id: saona.id.toUpperCase(),
        shift_id: morning.id.toUpperCase(),
      }),
    ).toMatchObject({ excursion_id: saona.id, shift_id: morning.id });
  });

  it("uses the same permissions as transfer rates", () => {
    for (const capability of ["reservations.view", "sales.view", "finance.view"]) {
      expect(hasCatalogTabAccess(membership(capability), "tarifas-excursion")).toBe(true);
    }
    expect(hasCatalogTabAccess(membership("operations.view"), "tarifas-excursion")).toBe(false);
  });

  it("asks the options endpoint for exact text quantities", async () => {
    const transport = vi.fn(async (_input: RequestInfo | URL) =>
      Response.json({ data: [] }, { status: 200 }),
    );
    await createExcursionRatesApi("http://localhost", transport as never).getExcursionRateOptions(
      reader,
      {
        excursion_id: saona.id,
        shift_id: morning.id,
        date: "2026-12-24",
        adults: 2,
        children: 1,
        infants: 0,
      },
    );
    const url = new URL(String((transport.mock.calls[0] as unknown as [Request])[0].url));
    expect(url.pathname).toBe("/api/apollo/v1/rates/excursions/options");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      excursion_id: saona.id,
      shift_id: morning.id,
      date: "2026-12-24",
      adults: "2",
      children: "1",
      infants: "0",
    });
  });
});

describe("excursion rates section", () => {
  it("lists shift, buyer, charge unit and amounts, and hides actions from readers", async () => {
    setup({ actor: reader });
    const table = within(await screen.findByRole("table"));
    const [, person, group, unit] = table.getAllByRole("row") as HTMLElement[];
    for (const text of ["Isla Saona", "Todos los turnos", "General", "Por persona"]) {
      expect(within(person as HTMLElement).getByText(text)).toBeTruthy();
    }
    expect(within(person as HTMLElement).getByText("Niño: 50.00 USD")).toBeTruthy();
    expect(within(person as HTMLElement).getByText("Infante: Gratis")).toBeTruthy();
    expect(within(group as HTMLElement).getByText("Mañana · 08:00")).toBeTruthy();
    expect(within(group as HTMLElement).getByText("Viajes Caribe")).toBeTruthy();
    expect(within(group as HTMLElement).getByText("Hasta 12 pasajeros")).toBeTruthy();
    expect(within(group as HTMLElement).queryByText(/^Niño/)).toBeNull();
    expect(within(unit as HTMLElement).getByText("Atardecer · 17:00 (Inactivo)")).toBeTruthy();
    expect(within(unit as HTMLElement).getByText("Buggy · 2 pasajeros por unidad")).toBeTruthy();

    for (const name of [
      es.catalog.actions.createRate,
      es.catalog.actions.edit,
      es.catalog.actions.deactivate,
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getAllByRole("button", { name: es.catalog.actions.history })).toHaveLength(3);
    expect(screen.getByRole("button", { name: copy.checker.open })).toBeTruthy();
  });

  it("filters through the address and clears the shift when the excursion changes", async () => {
    const { ratesApi, onSearch } = setup({
      search: { excursion_id: saona.id, shift_id: morning.id, currency: "USD" },
    });
    await screen.findByText("95.00 USD por adulto");
    expect(ratesApi.listExcursionRates).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        excursion_id: saona.id,
        shift_id: morning.id,
        currency: "USD",
        charge_unit: undefined,
      }),
      expect.anything(),
    );
    await userEvent.selectOptions(screen.getByLabelText(copy.fields.charge_unit), "group");
    expect(onSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ charge_unit: "group", page: 1 }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>(copy.fields.excursion_id).disabled).toBe(
        false,
      ),
    );
    await userEvent.selectOptions(screen.getByLabelText(copy.fields.excursion_id), "all");
    const last = onSearch.mock.lastCall?.[0] as CatalogUrlSearch;
    expect(last.excursion_id).toBeUndefined();
    expect(last.shift_id).toBeUndefined();
  });

  it("creates a unit rate without leftovers and offers only active excursions and shifts", async () => {
    const { ratesApi } = setup();
    const editor = await openCreate();
    expect(editor.queryByRole("option", { name: /Ruta Retirada/ })).toBeNull();
    await userEvent.selectOptions(editor.getByLabelText(copy.fields.excursion_id), saona.id);
    expect(editor.getByRole("option", { name: "Mañana · 08:00" })).toBeTruthy();
    expect(editor.queryByRole("option", { name: /Atardecer/ })).toBeNull();
    expect(editor.getByText(age.help)).toBeTruthy();

    await userEvent.type(editor.getByLabelText(copy.amountLabels.person), "95");
    await userEvent.selectOptions(editor.getByLabelText(age.childKind), "amount");
    await userEvent.type(editor.getByLabelText(age.childAmount), "50");
    await userEvent.selectOptions(editor.getByLabelText(copy.fields.charge_unit), "unit");
    expect(editor.queryByLabelText(age.childKind)).toBeNull();
    const amount = editor.getByLabelText<HTMLInputElement>(copy.amountLabels.unit);
    expect(amount.value).toBe("");
    await userEvent.type(amount, "120.5");
    await userEvent.type(editor.getByLabelText(copy.fields.unit_name), " Buggy ");
    await userEvent.type(editor.getByLabelText(copy.fields.unit_capacity), "2");
    await save(editor);

    await waitFor(() => expect(ratesApi.createExcursionRate).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ratesApi.createExcursionRate).mock.calls[0]?.[2]).toEqual({
      operation_id: expect.any(String),
      expected_revision: 0,
      excursion_id: saona.id,
      shift_id: null,
      agency_id: null,
      charge_unit: "unit",
      currency: "USD",
      amount: "120.50",
      child_amount: null,
      infant_amount: null,
      max_passengers: null,
      unit_name: "Buggy",
      unit_capacity: 2,
      starts_on: expect.any(String),
      ends_on: null,
      active: true,
    });
    expect(await screen.findByText(es.catalog.rates.createdNotice)).toBeTruthy();
  });

  it("restores the saved prices when the charge unit goes back while editing", async () => {
    setup();
    const editor = await openEdit(0);
    const unit = editor.getByLabelText(copy.fields.charge_unit);
    await userEvent.selectOptions(unit, "group");
    await userEvent.selectOptions(unit, "person");
    expect(editor.getByLabelText<HTMLInputElement>(copy.amountLabels.person).value).toBe("95.00");
    expect(editor.getByLabelText<HTMLInputElement>(age.childAmount).value).toBe("50.00");
    expect(editor.getByLabelText<HTMLSelectElement>(age.infantKind).value).toBe("free");
  });

  it("shows a saved inactive shift, blocks it while active and lets the rate be withdrawn", async () => {
    const { ratesApi } = setup({
      rates: [personRate, { ...unitRate, active: true }],
    });
    const editor = await openEdit(1);
    const shift = editor.getByLabelText<HTMLSelectElement>(copy.fields.shift_id);
    await editor.findByRole("option", { name: "Atardecer · 17:00 (Inactivo)" });
    expect(shift.value).toBe(retiredShift.id);
    await save(editor);
    expect(
      await editor.findByText(es.catalog.rates.inactiveReferenceOnActiveSaveError),
    ).toBeTruthy();
    expect(ratesApi.reviseExcursionRate).not.toHaveBeenCalled();
    await userEvent.click(
      editor.getByRole("checkbox", { name: es.catalog.rates.activeCheckboxLabel }),
    );
    await save(editor);
    await waitFor(() => expect(ratesApi.reviseExcursionRate).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ratesApi.reviseExcursionRate).mock.calls[0]?.[3]).toMatchObject({
      shift_id: retiredShift.id,
      active: false,
      expected_revision: 3,
    });
  });

  it("keeps the draft on overlap and opens the existing rate", async () => {
    setup({
      api: {
        createExcursionRate: vi.fn().mockRejectedValue(
          new ApiRequestError(409, "rate_overlap", "Se solapa", {
            existingId: groupRate.id,
            uncertain: false,
          }),
        ),
      },
    });
    const editor = await openCreate();
    await userEvent.selectOptions(editor.getByLabelText(copy.fields.excursion_id), saona.id);
    await userEvent.type(editor.getByLabelText(copy.amountLabels.person), "80");
    await save(editor);
    expect(await editor.findByText(es.catalog.rates.overlapBannerTitle)).toBeTruthy();
    expect(await editor.findByText(/600\.00 USD por grupo.*Viajes Caribe/)).toBeTruthy();
    expect(editor.getByLabelText<HTMLInputElement>(copy.amountLabels.person).value).toBe("80");
    await userEvent.click(
      editor.getByRole("button", { name: es.catalog.rates.openOverlappingRate }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.patterns.unsavedChanges.confirmLeave }),
    );
    const existing = within(await screen.findByRole("region", { name: /^Editar tarifa:/ }));
    expect(existing.getByLabelText<HTMLInputElement>(copy.fields.max_passengers).value).toBe("12");
  });

  it("compares the draft with the server version on a revision conflict", async () => {
    setup({
      api: {
        reviseExcursionRate: vi
          .fn()
          .mockRejectedValue(new ApiRequestError(409, "conflict", "Cambió", { uncertain: false })),
        getExcursionRate: vi
          .fn()
          .mockResolvedValue({ ...personRate, child_amount: null, revision: 4 }),
      },
    });
    const editor = await openEdit(0);
    const amount = editor.getByLabelText(copy.amountLabels.person);
    await userEvent.clear(amount);
    await userEvent.type(amount, "99");
    await save(editor);
    expect(await editor.findByText("99.00 USD por adulto")).toBeTruthy();
    expect(editor.getByText("Sin declarar", { selector: "td" })).toBeTruthy();
  });

  it("deactivates with the terms of the rate and nothing else it carries", async () => {
    const { ratesApi } = setup({ rates: [{ ...personRate, future_field: "x" } as ExcursionRate] });
    await screen.findByText("95.00 USD por adulto");
    await userEvent.click(
      screen.getAllByRole("button", { name: es.catalog.actions.deactivate })[0] as HTMLElement,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.catalog.rates.confirmToggleAction(true) }),
    );
    await waitFor(() => expect(ratesApi.reviseExcursionRate).toHaveBeenCalledTimes(1));
    const { id: _id, revision, ...terms } = personRate;
    expect(vi.mocked(ratesApi.reviseExcursionRate).mock.calls[0]?.[3]).toEqual({
      ...terms,
      active: false,
      expected_revision: revision,
      operation_id: expect.any(String),
    });
  });

  it("shows the empty and error states", async () => {
    setup({ rates: [] });
    expect(await screen.findByText(copy.emptyTitle)).toBeTruthy();
    cleanup();
    setup({ api: { listExcursionRates: vi.fn().mockRejectedValue(new Error("x")) } });
    expect(await screen.findByText(es.catalog.rates.errorTitle)).toBeTruthy();
  });
});

describe("excursion price checker", () => {
  const {
    excursion_id: _e,
    agency_id: _a,
    starts_on: _s,
    ends_on: _x,
    active: _c,
    ...terms
  } = personRate;
  const calculated: ExcursionRateOption = {
    ...terms,
    quote: {
      lines: [
        { concept: "adult", quantity: 2, unit_amount: "95.00", subtotal: "190.00" },
        { concept: "infant", quantity: 1, unit_amount: "0.00", subtotal: "0.00" },
      ],
      total: "190.00",
      total_status: "calculated",
    },
  };
  const pending: ExcursionRateOption = {
    ...terms,
    id: "44444444-4444-4444-8444-444444444449",
    currency: "DOP",
    child_amount: null,
    quote: {
      lines: [{ concept: "child", quantity: 1, unit_amount: null, subtotal: null }],
      total: null,
      total_status: "rule_pending",
    },
  };

  async function openChecker() {
    await screen.findByText("95.00 USD por adulto");
    await userEvent.click(screen.getByRole("button", { name: copy.checker.open }));
    const panel = within(await screen.findByRole("region", { name: copy.checker.heading }));
    await panel.findByRole("option", { name: "Isla Saona" });
    return panel;
  }
  async function check(panel: ReturnType<typeof within>) {
    expect(panel.queryByRole("option", { name: /Ruta Retirada/ })).toBeNull();
    await userEvent.selectOptions(panel.getByLabelText(copy.fields.excursion_id), saona.id);
    expect(panel.queryByRole("option", { name: /Atardecer/ })).toBeNull();
    await userEvent.selectOptions(panel.getByLabelText(copy.fields.shift_id), morning.id);
    fireEvent.change(panel.getByLabelText(copy.checker.date), { target: { value: "2026-12-24" } });
    await userEvent.click(panel.getByRole("button", { name: copy.checker.submit }));
  }

  it("shows the breakdown and total of each option and hides it when the data change", async () => {
    const { ratesApi } = setup({
      actor: reader,
      api: {
        getExcursionRateOptions: vi.fn().mockResolvedValue({ data: [calculated, pending] }),
      },
    });
    const panel = await openChecker();
    await check(panel);
    expect(await panel.findByText("Total: 190.00 USD")).toBeTruthy();
    expect(panel.getByRole("row", { name: "Adulto 2 95.00 USD 190.00 USD" })).toBeTruthy();
    expect(panel.getByRole("row", { name: "Infante 1 Gratis 0.00 USD" })).toBeTruthy();
    expect(panel.getByRole("row", { name: "Niño 1 Sin declarar Pendiente" })).toBeTruthy();
    expect(panel.getByText("Total: pendiente de regla")).toBeTruthy();
    expect(ratesApi.getExcursionRateOptions).toHaveBeenCalledWith(
      reader,
      {
        excursion_id: saona.id,
        shift_id: morning.id,
        agency_id: undefined,
        date: "2026-12-24",
        adults: 2,
        children: 0,
        infants: 0,
      },
      expect.anything(),
    );
    await userEvent.type(panel.getByLabelText(copy.checker.adults), "0");
    expect(panel.queryByText("Total: 190.00 USD")).toBeNull();
  });

  it("sends the agency only once it is chosen and drops the result when it changes", async () => {
    const { ratesApi } = setup({
      api: { getExcursionRateOptions: vi.fn().mockResolvedValue({ data: [calculated] }) },
    });
    const sentAgency = () =>
      vi.mocked(ratesApi.getExcursionRateOptions).mock.lastCall?.[1].agency_id;
    const panel = await openChecker();
    await check(panel);
    expect(await panel.findByText("Total: 190.00 USD")).toBeTruthy();
    expect(sentAgency()).toBeUndefined();

    const picker = panel.getByRole<HTMLSelectElement>("combobox", { name: /agencia/i });
    await panel.findByRole("option", { name: /Viajes Caribe/ });
    await userEvent.selectOptions(picker, agency.id);
    expect(panel.queryByText("Total: 190.00 USD")).toBeNull();
    expect(ratesApi.getExcursionRateOptions).toHaveBeenCalledTimes(1);
    await userEvent.click(panel.getByRole("button", { name: copy.checker.submit }));
    expect(await panel.findByText("Total: 190.00 USD")).toBeTruthy();
    expect(sentAgency()).toBe(agency.id);

    await userEvent.selectOptions(picker, "");
    expect(panel.queryByText("Total: 190.00 USD")).toBeNull();
  });

  it("explains missing data, no authorized rate and a failed request", async () => {
    const options = vi.fn().mockResolvedValueOnce({ data: [] }).mockRejectedValue(new Error("x"));
    setup({ api: { getExcursionRateOptions: options } });
    const panel = await openChecker();
    await userEvent.clear(panel.getByLabelText(copy.checker.adults));
    await userEvent.click(panel.getByRole("button", { name: copy.checker.submit }));
    expect(panel.getByText(copy.excursionRequired)).toBeTruthy();
    expect(panel.getByText(copy.checker.shiftRequired)).toBeTruthy();
    expect(panel.getByText(copy.checker.passengersInvalid)).toBeTruthy();
    expect(options).not.toHaveBeenCalled();

    await userEvent.type(panel.getByLabelText(copy.checker.adults), "2");
    await check(panel);
    expect(await panel.findByText(copy.checker.noRateTitle)).toBeTruthy();
    await userEvent.click(panel.getByRole("button", { name: copy.checker.submit }));
    expect(await panel.findByText(copy.checker.errorTitle)).toBeTruthy();
  });
});
