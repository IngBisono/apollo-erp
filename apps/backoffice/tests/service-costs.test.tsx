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
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOW, opsMembership } from "../e2e/unplanned-fixture";
import type { Membership } from "../src/api/identity-response";
import type { OperationService } from "../src/api/operations-api";
import type { PartiesApi } from "../src/api/parties-api";
import type { ServiceCostsApi } from "../src/api/service-costs-api";
import { OperationsViewNav } from "../src/features/operations/OperationsViewNav";
import { ServiceCostPanel } from "../src/features/operations/ServiceCostPanel";
import { ServiceCostsListView } from "../src/features/operations/ServiceCostsListView";
import {
  costPeriodError,
  supplierRatesSearch,
} from "../src/features/operations/service-costs-helpers";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  parseCatalogUrlSearch,
  parseServiceCostsUrlSearch,
  type ServiceCostsUrlSearch,
  serializeServiceCostsUrlSearch,
} from "../src/lib/url-filters";
import {
  ambiguousCost,
  CostLedger,
  costEntry,
  noRateCost,
  pendingCost,
  releasedCost,
  suppliedService,
  supplierRow,
  suvOption,
  unresolvedCost,
  vanOption,
} from "./service-costs-fixture";
import { airport, supplierIds, suppliers } from "./supplier-rates-fixture";

const copy = es.operations.costs;
const actor: Membership = {
  ...opsMembership,
  capabilities: [...opsMembership.capabilities, "operations.costs"],
};

beforeEach(() => vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(node: () => ReactNode) {
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "$", component: () => <>{node()}</> }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/probe"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function apiFor(ledger: CostLedger, overrides: Partial<ServiceCostsApi> = {}): ServiceCostsApi {
  return {
    list: vi.fn(),
    history: vi.fn(async () => ({ data: ledger.entries, page: 1, has_more: false })),
    options: vi.fn(async () => ledger.options()),
    choose: vi.fn(async (_actor, _csrf, _id, body) => {
      const { status, code = "", cost } = ledger.choose(body);
      if (cost) return cost;
      throw new ApiRequestError(status, code, "Rechazado", { uncertain: false });
    }),
    ...overrides,
  };
}

function showPanel(
  service: OperationService,
  ledger = new CostLedger([], []),
  overrides: Partial<ServiceCostsApi> = {},
) {
  const api = apiFor(ledger, overrides);
  show(() => (
    <ServiceCostPanel costsApi={api} membership={actor} csrfToken="csrf-1" service={service} />
  ));
  return { api, ledger, user: userEvent.setup() };
}

async function openChoice(user: ReturnType<typeof userEvent.setup>, action: string) {
  await user.click(await screen.findByRole("button", { name: action }));
  const dialog = await screen.findByRole("alertdialog", { name: copy.choice.title });
  await within(dialog).findAllByRole("radio");
  return dialog;
}

