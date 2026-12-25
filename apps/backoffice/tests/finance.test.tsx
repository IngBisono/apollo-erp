// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinanceBackend,
  exchangeRate,
  FINANCE_NOW,
  type FinanceBackend,
  financeFailure,
  financeMembership,
  TODAY,
  TREASURER_ID,
  unusedRate,
  usedRate,
} from "../e2e/finance-fixture";
import type { Membership } from "../src/api/identity-response";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";
import { canChangeFinance, readExchangeRate } from "../src/features/finance/finance-helpers";
import { es } from "../src/i18n/es";
import { parseFinanceUrlSearch, serializeFinanceUrlSearch } from "../src/lib/url-filters";

const rates = es.finance.rates;
const periods = es.finance.periods;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function gatewayFor(membership: Membership, userId: number): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-synth",
    identity: { user_id: userId, operator_id: "alcega-rd", memberships: [membership] },
    membership,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    onCacheClear: vi.fn(() => () => {}),
    bootstrap: vi.fn(),
    selectMembership: vi.fn(),
    revalidateActiveMembership: vi.fn(),
    logout: vi.fn(),
    invalidate: vi.fn(),
    syncFromAccessWorkspace: vi.fn(),
    getLoginUrl: vi.fn(() => "/access"),
    navigateToLogin: vi.fn(),
  };
}

function open(
  path: string,
  backend: FinanceBackend,
  {
    membership = financeMembership(),
    userId = TREASURER_ID,
    failReads = () => false,
  }: {
    membership?: Membership;
    userId?: number;
    failReads?: (path: string) => boolean;
  } = {},
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === "GET" ? null : JSON.parse(await request.text());
      const reply =
        request.method === "GET" && failReads(url.pathname)
          ? financeFailure(503, "service_unavailable", "Servicio no disponible.")
          : backend.handle(request.method, url, body);
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createBusinessRouter({
    authGateway: gatewayFor(membership, userId),
    queryClient,
    onNavigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const row = (name: RegExp) => screen.findByRole("row", { name });
const button = (scope: HTMLElement, name: string) => within(scope).getByRole("button", { name });
const press = async (scope: HTMLElement, name: string) => userEvent.click(button(scope, name));
const today = () => screen.findByRole("region", { name: /^Hoy, / });

describe("finance rules", () => {
  it("reads a typed rate exactly, without rounding", () => {
    expect(readExchangeRate(" 061.12345678 ")).toEqual({ value: "61.12345678" });
    expect(readExchangeRate("9999999999.99999999")).toEqual({ value: "9999999999.99999999" });
    expect(readExchangeRate("58")).toEqual({ value: "58" });
    for (const [text, error] of [
      ["", rates.validation.required],
      ["58,25", rates.validation.comma],
      ["58.", rates.validation.format],
      ["-58", rates.validation.format],
      ["1e3", rates.validation.format],
      ["58.123456789", rates.validation.decimals],
      ["12345678901", rates.validation.tooLarge],
      ["0.00000000", rates.validation.positive],
    ]) {
      expect(readExchangeRate(text)).toEqual({ error });
    }
  });

  it("offers changes only where the server accepts them", () => {
    const branch = { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null };
    expect(canChangeFinance(financeMembership(), "finance.treasury")).toBe(true);
    expect(canChangeFinance(financeMembership({ scope: branch }), "finance.treasury")).toBe(false);
    expect(
      canChangeFinance(financeMembership({ capabilities: ["finance.view"] }), "finance.treasury"),
    ).toBe(false);
  });

  it("keeps only known filters in the address", () => {
    const parsed = parseFinanceUrlSearch("rates", {
      status: "closed",
      from: "2026-12-01",
      to: "0002-01-01",
      page: "0",
      note: "privado",
    });
    expect(parsed).toEqual({ status: "all", from: "2026-12-01", to: "", page: 1 });
    expect(serializeFinanceUrlSearch("rates", parsed)).toEqual({ from: "2026-12-01" });
  });
});

describe("finance access", () => {
  it("refuses the section without finance.view and asks nothing", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas", backend, {
      membership: financeMembership({ capabilities: ["reservations.view"] }),
    });
    expect(await screen.findByText(es.routes.forbidden.description)).toBeTruthy();
    expect(backend.requests).toEqual([]);
  });

  it.each([
    [{ capabilities: ["finance.view"] }, es.finance.readOnlyNotice],
    [
      { scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null } },
      es.finance.branchNotice,
    ],
  ])("shows no action to someone who cannot use it (%#)", async (patch, notice) => {
    const backend = createFinanceBackend({ rates: [exchangeRate(), usedRate] });
    const router = open("/app/finanzas", backend, { membership: financeMembership(patch) });
    expect(await screen.findByText(notice)).toBeTruthy();
    await row(/24 dic 2026/);
    const writeNames = [rates.approve, rates.correct, rates.proposeToday, rates.proposeOther];
    for (const name of writeNames) expect(screen.queryByRole("button", { name })).toBeNull();

    await router.navigate({ to: "/app/finanzas/meses" });
    await row(/diciembre de 2026/);
    for (const name of [periods.open, periods.close, periods.requestReopening]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getAllByRole("button", { name: es.catalog.actions.history })).toHaveLength(3);
  });
});

