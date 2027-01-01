// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agencyInvoice,
  createFinanceBackend,
  directInvoice,
  FINANCE_NOW,
  financeMembership,
  SOL,
} from "../e2e/finance-fixture";
import { es } from "../src/i18n/es";
import { parseFinanceUrlSearch } from "../src/lib/url-filters";
import { openFinance, row, textOf } from "./finance-harness";

const copy = es.finance.invoices;
const changes = es.finance.exceptions;
const LIST = "/app/finanzas/facturas";
const withReservations = financeMembership({
  profile: "administrator",
  capabilities: ["finance.view", "reservations.view"],
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("issued invoices", () => {
  it("filters by agency, currency and day", async () => {
    const backend = createFinanceBackend();
    const router = openFinance(LIST, backend);
    const invoiceRow = await row(/VEN\/2026\/0001/);
    expect(textOf(invoiceRow)).toContain("20,000.00 USD");
    expect(textOf(invoiceRow)).toContain("Vence el 24 dic 2026");
    expect(screen.getByText(copy.internalNotice)).toBeTruthy();
    expect(textOf(await row(/VEN\/2026\/0000/))).toContain(copy.chosen);

    await screen.findByRole("option", { name: SOL.agency_name });
    await userEvent.selectOptions(screen.getByLabelText(copy.agency), SOL.agency_id);
    await userEvent.selectOptions(
      screen.getByLabelText(es.finance.billing.filters.currency),
      "USD",
    );
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe(`?agency=${SOL.agency_id}&currency=USD`),
    );
    expect(backend.requests.at(-1)?.search).toBe(`?agency_id=${SOL.agency_id}&currency=USD`);
    await waitFor(() => expect(screen.queryByText("VEN/2026/0000")).toBeNull());
    expect(parseFinanceUrlSearch("invoices", { agency: "direct", branch: "puj-01" })).toEqual({
      status: "all",
      from: "",
      to: "",
      journal: "",
      page: 1,
    });
  });

  it("links to the entry, and to the reservation only for whoever can open it", async () => {
    const backend = createFinanceBackend();
    openFinance(`${LIST}/${agencyInvoice.id}`, backend);
    const summary = await screen.findByRole("region", { name: es.finance.billing.preview.summary });
    expect(textOf(summary)).toContain("Vence el 24 dic 2026");
    expect(screen.getByText(agencyInvoice.notice)).toBeTruthy();
    expect(within(summary).getByText("RD$ 60.95000000 por dólar")).toBeTruthy();
    expect(within(summary).getByRole("link", { name: "VEN/2026/0001" }).getAttribute("href")).toBe(
      `/app/finanzas/asientos/${agencyInvoice.entry_id}`,
    );
    expect(textOf(await row(/R-101/))).toContain("12,000.00 USD");
    expect(screen.queryByRole("link", { name: "R-101" })).toBeNull();
    cleanup();

    openFinance(`${LIST}/${directInvoice.id}`, backend, { membership: withReservations });
    const links = await screen.findAllByRole("link", { name: "R-103" });
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe(
      `/app/reservaciones/${directInvoice.customer.reservation_id}`,
    );
  });

  it("explains a missing invoice, an empty list and the limit of a branch", async () => {
    const scope = { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null };
    const router = openFinance(
      `${LIST}/88888888-0000-4000-8000-000000000009`,
      createFinanceBackend({ invoices: [] }),
      { membership: financeMembership({ scope }) },
    );
    expect(await screen.findByText(copy.missingTitle)).toBeTruthy();
    await router.navigate({ to: LIST });
    expect(await screen.findByText(copy.emptyTitle)).toBeTruthy();
    expect(screen.getByText(copy.branchNotice, { exact: false })).toBeTruthy();
  });
});

describe("invoice download", () => {
  const saved: string[] = [];
  const open = async (backend: ReturnType<typeof createFinanceBackend>) => {
    openFinance(`${LIST}/${agencyInvoice.id}`, backend, {
      membership: financeMembership({ capabilities: ["finance.view"] }),
    });
    return screen.findByRole("button", { name: copy.download });
  };
  beforeEach(() => {
    saved.length = 0;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    // jsdom has neither of them.
    Object.assign(URL, { createObjectURL: () => "blob:invoice", revokeObjectURL: () => {} });
  });
  afterEach(() => vi.restoreAllMocks());

  it("saves the PDF with only the number in its name", async () => {
    const backend = createFinanceBackend();
    await userEvent.click(await open(backend));
    await waitFor(() => expect(saved).toEqual(["factura-VEN-2026-0001.pdf"]));
    expect(backend.writes).toEqual([
      {
        method: "POST",
        path: `invoices/${agencyInvoice.id}/pdf`,
        body: { operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/) },
      },
    ]);
  });

  it("says that it failed and retries the same download", async () => {
    const backend = createFinanceBackend();
    backend.beforeNextWrite(() => "lose-reply");
    const button = await open(backend);
    await userEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    expect(saved).toEqual([]);
    await userEvent.click(button);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.click(button);
    await waitFor(() => expect(saved).toHaveLength(2));
    const [first, second, third] = backend.writes.map((write) => write.body.operation_id);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });
});

describe("changes after invoicing", () => {
  it("says with words what changed and what was invoiced", async () => {
    openFinance(`${LIST}/cambios`, createFinanceBackend(), { membership: withReservations });
    const changed = await row(/R-101/);
    const cells = within(changed).getAllByRole("cell");
    expect(textOf(cells[0])).toBe(changes.differences.service_date + changes.differences.amount);
    expect(textOf(cells[1])).toContain("Importe: 12,000.00 USD");
    expect(textOf(cells[1])).not.toContain("cambió");
    expect(textOf(cells[2])).toContain("Importe: 12,500.00 USD (cambió)");
    expect(textOf(cells[2])).toContain("Fecha: 22 nov 2026 (cambió)");
    expect(textOf(cells[2])).toContain("Cliente: Agencia Sol Sintética");
    expect(within(changed).getByRole("link", { name: "R-101" })).toBeTruthy();
    expect(textOf(await row(/R-102/))).toContain(changes.removedNow);
  });

  it("recovers from a failure and says when nothing changed", async () => {
    let failing = true;
    openFinance(`${LIST}/cambios`, createFinanceBackend({ exceptions: [] }), {
      failReads: () => failing,
    });
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    failing = false;
    await userEvent.click(retry);
    expect(await screen.findByText(changes.emptyTitle)).toBeTruthy();
  });
});