describe("cost of a service", () => {
  it("shows the amount, where it comes from and its breakdown", async () => {
    showPanel(
      suppliedService(),
      new CostLedger([costEntry({ quantity_source: "minimum" })], [vanOption]),
    );
    expect((await screen.findAllByText("30.00 USD")).length).toBeGreaterThan(1);
    expect(screen.getAllByText(copy.sourceFound).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Revisión 2 de la tarifa")).toHaveLength(2);
    expect(screen.getByText(copy.quantitySources.minimum)).toBeTruthy();
    expect(screen.getByRole("table", { name: copy.lines.caption })).toBeTruthy();
    expect(screen.getByText(/Llegada · Privado/)).toBeTruthy();
    const history = screen.getByRole("table", { name: copy.history.caption });
    expect(within(history).getByText(copy.automatic)).toBeTruthy();
  });

  it.each([
    [
      "own fleet",
      { assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" } },
      copy.notApplicable.own,
    ],
    ["nobody", { assignment: null }, copy.notApplicable.unassigned],
  ])("invents no zero when %s performs the service", async (_name, overrides, text) => {
    const { api } = showPanel(suppliedService(overrides as Partial<OperationService>));
    await screen.findByText(text);
    await waitFor(() => expect(api.history).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(copy.loadingTitle)).toBeNull());
    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.queryByRole("button", { name: copy.actions.choose })).toBeNull();
  });

  it("says that the service stopped having a supplier and keeps the history", async () => {
    showPanel(
      suppliedService({ assignment: null }),
      new CostLedger([releasedCost, costEntry()], []),
    );
    await screen.findByText(copy.situations.released.explanation);
    expect(screen.getByText("30.00 USD")).toBeTruthy();
    expect(screen.queryByRole("button", { name: copy.actions.choose })).toBeNull();
  });

  it.each([
    ["a missing age", [pendingCost], copy.situations.rule_pending.explanation("niños")],
    ["several rates", [ambiguousCost], copy.situations.ambiguous.explanation(2)],
    ["no rate", [noRateCost], copy.situations.none.explanation],
    ["no history", [], copy.situations.none.unrecorded],
  ])("explains %s and what to do", async (_name, entries, text) => {
    showPanel(suppliedService(), new CostLedger(entries, []));
    await screen.findByText(text);
    expect(screen.getByRole("button", { name: copy.actions.choose })).toBeTruthy();
    expect(screen.queryByText("0.00 USD")).toBeNull();
  });

  it("offers no rate for a transfer that no rate can cover", async () => {
    showPanel(
      suppliedService({ kind: "local" } as Partial<OperationService>),
      new CostLedger([], []),
    );
    await screen.findByText(copy.situations.unsupported.explanation);
    expect(screen.queryByRole("link", { name: copy.actions.create })).toBeNull();
  });

  it("does not let anybody change the cost of a withdrawn service", async () => {
    showPanel(suppliedService({ closed: true }), new CostLedger([costEntry()], [vanOption]));
    await screen.findByText(copy.notApplicable.withdrawn);
    expect(screen.queryByRole("button", { name: copy.actions.change })).toBeNull();
  });

  it("does not present the previous supplier's amount while the assignment and cost disagree", async () => {
    showPanel(
      suppliedService(),
      new CostLedger([costEntry({ supplier_id: supplierIds.boats })], [vanOption]),
    );
    await screen.findByText(copy.supplierChanged);
    expect(screen.queryByText("30.00 USD")).toBeNull();
    expect(screen.queryByRole("button", { name: copy.actions.change })).toBeNull();
  });

  it("reports its own failure and can try again", async () => {
    const history = vi
      .fn()
      .mockRejectedValueOnce(new ApiRequestError(500, "server_error", "Falló"))
      .mockResolvedValue({ data: [costEntry()], page: 1, has_more: false });
    const { user } = showPanel(suppliedService(), undefined, { history });
    await screen.findByText(copy.errorTitle);
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect((await screen.findAllByText("30.00 USD")).length).toBeGreaterThan(0);
  });

  it("keeps the current cost in view while older pages of the history are open", async () => {
    const older = costEntry({ revision: 1, amount: "18.00" });
    const history = vi.fn(async (_actor, _id, page = 1) => ({
      data: page === 1 ? [costEntry({ revision: 26, amount: "31.00" })] : [older],
      page,
      has_more: page === 1,
    }));
    const { user } = showPanel(suppliedService(), undefined, { history });
    await user.click(await screen.findByRole("button", { name: "Página siguiente" }));
    await screen.findByText("18.00 USD");
    expect(screen.getAllByText("31.00 USD").length).toBeGreaterThan(0);
  });
});