describe("daily rate", () => {
  it("warns that today has no rate, then proposes and approves it with every decimal", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas", backend);
    const card = await today();
    expect(await within(card).findByText(rates.todayMissing)).toBeTruthy();

    await press(card, rates.proposeToday);
    const editor = await screen.findByRole("region", { name: rates.proposeHeading });
    expect(document.activeElement?.textContent).toBe(rates.proposeHeading);
    expect((within(editor).getByLabelText(rates.columns.date) as HTMLInputElement).value).toBe(
      TODAY,
    );
    const input = within(editor).getByLabelText(rates.columns.rate);
    await userEvent.type(input, "61.123456789");
    await press(editor, rates.propose);
    expect(await within(editor).findByText(rates.validation.decimals)).toBeTruthy();
    expect(backend.writes).toEqual([]);

    await userEvent.type(input, "{Backspace}");
    await press(editor, rates.propose);
    expect(
      await screen.findByText(rates.savedNotice("25 dic 2026", "RD$ 61.12345678")),
    ).toBeTruthy();
    expect(backend.writes[0].body).toMatchObject({
      expected_revision: 0,
      rate_date: TODAY,
      rate: "61.12345678",
    });
    expect(await within(card).findByText(rates.todayProposed)).toBeTruthy();
    expect(within(card).getByText("RD$ 61.12345678")).toBeTruthy();

    await press(card, rates.approve);
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(rates.approveDescription("25 dic 2026", "RD$ 61.12345678")),
    ).toBeTruthy();
    await press(dialog, rates.approve);
    const notice = await screen.findByText(rates.approvedNotice("25 dic 2026", "RD$ 61.12345678"));
    await waitFor(() => expect(notice.parentElement).toBe(document.activeElement));
    expect(await within(card).findByText(rates.statuses.approved)).toBeTruthy();
    expect(within(card).queryByText(rates.todayProposed)).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();

    await press(await row(/25 dic 2026/), es.catalog.actions.history);
    expect(await screen.findByText(rates.history.approved("RD$ 61.12345678"))).toBeTruthy();
    expect(screen.getByText(rates.history.proposed("RD$ 61.12345678"))).toBeTruthy();
  });

  it("explains that a used rate cannot change before anyone types", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas", backend);
    const used = await row(/24 dic 2026/);
    expect(within(used).queryByRole("button", { name: rates.approve })).toBeNull();
    await press(used, rates.correct);
    expect(await screen.findByText(rates.usedExplanation)).toBeTruthy();
    expect(screen.queryByLabelText(rates.columns.rate)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: es.finance.actions.close }));
    await waitFor(() => expect(document.activeElement).toBe(button(used, rates.correct)));
  });

  it("tells a rate used meanwhile from a rate changed by someone else", async () => {
    const backend = createFinanceBackend({ entries: [] });
    open("/app/finanzas", backend);
    await press(await row(/23 dic 2026/), rates.correct);
    const editor = await screen.findByRole("region", { name: /Corregir la tasa/ });
    expect(await within(editor).findByText(rates.approvalLostNotice)).toBeTruthy();
    const input = within(editor).getByLabelText(rates.columns.rate) as HTMLInputElement;
    expect(input.value).toBe("60.90000001");
    await userEvent.clear(input);
    await userEvent.type(input, "60.5");

    // Same revision: only an entry can be the reason.
    backend.beforeNextWrite(() => financeFailure(409, "conflict"));
    await press(editor, rates.saveCorrection);
    expect(await within(editor).findByText(rates.usedExplanation)).toBeTruthy();

    backend.beforeNextWrite(() => {
      const index = backend.state.rates.findIndex((rate) => rate.id === unusedRate.id);
      backend.state.rates[index] = { ...unusedRate, rate: "60.80000000", revision: 3 };
      return undefined;
    });
    await press(editor, rates.saveCorrection);
    expect(await within(editor).findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(await within(editor).findByText("RD$ 60.80000000")).toBeTruthy();
    expect(within(editor).getByText("RD$ 60.5")).toBeTruthy();

    await press(editor, es.patterns.conflict.reloadAction);
    await waitFor(() =>
      expect((screen.getByLabelText(rates.columns.rate) as HTMLInputElement).value).toBe(
        "60.80000000",
      ),
    );
  });

  it("says that a day already has a rate next to the date", async () => {
    open("/app/finanzas", createFinanceBackend());
    await row(/24 dic 2026/);
    await userEvent.click(screen.getByRole("button", { name: rates.proposeOther }));
    const editor = await screen.findByRole("region", { name: rates.proposeHeading });
    await userEvent.type(within(editor).getByLabelText(rates.columns.date), usedRate.rate_date);
    await userEvent.type(within(editor).getByLabelText(rates.columns.rate), "60");
    await press(editor, rates.propose);
    expect(await within(editor).findByText(rates.validation.dayTaken)).toBeTruthy();
    expect(within(editor).queryByText(es.patterns.conflict.title)).toBeNull();
  });

  it("retries an unconfirmed approval with the same operation id", async () => {
    const backend = createFinanceBackend({ rates: [exchangeRate(), unusedRate] });
    open("/app/finanzas", backend);
    const card = await today();
    await within(card).findByText(rates.todayProposed);
    backend.beforeNextWrite(() => "lose-reply");
    await press(card, rates.approve);
    await press(await screen.findByRole("alertdialog"), rates.approve);
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    expect((button(card, rates.approve) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    expect(
      await screen.findByText(rates.approvedNotice("25 dic 2026", "RD$ 61.12345678")),
    ).toBeTruthy();
    expect(backend.writes).toHaveLength(2);
    expect(backend.writes[1]).toEqual(backend.writes[0]);
    expect(backend.state.rates[0].revision).toBe(2);
  });

  it("refreshes and explains an approval that someone else did first", async () => {
    const backend = createFinanceBackend({ rates: [exchangeRate()] });
    open("/app/finanzas", backend);
    const card = await today();
    await within(card).findByText(rates.todayProposed);
    backend.beforeNextWrite(() => {
      backend.state.rates[0] = exchangeRate({ status: "approved", revision: 2 });
      return undefined;
    });
    await press(card, rates.approve);
    await press(await screen.findByRole("alertdialog"), rates.approve);
    expect(await screen.findByText(rates.approveConflict)).toBeTruthy();
    expect(await within(card).findByText(rates.statuses.approved)).toBeTruthy();
  });

  it("shows failures with a retry, and empty lists with and without filters", async () => {
    let failing = true;
    const backend = createFinanceBackend({ rates: [] });
    const router = open("/app/finanzas", backend, { failReads: () => failing });
    expect(await screen.findByText(rates.todayError)).toBeTruthy();
    failing = false;
    for (const retry of screen.getAllByRole("button", { name: "Reintentar" })) {
      await userEvent.click(retry);
    }
    expect(await screen.findByText(rates.emptyTitle)).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByLabelText(es.patterns.filters.statusLabel),
      "approved",
    );
    expect(await screen.findByText(es.finance.filters.emptyTitle)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(es.finance.filters.from), "2026-12-01");
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?status=approved&from=2026-12-01"),
    );
    expect(backend.requests.at(-1)?.search).toBe("?from=2026-12-01&status=approved");
  });
});

