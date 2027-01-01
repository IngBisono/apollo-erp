// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinanceBackend,
  dollarEntry,
  exchangeRate,
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  october,
  octoberRequest,
  pesoEntry,
  TODAY,
  unusedRate,
  usedRate,
} from "../e2e/finance-fixture";
import type { FinanceEntry } from "../src/api/finance-api";
import {
  canChangeFinance,
  describeApproval,
  describeJournal,
  formatMoney,
  MAX_PAGES_READ,
  readExchangeRate,
  readPages,
  sumAmounts,
} from "../src/features/finance/finance-helpers";
import { es } from "../src/i18n/es";
import { parseFinanceUrlSearch, serializeFinanceUrlSearch } from "../src/lib/url-filters";
import { button, openFinance as open, press, row, textOf } from "./finance-harness";

const rates = es.finance.rates;
const periods = es.finance.periods;
const approvals = es.finance.approvals;
const entries = es.finance.entries;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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

  it("never takes a partial reading for a complete one", async () => {
    const endless = vi.fn(async (page: number) => ({ data: [page], has_more: true }));
    await expect(readPages(endless)).rejects.toThrow(es.finance.errors.tooManyPages);
    expect(endless).toHaveBeenCalledTimes(MAX_PAGES_READ);
    expect(await readPages(endless, (item) => item === 2)).toEqual([1, 2]);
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
    expect(parsed).toEqual({ status: "all", from: "2026-12-01", to: "", journal: "", page: 1 });
    expect(parseFinanceUrlSearch("approvals", { journal: "sales" })).toMatchObject({
      status: "pending",
      journal: "",
    });
    expect(parseFinanceUrlSearch("entries", { journal: "sales" }).journal).toBe("sales");
    expect(serializeFinanceUrlSearch("rates", parsed)).toEqual({ from: "2026-12-01" });
  });
});