describe("choosing the rate", () => {
  it("commits one of the fitting rates, without a field to type an amount", async () => {
    const { ledger, user } = showPanel(
      suppliedService(),
      new CostLedger([ambiguousCost], [vanOption, suvOption]),
    );
    const dialog = await openChoice(user, copy.actions.choose);
    expect(within(dialog).queryByRole("spinbutton")).toBeNull();
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(copy.choice.rateRequired);
    expect(ledger.writes).toHaveLength(0);

    await user.click(within(dialog).getByRole("radio", { name: /SUV/ }));
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await screen.findByText(/Costo guardado: RD\$\s1,500\.00\./);
    expect(ledger.writes).toEqual([
      expect.objectContaining({ expected_revision: 1, rate_id: suvOption.rate_id, reason: null }),
    ]);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toBe(copy.actions.change));
  });

  it("asks for a reason only when the cost already has an amount", async () => {
    const { ledger, user } = showPanel(
      suppliedService(),
      new CostLedger([costEntry()], [vanOption, suvOption]),
    );
    const dialog = await openChoice(user, copy.actions.change);
    expect(within(dialog).getByText(copy.choice.currentOption)).toBeTruthy();
    await user.click(within(dialog).getByRole("radio", { name: /SUV/ }));
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(es.operations.validation.reasonRequired);
    expect(ledger.writes).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox"), "Viajaron en una SUV");
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await screen.findByText(/Costo guardado/);
    expect(ledger.writes[0]).toMatchObject({ reason: "Viajaron en una SUV" });
  });

  it("rereads after a conflict, says so and keeps the reason", async () => {
    const { ledger, user } = showPanel(
      suppliedService(),
      new CostLedger([costEntry()], [vanOption, suvOption]),
    );
    const dialog = await openChoice(user, copy.actions.change);
    ledger.entries = [costEntry({ revision: 2, amount: "33.00", chosen: true }), costEntry()];
    await user.click(within(dialog).getByRole("radio", { name: /SUV/ }));
    await user.type(within(dialog).getByRole("textbox"), "Mi motivo");
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(copy.choice.conflict);
    expect(within(dialog).getByText(copy.choice.current("33.00 USD"))).toBeTruthy();
    expect((within(dialog).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Mi motivo");
    expect(ledger.writes).toHaveLength(1);

    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await screen.findByText(/Costo guardado/);
    expect(ledger.writes[1]).toMatchObject({ expected_revision: 2 });
    expect(ledger.writes[1].operation_id).not.toBe(ledger.writes[0].operation_id);
  });

  it("clears the choice when the rate stopped fitting", async () => {
    const { ledger, user } = showPanel(
      suppliedService(),
      new CostLedger([ambiguousCost], [vanOption, suvOption]),
    );
    const dialog = await openChoice(user, copy.actions.choose);
    await user.click(within(dialog).getByRole("radio", { name: /SUV/ }));
    ledger.rates = [vanOption];
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(copy.choice.noLongerFits);
    const left = within(dialog).getAllByRole("radio") as HTMLInputElement[];
    expect(left.map((radio) => radio.checked)).toEqual([false]);
  });

  it("requires another choice if the selected rate changed under the same id", async () => {
    const { ledger, user } = showPanel(
      suppliedService(),
      new CostLedger([costEntry()], [vanOption, suvOption]),
    );
    const dialog = await openChoice(user, copy.actions.change);
    await user.click(within(dialog).getByRole("radio", { name: /Van/ }));
    await user.type(within(dialog).getByRole("textbox"), "Cambio de vehículo");
    ledger.entries = [costEntry({ revision: 2 }), costEntry()];
    ledger.rates = [{ ...vanOption, rate_revision: 3, amount: "36.00" }, suvOption];
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(copy.choice.conflict);
    expect(within(dialog).queryByText(copy.choice.currentOption)).toBeNull();
    expect(within(dialog).queryByRole("radio", { checked: true })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
    await within(dialog).findByText(copy.choice.rateRequired);
    expect(ledger.writes).toHaveLength(1);
  });

  it.each([true, false])(
    "rereads after a lost answer and retries the original operation once (read succeeds: %s)",
    async (canRead) => {
      const ledger = new CostLedger([ambiguousCost], [vanOption, suvOption]);
      let lose = true;
      const { user } = showPanel(suppliedService(), ledger, {
        history: vi.fn(async () => {
          if (!canRead && ledger.writes.length === 1) {
            throw new ApiRequestError(503, "unavailable", "Sin conexión");
          }
          return { data: ledger.entries, page: 1, has_more: false };
        }),
        choose: vi.fn(async (_actor, _csrf, _id, body) => {
          const { cost } = ledger.choose(body);
          if (lose || !cost) {
            lose = false;
            throw new ApiRequestError(0, "network", "Sin respuesta", { uncertain: true });
          }
          return cost;
        }),
      });
      const dialog = await openChoice(user, copy.actions.choose);
      await user.click(within(dialog).getByRole("radio", { name: /Van/ }));
      await user.click(within(dialog).getByRole("button", { name: copy.choice.save }));
      await within(dialog).findByText(
        canRead ? /^Volvimos a consultar el costo/ : /^No pudimos comprobar el costo/,
      );
      if (canRead) {
        expect(within(dialog).getByText(copy.choice.current("30.00 USD"))).toBeTruthy();
      }
      expect(within(dialog).queryByRole("button", { name: copy.choice.save })).toBeNull();
      expect(within(dialog).queryByRole("textbox")).toBeNull();
      expect(ledger.writes).toHaveLength(1);
      await user.click(
        await within(dialog).findByRole("button", {
          name: es.patterns.form.uncertainRetryOriginal,
        }),
      );
      await screen.findByText(/Costo guardado/);
      expect(ledger.writes).toHaveLength(2);
      expect(ledger.writes[1]).toEqual(ledger.writes[0]);
      expect(ledger.entries).toHaveLength(2);
    },
  );

  it("sends the user to create a rate when none fits", async () => {
    const { user } = showPanel(suppliedService(), new CostLedger([noRateCost], []));
    await user.click(await screen.findByRole("button", { name: copy.actions.choose }));
    const dialog = await screen.findByRole("alertdialog", { name: copy.choice.title });
    await within(dialog).findByText(copy.choice.emptyTitle);
    expect(within(dialog).getByRole("link", { name: copy.actions.create })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: copy.choice.save })).toBeNull();
  });

  it("does not offer a rate that would leave the service without an amount", async () => {
    const { user } = showPanel(
      suppliedService(),
      new CostLedger([pendingCost], [{ ...vanOption, amount: null }]),
    );
    const dialog = await openChoice(user, copy.actions.choose);
    expect((within(dialog).getByRole("radio") as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).getByText(copy.choice.incomplete)).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: copy.actions.complete })).toBeTruthy();
  });
});