describe("accounting months", () => {
  it("opens a month and refuses one that was already opened", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas/meses", backend);
    await row(/diciembre de 2026/);
    await userEvent.click(screen.getByRole("button", { name: periods.open }));
    const editor = await screen.findByRole("region", { name: periods.openHeading });
    const month = within(editor).getByLabelText(periods.columns.month) as HTMLInputElement;
    expect(month.value).toBe("2026-12");
    await press(editor, periods.open);
    expect(await within(editor).findByText(periods.monthTaken)).toBeTruthy();

    await userEvent.clear(month);
    await userEvent.type(month, "2027-01");
    await press(editor, periods.open);
    expect(await screen.findByText(periods.openedNotice("enero de 2027"))).toBeTruthy();
    expect(await row(/enero de 2027/)).toBeTruthy();
    expect(backend.writes.at(-1)?.body).toMatchObject({ month: "2027-01", expected_revision: 0 });
  });

  it("explains the consequence before closing and keeps the month when cancelled", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas/meses", backend);
    const current = await row(/diciembre de 2026/);
    await press(current, periods.close);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(periods.closeDescription("diciembre de 2026"))).toBeTruthy();
    await press(dialog, es.patterns.dialog.defaultCancel);
    await waitFor(() => expect(document.activeElement).toBe(button(current, periods.close)));
    expect(backend.writes).toEqual([]);

    await press(current, periods.close);
    await press(await screen.findByRole("alertdialog"), periods.close);
    expect(await screen.findByText(periods.closedNotice("diciembre de 2026"))).toBeTruthy();
    await press(await row(/diciembre de 2026/), es.catalog.actions.history);
    expect(await screen.findByText(periods.history.closed)).toBeTruthy();
  });

  it("asks for a reopening with a reason and says that someone else decides", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas/meses", backend);
    const waiting = await row(/octubre de 2026/);
    expect(await within(waiting).findByText(periods.awaitingReopening)).toBeTruthy();
    expect(within(waiting).queryByRole("button", { name: periods.requestReopening })).toBeNull();

    await press(await row(/noviembre de 2026/), periods.requestReopening);
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, periods.requestReopening);
    expect(await within(dialog).findByText(periods.reasonMissing)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText(periods.reason),
      "Falta una factura{Enter}del proveedor",
    );

    backend.beforeNextWrite(() => "lose-reply");
    await press(dialog, periods.requestReopening);
    expect(await within(dialog).findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    await press(dialog, es.patterns.form.uncertainRetryOriginal);
    expect(await screen.findByText(periods.reopenedNotice("noviembre de 2026"))).toBeTruthy();
    expect(backend.writes[1]).toEqual(backend.writes[0]);
    expect(backend.writes[0].body).toMatchObject({
      expected_revision: 2,
      reason: "Falta una factura del proveedor",
    });
    await waitFor(async () =>
      expect(
        within(await row(/noviembre de 2026/)).queryByText(periods.awaitingReopening),
      ).toBeTruthy(),
    );
  });

  it("does not offer again a reopening that someone else already asked for", async () => {
    const backend = createFinanceBackend({ approvals: [] });
    open("/app/finanzas/meses", backend);
    await press(await row(/noviembre de 2026/), periods.requestReopening);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText(periods.reason), "Falta una factura");
    backend.beforeNextWrite(() => financeFailure(409, "conflict"));
    await press(dialog, periods.requestReopening);
    expect(await within(dialog).findByText(periods.reopenConflict)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: periods.requestReopening })).toBeNull();
    await press(dialog, es.finance.actions.close);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