describe("ledger figures", () => {
  it("adds and separates amounts without floating point", () => {
    expect(sumAmounts(["0.10", "0.20"])).toBe("0.30");
    expect(sumAmounts([])).toBe("0.00");
    expect(sumAmounts(["99999999999.99", "99999999999.99"])).toBe("199999999999.98");
    expect(formatMoney("99999999999.99")).toBe("99,999,999,999.99");
    expect(formatMoney("-20000.00")).toBe("-20,000.00");
    expect(formatMoney("-850.10")).toBe("-850.10");
  });

  it("still reads what a newer server adds", () => {
    expect(describeJournal("payroll")).toBe("payroll");
    expect(describeApproval({ kind: "invoice_void", subject: "Factura F-10" })).toBe(
      "Factura F-10",
    );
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

  it("finds the entry that used the rate on the second page", async () => {
    const other = { ...pesoEntry, entry_date: usedRate.rate_date };
    const backend = createFinanceBackend({ entries: [other, dollarEntry], pageSize: 1 });
    open("/app/finanzas", backend);
    await press(await row(/24 dic 2026/), rates.correct);
    expect(await screen.findByText(rates.usedExplanation)).toBeTruthy();
    expect(
      backend.requests.filter(({ path }) => path === "entries").map(({ search }) => search),
    ).toEqual(["?from=2026-12-24&to=2026-12-24", "?from=2026-12-24&to=2026-12-24&page=2"]);
  });

  it("does not offer the correction until every page could be checked", async () => {
    let failing = true;
    const others = [1, 2].map((index) => ({
      ...pesoEntry,
      id: `${pesoEntry.id.slice(0, -1)}${index}`,
      entry_date: unusedRate.rate_date,
    }));
    const backend = createFinanceBackend({ entries: others, pageSize: 1 });
    // The first page answers and says there is another one, which fails.
    open("/app/finanzas", backend, {
      failReads: (path, search) =>
        failing && path.endsWith("/entries") && search.includes("page=2"),
    });
    // With one rate per page, the second one is on the next page.
    await row(/24 dic 2026/);
    await userEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    await press(await row(/23 dic 2026/), rates.correct);
    expect(await screen.findByText(rates.usageUnknown)).toBeTruthy();
    expect(screen.queryByLabelText(rates.columns.rate)).toBeNull();

    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByLabelText(rates.columns.rate)).toBeTruthy();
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

    await userEvent.click(
      await within(await row(/noviembre de 2026/)).findByRole("button", {
        name: periods.requestReopening,
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, periods.requestReopening);
    expect(await within(dialog).findByText(periods.reasonMissing)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText(es.finance.reason.label),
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

  it("reads every page of pending requests before offering a reopening", async () => {
    let failing = true;
    const other = { ...octoberRequest, id: TODAY, subject_id: TODAY, subject: "2026-01" };
    const backend = createFinanceBackend({
      periods: [october],
      approvals: [other, octoberRequest],
      pageSize: 1,
    });
    open("/app/finanzas/meses", backend, {
      failReads: (path, search) =>
        failing && path.endsWith("/approvals") && search.includes("page=2"),
    });
    const waiting = await row(/octubre de 2026/);
    expect(await screen.findByText(periods.awaitingUnknown)).toBeTruthy();
    expect(within(waiting).queryByRole("button", { name: periods.requestReopening })).toBeNull();

    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await within(waiting).findByText(periods.awaitingReopening)).toBeTruthy();
    expect(within(waiting).queryByRole("button", { name: periods.requestReopening })).toBeNull();
    expect(screen.queryByText(periods.awaitingUnknown)).toBeNull();
  });

  it("does not offer again a reopening that someone else already asked for", async () => {
    const backend = createFinanceBackend({ approvals: [] });
    open("/app/finanzas/meses", backend);
    await userEvent.click(
      await within(await row(/noviembre de 2026/)).findByRole("button", {
        name: periods.requestReopening,
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(
      within(dialog).getByLabelText(es.finance.reason.label),
      "Falta una factura",
    );
    backend.beforeNextWrite(() => financeFailure(409, "conflict"));
    await press(dialog, periods.requestReopening);
    expect(await within(dialog).findByText(periods.reopenConflict)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: periods.requestReopening })).toBeNull();
    await press(dialog, es.finance.actions.close);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("approvals", () => {
  const manager = financeMembership({ capabilities: ["finance.view", "approvals.manager"] });
  const asManager = { membership: manager, userId: MANAGER_ID };
  const decide = async (decision: "approved" | "rejected") => {
    await press(await row(/Reabrir octubre de 2026/), approvals.actions[decision]);
    return screen.findByRole("alertdialog");
  };

  it("tells whoever asked that someone else decides, without buttons", async () => {
    const backend = createFinanceBackend();
    open("/app/finanzas/aprobaciones", backend);
    const own = await row(/Reabrir octubre de 2026/);
    expect(within(own).getByText(approvals.ownRequest)).toBeTruthy();
    expect(within(own).getByText(octoberRequest.reason)).toBeTruthy();
    expect(within(own).getByText("Teresa Sintética")).toBeTruthy();
    // 19:30 UTC in Santo Domingo.
    expect(own.textContent).toMatch(/3:30/);
    expect(within(own).queryByRole("button")).toBeNull();
    expect(backend.requests[0].search).toBe("?status=pending");
  });

  it("does not offer a decision without the capability", async () => {
    open("/app/finanzas/aprobaciones", createFinanceBackend(), {
      membership: financeMembership({ capabilities: ["finance.view", "finance.treasury"] }),
      userId: MANAGER_ID,
    });
    const waiting = await row(/Reabrir octubre de 2026/);
    expect(within(waiting).getByText(approvals.waiting)).toBeTruthy();
    expect(within(waiting).queryByRole("button")).toBeNull();
    expect(screen.getByText(approvals.readOnlyNotice)).toBeTruthy();
  });

  it("approves after a confirmation that repeats who asked and why", async () => {
    const backend = createFinanceBackend(asManager);
    const router = open("/app/finanzas/aprobaciones", backend, asManager);
    const dialog = await decide("approved");
    expect(
      within(dialog).getByText(
        approvals.confirmDescription.approved("Teresa Sintética", octoberRequest.reason),
      ),
    ).toBeTruthy();
    expect(backend.writes).toEqual([]);
    await press(dialog, approvals.actions.approved);
    expect(
      await screen.findByText(approvals.decided.approved("Reabrir octubre de 2026")),
    ).toBeTruthy();
    expect(backend.writes[0].body).toMatchObject({ decision: "approved", expected_revision: 1 });
    expect(await screen.findByText(approvals.empty.pending)).toBeTruthy();
    expect(backend.state.periods.find((item) => item.id === october.id)?.status).toBe("open");

    await userEvent.click(screen.getByRole("button", { name: approvals.views.approved }));
    expect(within(await row(/Reabrir octubre/)).getByText("Marta Sintética")).toBeTruthy();
    expect(router.state.location.searchStr).toBe("?status=approved");
  });

  it("rejects and retries an unconfirmed decision with the same operation id", async () => {
    const backend = createFinanceBackend(asManager);
    open("/app/finanzas/aprobaciones", backend, asManager);
    backend.beforeNextWrite(() => "lose-reply");
    await press(await decide("rejected"), approvals.actions.rejected);
    await userEvent.click(
      await screen.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    expect(
      await screen.findByText(approvals.decided.rejected("Reabrir octubre de 2026")),
    ).toBeTruthy();
    expect(backend.writes[1]).toEqual(backend.writes[0]);
    expect(backend.state.periods.find((item) => item.id === october.id)?.status).toBe("closed");
  });

  it("explains a request whose month changed and leaves it pending", async () => {
    const backend = createFinanceBackend({
      ...asManager,
      periods: [{ ...october, status: "open", revision: 3 }],
    });
    open("/app/finanzas/aprobaciones", backend, asManager);
    await press(await decide("approved"), approvals.actions.approved);
    expect(await screen.findByText(approvals.conflict)).toBeTruthy();
    await press(await decide("rejected"), approvals.actions.rejected);
    expect(await screen.findByText(/^Se rechazó/)).toBeTruthy();
  });
});

describe("work shared by two people", () => {
  it("shows what the other person decided as soon as the screen is opened again", async () => {
    const backend = createFinanceBackend({ rates: [exchangeRate()] });
    const router = open("/app/finanzas", backend);
    expect(await within(await today()).findByText(rates.todayProposed)).toBeTruthy();
    await router.navigate({ to: "/app/finanzas/aprobaciones" });
    await row(/Reabrir octubre de 2026/);
    await router.navigate({ to: "/app/finanzas/meses" });
    expect(
      await within(await row(/octubre de 2026/)).findByText(periods.awaitingReopening),
    ).toBeTruthy();

    backend.state.rates[0] = exchangeRate({ status: "approved", revision: 2 });
    backend.state.approvals.length = 0;
    const index = backend.state.periods.findIndex(({ id }) => id === october.id);
    backend.state.periods[index] = { ...october, status: "open", revision: october.revision + 1 };

    await router.navigate({ to: "/app/finanzas/aprobaciones" });
    expect(await screen.findByText(approvals.empty.pending)).toBeTruthy();
    await router.navigate({ to: "/app/finanzas/meses" });
    const month = await row(/octubre de 2026/);
    expect(await within(month).findByText(periods.statuses.open)).toBeTruthy();
    expect(within(month).queryByText(periods.awaitingReopening)).toBeNull();
    await router.navigate({ to: "/app/finanzas" });
    expect(await within(await today()).findByText(rates.statuses.approved)).toBeTruthy();
  });
});

describe("ledger entries", () => {
  it("filters by journal and day, and opens the detail", async () => {
    const backend = createFinanceBackend();
    const router = open("/app/finanzas/asientos", backend);
    expect(textOf(await row(/VEN\/2026\/0001/))).toContain("RD$ 1,219,000.00");
    await userEvent.selectOptions(screen.getByLabelText(entries.columns.journal), "cash_dop");
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: dollarEntry.number })).toBeNull(),
    );
    expect(router.state.location.searchStr).toBe("?journal=cash_dop");
    expect(backend.requests.at(-1)?.search).toBe("?journal=cash_dop");

    await userEvent.click(await screen.findByRole("link", { name: pesoEntry.number }));
    expect(
      await screen.findByRole("heading", { name: entries.detailTitle(pesoEntry.number) }),
    ).toBeTruthy();
    expect(screen.getByText(entries.noRate)).toBeTruthy();
    expect(screen.getByRole("row", { name: /^Cuenta sin código/ })).toBeTruthy();
  });

  it("shows both sides in pesos, the amount in dollars and the exact rate", async () => {
    open(`/app/finanzas/asientos/${dollarEntry.id}`, createFinanceBackend());
    expect(await screen.findByText(entries.rateOf("RD$ 60.95000000"))).toBeTruthy();
    const credit = await row(/4101 · Ingresos por servicios/);
    expect(within(credit).getByText("RD$ 1,219,000.00").dataset.label).toBe(entries.lines.credit);
    expect(within(credit).getByText("—").dataset.label).toBe(entries.lines.debit);
    expect(within(credit).getByText("-20,000.00 USD")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Importe en USD" })).toBeTruthy();
  });

  it("explains a missing entry and the limit of a branch", async () => {
    open("/app/finanzas/asientos/44444444-0000-4000-8000-000000000099", createFinanceBackend(), {
      membership: financeMembership({
        scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
      }),
    });
    expect(await screen.findByText(entries.missingTitle)).toBeTruthy();
    expect(await screen.findByText(new RegExp(entries.branchNotice))).toBeTruthy();
  });

  it("explains missing dates before exporting and exports filtered CSV with idempotent retry", async () => {
    const saved: string[] = [];
    Object.assign(URL, { createObjectURL: () => "blob:csv", revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    try {
      const backend = createFinanceBackend();
      open("/app/finanzas/asientos", backend);
      await row(/VEN\/2026\/0001/);

      expect(
        screen.getByRole("link", { name: entries.trialBalance.open }).getAttribute("href"),
      ).toBe("/app/finanzas/asientos/balance?from=2026-12-01&to=2026-12-31");

      const exportButton = screen.getByRole("button", { name: entries.export.action });
      await userEvent.click(exportButton);
      expect(screen.getByRole("alert").textContent).toBe(entries.export.missingBoth);
      expect(backend.writes).toHaveLength(0);

      await userEvent.type(screen.getByLabelText(es.finance.filters.from), "2026-12-01");
      await userEvent.click(exportButton);
      expect(screen.getByRole("alert").textContent).toBe(entries.export.missingTo);
      expect(backend.writes).toHaveLength(0);

      await userEvent.type(screen.getByLabelText(es.finance.filters.to), "2026-12-31");
      await userEvent.selectOptions(screen.getByLabelText(entries.columns.journal), "sales");
      backend.beforeNextWrite(() => "lose-reply");
      await userEvent.click(exportButton);
      expect((await screen.findByRole("alert")).textContent).toBeTruthy();
      expect(saved).toEqual([]);

      await userEvent.click(exportButton);
      await waitFor(() => expect(saved).toEqual(["asientos-2026-12-01-2026-12-31-sales.csv"]));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(backend.writes[0].path).toBe("entries/export");
      expect(backend.writes[1].body.operation_id).toBe(backend.writes[0].body.operation_id);
      expect(backend.writes[0].body).toMatchObject({
        from: "2026-12-01",
        to: "2026-12-31",
        journal: "sales",
      });
    } finally {
      click.mockRestore();
    }
  });
});

describe("trial balance", () => {
  it("defaults to current month in Santo Domingo in the URL and renders accounts with totals", async () => {
    const backend = createFinanceBackend();
    const router = open("/app/finanzas/asientos/balance", backend);
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?from=2026-12-01&to=2026-12-31"),
    );
    expect(screen.getByText(entries.trialBalance.openingHelp)).toBeTruthy();
    expect(screen.getByText(entries.trialBalance.signHelp)).toBeTruthy();

    const receivableRow = await row(/1201 · Cuentas por cobrar/);
    expect(textOf(receivableRow)).toContain("RD$ 1,219,000.00");
    expect(textOf(receivableRow)).toContain("RD$ 850.10");
    expect(textOf(receivableRow)).toContain("RD$ 1,218,149.90");

    const incomeRow = await row(/4101 · Ingresos por servicios/);
    expect(textOf(incomeRow)).toContain("RD$ -1,219,000.00");

    const totalsRow = await row(/^Totales/);
    expect(textOf(totalsRow)).toContain("RD$ 1,219,850.10");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows opening balance from prior entries, branch notice, empty state, and unbalanced alert", async () => {
    const branchOnly = financeMembership({
      scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
    });
    open(
      "/app/finanzas/asientos/balance?from=2026-12-23&to=2026-12-31",
      createFinanceBackend({ membership: branchOnly }),
      { membership: branchOnly },
    );
    expect(await screen.findByText(new RegExp(entries.branchNotice))).toBeTruthy();
    const noCodeRow = await row(/Cuenta sin código/);
    expect(textOf(noCodeRow)).toContain("RD$ 850.10");
    expect(screen.queryByRole("row", { name: /4101/ })).toBeNull();
    cleanup();

    open("/app/finanzas/asientos/balance?from=2026-11-01&to=2026-11-30", createFinanceBackend());
    expect(await screen.findByText(entries.trialBalance.emptyTitle)).toBeTruthy();
    cleanup();

    open(
      "/app/finanzas/asientos/balance?from=2026-12-01&to=2026-12-31",
      createFinanceBackend({ balanced: false }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      entries.trialBalance.unbalancedError,
    );
  });
});

describe("income statement and balance sheet", () => {
  const statementEntries = [
    dollarEntry,
    {
      ...pesoEntry,
      id: "44444444-0000-4000-8000-000000000003",
      number: "COM/2026/0002",
      journal: "purchases",
      branch_id: "puj-01",
      entry_date: "2026-12-23",
      description: "Costo directo y gastos",
      lines: [
        {
          account: { role: "cost", code: "5101", name: "Costo de servicios" },
          label: "Traslado proveedor",
          debit: "400000.00",
          credit: "0.00",
          amount: "400000.00",
        },
        {
          account: { role: null, code: "6101", name: "Gastos administrativos" },
          label: "Papelería",
          debit: "50000.00",
          credit: "0.00",
          amount: "50000.00",
        },
        {
          account: { role: "exchange_difference", code: "7101", name: "Diferencia de cambio" },
          label: "Pérdida cambiaria",
          debit: "10000.00",
          credit: "0.00",
          amount: "10000.00",
        },
        {
          account: { role: "payable", code: "2101", name: "Cuentas por pagar" },
          label: "Proveedor",
          debit: "0.00",
          credit: "460000.00",
          amount: "-460000.00",
        },
      ],
    },
  ];
  const accountTypes = { "6101": "expense" };

  it("defaults income statement to Jan 1..today in Santo Domingo, switches reports without going back, and renders sections", async () => {
    const backend = createFinanceBackend({ entries: statementEntries, accountTypes });
    const router = open("/app/finanzas/asientos", backend);
    await row(/VEN\/2026\/0001/);

    expect(
      screen.getByRole("link", { name: entries.incomeStatement.open }).getAttribute("href"),
    ).toBe("/app/finanzas/asientos/resultados?from=2026-01-01&to=2026-12-25");
    expect(screen.getByRole("link", { name: entries.balanceSheet.open }).getAttribute("href")).toBe(
      "/app/finanzas/asientos/balance-general?as_of=2026-12-25",
    );

    await userEvent.click(screen.getByRole("link", { name: entries.incomeStatement.open }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/app/finanzas/asientos/resultados"),
    );
    expect(router.state.location.searchStr).toBe("?from=2026-01-01&to=2026-12-25");
    expect(await screen.findByText(/4101 · Ingresos por servicios/)).toBeTruthy();
    expect(
      textOf(screen.getByRole("region", { name: entries.incomeStatement.sections.grossProfit })),
    ).toContain("RD$ 819,000.00");
    expect(textOf(await row(/7101 · Diferencia de cambio/))).toContain("RD$ -10,000.00");
    expect(
      textOf(screen.getByRole("region", { name: entries.incomeStatement.sections.netIncome })),
    ).toContain("RD$ 759,000.00");

    // Switch directly to Balance Sheet without returning to Asientos.
    await userEvent.click(
      within(screen.getByRole("navigation", { name: entries.reports.navLabel })).getByRole("link", {
        name: entries.balanceSheet.open,
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/app/finanzas/asientos/balance-general"),
    );
    expect(router.state.location.searchStr).toBe("?as_of=2026-12-25");
    expect(await screen.findByText(/1201 · Cuentas por cobrar/)).toBeTruthy();
    expect(screen.getByText(entries.balanceSheet.accumulatedHelp)).toBeTruthy();
    const accRow = await row(/Resultado acumulado/);
    expect(textOf(accRow)).toContain(entries.balanceSheet.calculatedTag);
    expect(textOf(accRow)).toContain("RD$ 759,000.00");
    expect(
      textOf(
        screen.getByRole("region", { name: entries.balanceSheet.sections.liabilitiesAndEquity }),
      ),
    ).toContain("RD$ 1,219,000.00");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows empty state, branch notice, and unbalanced alert on balance sheet", async () => {
    open(
      "/app/finanzas/asientos/resultados?from=2026-11-01&to=2026-11-30",
      createFinanceBackend({ entries: statementEntries, accountTypes }),
    );
    expect(await screen.findByText(entries.incomeStatement.emptyTitle)).toBeTruthy();
    cleanup();

    const branchOnly = financeMembership({
      scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
    });
    open(
      "/app/finanzas/asientos/balance-general?as_of=2026-12-25",
      createFinanceBackend({ membership: branchOnly, entries: statementEntries, accountTypes }),
      { membership: branchOnly },
    );
    expect(await screen.findByText(/2101 · Cuentas por pagar/)).toBeTruthy();
    expect(screen.getByText(new RegExp(entries.branchNotice))).toBeTruthy();
    expect(screen.queryByText(/1201 · Cuentas por cobrar/)).toBeNull();
    cleanup();

    open(
      "/app/finanzas/asientos/balance-general?as_of=2026-12-25",
      createFinanceBackend({ entries: statementEntries, accountTypes, balanced: false }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      entries.balanceSheet.unbalancedError,
    );
  });

  it("renders accounting cash flow with summary, reasons, transfers, USD/DOP boxes, branch filter, and unbalanced alert", async () => {
    const cashFlowEntries: FinanceEntry[] = [
      {
        ...pesoEntry,
        id: "77777777-0000-4000-8000-000000000001",
        number: "CJD/2026/0001",
        journal: "cash_dop",
        branch_id: "puj-01",
        entry_date: "2026-11-15",
        description: "Cobro en caja DOP noviembre",
        lines: [
          {
            account: { role: "cash_dop", code: "1101-PUJ-01", name: "Caja DOP · puj-01" },
            label: "Efectivo",
            debit: "1000.00",
            credit: "0.00",
            amount: "1000.00",
          },
          {
            account: { role: "customer_advances", code: "2102", name: "Anticipos de clientes" },
            label: "Cliente",
            debit: "0.00",
            credit: "1000.00",
            amount: "-1000.00",
          },
        ],
      },
      {
        ...pesoEntry,
        id: "77777777-0000-4000-8000-000000000002",
        number: "CJU/2026/0001",
        journal: "cash_usd",
        branch_id: "puj-01",
        entry_date: "2026-12-05",
        currency: "USD",
        rate_id: usedRate.id,
        rate: "60.00000000",
        description: "Cobro USD en caja",
        lines: [
          {
            account: { role: "cash_usd", code: "1102-PUJ-01", name: "Caja USD · puj-01" },
            label: "Efectivo USD",
            debit: "6000.00",
            credit: "0.00",
            amount: "100.00",
          },
          {
            account: { role: "customer_advances", code: "2102", name: "Anticipos de clientes" },
            label: "Cliente USD",
            debit: "0.00",
            credit: "6000.00",
            amount: "-100.00",
          },
        ],
      },
      {
        ...pesoEntry,
        id: "77777777-0000-4000-8000-000000000003",
        number: "CJD/2026/0002",
        journal: "cash_dop",
        branch_id: "puj-01",
        entry_date: "2026-12-10",
        description: "Depósito de caja a banco",
        lines: [
          {
            account: { role: "bank_dop", code: "1111-PUJ-01", name: "Banco DOP · puj-01" },
            label: "Volante 1",
            debit: "400.00",
            credit: "0.00",
            amount: "400.00",
          },
          {
            account: { role: "cash_dop", code: "1101-PUJ-01", name: "Caja DOP · puj-01" },
            label: "Volante 1",
            debit: "0.00",
            credit: "400.00",
            amount: "-400.00",
          },
        ],
      },
      {
        ...pesoEntry,
        id: "77777777-0000-4000-8000-000000000004",
        number: "DIA/2026/0009",
        journal: "general",
        branch_id: "sdq-01",
        entry_date: "2026-12-12",
        description: "Gasto administrativo",
        lines: [
          {
            account: { role: null, code: "6101", name: "Gastos administrativos" },
            label: "Papelería",
            debit: "250.00",
            credit: "0.00",
            amount: "250.00",
          },
          {
            account: { role: "cash_dop", code: "1101-SDQ-01", name: "Caja DOP · sdq-01" },
            label: "Pago en caja",
            debit: "0.00",
            credit: "250.00",
            amount: "-250.00",
          },
        ],
      },
    ];

    const router = open(
      "/app/finanzas/asientos/flujo-efectivo?from=2026-12-01&to=2026-12-25",
      createFinanceBackend({ entries: cashFlowEntries, accountTypes: { "6101": "expense" } }),
    );
    expect(await screen.findByText(entries.cashFlow.summary.title)).toBeTruthy();
    const summaryRegion = screen.getByRole("region", { name: entries.cashFlow.summary.title });
    expect(textOf(summaryRegion)).toContain("RD$ 1,000.00");
    expect(textOf(summaryRegion)).toContain("RD$ 6,000.00");
    expect(textOf(summaryRegion)).toContain("RD$ 250.00");
    expect(textOf(summaryRegion)).toContain("RD$ 6,750.00");
    expect(textOf(await row(/Cobros de clientes/))).toContain("RD$ 6,000.00");
    expect(textOf(await row(/Gastos/))).toContain("RD$ 250.00");
    expect(textOf(await row(/Caja en dólares de la sucursal puj-01/))).toMatch(/100\.00\s+USD/);
    expect(textOf(await row(/Banco en pesos de la sucursal puj-01/))).toContain("RD$ 400.00");

    // Filter by branch_id and verify URL + filtered data.
    await userEvent.selectOptions(screen.getByLabelText(entries.cashFlow.branchLabel), "puj-01");
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe(
        "?from=2026-12-01&to=2026-12-25&branch_id=puj-01",
      ),
    );
    await waitFor(() => expect(screen.queryByText(/sdq-01/)).toBeNull());
    cleanup();

    open(
      "/app/finanzas/asientos/flujo-efectivo?from=2020-01-01&to=2020-12-31",
      createFinanceBackend({ entries: cashFlowEntries, accountTypes: { "6101": "expense" } }),
    );
    expect(await screen.findByText(entries.cashFlow.emptyTitle)).toBeTruthy();
    cleanup();

    open(
      "/app/finanzas/asientos/flujo-efectivo?from=2026-12-01&to=2026-12-25",
      createFinanceBackend({
        entries: cashFlowEntries,
        accountTypes: { "6101": "expense" },
        balanced: false,
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(entries.cashFlow.unbalancedError);
  });
});