describe("rates opened from a service", () => {
  it("carries the supplier, the date and the airport of either direction", () => {
    const arrival = parseCatalogUrlSearch(supplierRatesSearch(suppliedService(), noRateCost));
    expect(arrival).toMatchObject({
      tab: "tarifas-proveedor",
      supplier_id: supplierIds.transport,
      origin_id: airport.id,
      mode: "private",
      valid_on: "2026-12-20",
      return_service: suppliedService().id,
    });
    expect(arrival.return_departure).toBeUndefined();

    const basis = { ...noRateCost.basis, kind: "departure", destination_id: airport.id };
    const departure = parseCatalogUrlSearch(
      supplierRatesSearch(suppliedService(), { ...noRateCost, basis } as typeof noRateCost),
    );
    expect(departure).toMatchObject({ origin_id: airport.id, return_departure: 1 });
  });

  it("drops the return outside the supplier rates or with an invalid service", () => {
    expect(
      parseCatalogUrlSearch({ tab: "tarifas", return_service: suppliedService().id }),
    ).not.toHaveProperty("return_service");
    expect(
      parseCatalogUrlSearch({ tab: "tarifas-proveedor", return_service: "//otro.sitio" }),
    ).not.toHaveProperty("return_service");
  });
});

const partiesApi = {
  listSuppliers: vi.fn(async () => ({ data: suppliers, page: 1, has_more: false })),
} as unknown as PartiesApi;

function ListHarness({ api }: { api: ServiceCostsApi }) {
  const [search, setSearch] = useState<ServiceCostsUrlSearch>(() => parseServiceCostsUrlSearch({}));
  return (
    <ServiceCostsListView
      costsApi={api}
      partiesApi={partiesApi}
      membership={actor}
      search={search}
      onSearchChange={setSearch}
    />
  );
}

describe("list of costs", () => {
  function showList() {
    const list = vi.fn().mockResolvedValue({
      data: [
        supplierRow(),
        supplierRow({
          service_id: "aaaa1111-1111-4111-8111-111111111112",
          type: "excursion",
          code: "R-0102",
          origin_name: null,
          destination_name: null,
          excursion_name: "Isla Saona",
          shift_name: "Mañana",
          cost: { ...unresolvedCost, status: "ambiguous" },
        }),
      ],
      page: 1,
      has_more: true,
    });
    const api = apiFor(new CostLedger([], []), { list });
    show(() => <ListHarness api={api} />);
    return { list, user: userEvent.setup() };
  }

  it("starts with the current month and adds nothing up", async () => {
    const { list } = showList();
    const table = await screen.findByRole("table", { name: copy.list.caption });
    expect(list.mock.calls[0][1]).toEqual({ from: "2026-12-01", to: "2026-12-31", page: 1 });
    expect(within(table).getByText("30.00 USD")).toBeTruthy();
    expect(within(table).getByText(copy.statuses.ambiguous)).toBeTruthy();
    expect(within(table).getByText("Isla Saona · Mañana")).toBeTruthy();
    expect(screen.getByText(copy.list.pageNotice)).toBeTruthy();
  });

  it("reaches the unresolved ones in one step", async () => {
    const { list, user } = showList();
    await user.click(await screen.findByRole("button", { name: copy.list.showUnresolved }));
    await waitFor(() =>
      expect(list.mock.lastCall?.[1]).toMatchObject({ status: "unresolved", page: 1 }),
    );
    expect(await screen.findByRole("button", { name: copy.list.showAll })).toBeTruthy();
  });

  it("explains a period that is too long without asking for it", async () => {
    const { list, user } = showList();
    await screen.findByRole("table", { name: copy.list.caption });
    const asked = list.mock.calls.length;
    const from = screen.getByLabelText(copy.list.from);
    await user.clear(from);
    await user.type(from, "2026-01-01");
    await screen.findByText(copy.list.periodErrors.tooLong(92));
    expect(list.mock.calls).toHaveLength(asked);
  });

  it("clears invalid dates along with filters, keeping the last valid period", async () => {
    const { list, user } = showList();
    await user.click(await screen.findByRole("button", { name: copy.list.showUnresolved }));
    const from = screen.getByLabelText(copy.list.from) as HTMLInputElement;
    await user.clear(from);
    await user.type(from, "2026-12-07");
    await waitFor(() => expect(list.mock.lastCall?.[1].from).toBe("2026-12-07"));
    const to = screen.getByLabelText(copy.list.to) as HTMLInputElement;
    await user.clear(to);
    await user.type(to, "2026-12-01");
    await screen.findByText(copy.list.periodErrors.order);
    await user.click(screen.getByRole("button", { name: es.patterns.filters.clear }));
    expect([from.value, to.value]).toEqual(["2026-12-07", "2026-12-31"]);
    await screen.findByRole("table", { name: copy.list.caption });
    expect(list.mock.lastCall?.[1]).toEqual({ from: "2026-12-07", to: "2026-12-31", page: 1 });
  });

  it("accepts 92 days, both included, like the server", () => {
    expect(costPeriodError("2026-10-01", "2026-12-31")).toBeNull();
    expect(costPeriodError("2026-10-01", "2027-01-01")).toBe(copy.list.periodErrors.tooLong(92));
    expect(costPeriodError("2026-12-02", "2026-12-01")).toBe(copy.list.periodErrors.order);
  });

  it("survives a round trip through the address and drops what does not belong", () => {
    const search = {
      from: "2026-11-01",
      to: "2026-11-30",
      supplier_id: supplierIds.transport,
      status: "unresolved" as const,
      page: 3,
    };
    expect(parseServiceCostsUrlSearch(serializeServiceCostsUrlSearch(search))).toEqual(search);
    expect(
      parseServiceCostsUrlSearch({ from: "2026-01-01", to: "2026-12-31", status: "x", page: -1 }),
    ).toEqual({ from: "2026-12-01", to: "2026-12-31", status: "all", page: 1 });
  });

  it("shows its link only to who reads costs", async () => {
    show(() => <OperationsViewNav current="board" membership={opsMembership} />);
    await screen.findByRole("link", { name: es.operations.views.board });
    expect(screen.queryByRole("link", { name: es.operations.views.costs })).toBeNull();
    cleanup();
    show(() => <OperationsViewNav current="board" membership={actor} />);
    await screen.findByRole("link", { name: es.operations.views.costs });
  });
});
