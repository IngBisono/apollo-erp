// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  billable,
  createFinanceBackend,
  exchangeRate,
  FINANCE_NOW,
  FORTNIGHT,
  financeFailure,
  financeMembership,
  fortnightServices,
  MAR,
  SOL,
  TODAY,
  unusedRate,
} from "../e2e/finance-fixture";
import {
  formatFortnight,
  fortnightEnd,
  fortnightOf,
  nextFortnight,
} from "../src/features/finance/finance-helpers";
import { es } from "../src/i18n/es";
import { parseFinanceUrlSearch, serializeFinanceUrlSearch } from "../src/lib/url-filters";
import { button, openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.billing;
const PATH = "/app/finanzas/por-facturar";
const approved = exchangeRate({ status: "approved", revision: 2, rate: "60.00000000" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });
const groups = () => region(copy.groups.title);
const services = () => region(copy.list.title);
const checkbox = (scope: HTMLElement, code: RegExp) =>
  within(scope).getByRole("checkbox", { name: code }) as HTMLInputElement;
const prepareSol = async () =>
  userEvent.click(
    await screen.findByRole("button", {
      name: copy.groups.prepareFor(SOL.agency_name, copy.currencies.USD),
    }),
  );
const issueButton = async () => {
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: copy.preview.issue }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  return screen.getByRole("button", { name: copy.preview.issue });
};
const confirm = async () => {
  await userEvent.click(await issueButton());
  await press(await screen.findByRole("alertdialog"), copy.preview.issue);
};

describe("fortnights", () => {
  it("splits the month on the 15th and knows its last day", () => {
    expect(fortnightOf("2026-12-15")).toBe("2026-12-01");
    expect(fortnightOf("2026-12-16")).toBe("2026-12-16");
    expect(fortnightEnd("2026-12-01")).toBe("2026-12-15");
    expect(fortnightEnd("2026-12-16")).toBe("2026-12-31");
    expect(fortnightEnd("2027-02-16")).toBe("2027-02-28");
    expect(fortnightEnd("2028-02-16")).toBe("2028-02-29");
    expect(nextFortnight("2026-12-16", 1)).toBe("2027-01-01");
    expect(nextFortnight("2027-01-01", -1)).toBe("2026-12-16");
    expect(formatFortnight("2027-02-16")).toBe("Del 16 al 28 de febrero de 2027");
  });

  it("keeps only valid filters in the address", () => {
    const search = parseFinanceUrlSearch("billing", {
      from: "2026-12-02",
      agency: SOL.agency_id,
      currency: "EUR",
      branch: "puj-01",
      status: "no_show",
    });
    expect(search).toEqual({
      status: "no_show",
      from: "",
      to: "",
      journal: "",
      page: 1,
      agency: SOL.agency_id,
      branch: "puj-01",
    });
    expect(serializeFinanceUrlSearch("billing", search)).toEqual({
      status: "no_show",
      agency: SOL.agency_id,
      branch: "puj-01",
    });
    expect(
      parseFinanceUrlSearch("rates", { agency: "direct", currency: "USD" }),
    ).not.toHaveProperty("agency");
  });
});

describe("what can be invoiced", () => {
  it("shows at a glance what can be invoiced, what cannot and why", async () => {
    const backend = createFinanceBackend();
    openFinance(PATH, backend);
    const summary = await region(copy.summaryLabel);
    expect(textOf(summary)).toContain(`${copy.situations.ready}4 servicios`);
    expect(textOf(summary)).toContain(`${copy.situations.no_show}1 servicio`);
    expect(textOf(summary)).toContain(`${copy.situations.blocked}2 servicios`);
    // The last fortnight that already ended.
    expect(backend.requests.find(({ path }) => path === "billable-services")?.search).toBe(
      `?fortnight_start=${FORTNIGHT}`,
    );

    const sol = within(await groups()).getAllByRole("row", { name: /Agencia Sol/ });
    expect(sol.map(textOf).join()).toContain("175.40 USD");
    expect(sol.map(textOf).join()).toContain("RD$ 3,500.00");
    const mar = within(await groups()).getByRole("row", { name: /Agencia Mar/ });
    expect(within(mar).queryByRole("button", { name: /Preparar/ })).toBeNull();

    const list = await services();
    expect(within(list).getByText(copy.reasons.price_pending)).toBeTruthy();
    expect(within(list).getByText(copy.reasons.cancelled)).toBeTruthy();
    expect(within(list).getByText(copy.noShow)).toBeTruthy();
    expect(within(list).queryByRole("checkbox", { name: /R-0004/ })).toBeNull();
  });

  it("filters by agency in the server and by the rest over what was read", async () => {
    const backend = createFinanceBackend();
    const router = openFinance(PATH, backend);
    await services();
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.situation), "no_show");
    await waitFor(async () => expect(within(await services()).getAllByRole("row")).toHaveLength(2));
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.situation), "all");
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.branch), "bav-02");
    expect(within(await services()).queryByText("R-0001")).toBeNull();
    expect(backend.requests.filter(({ path }) => path === "billable-services")).toHaveLength(1);

    await userEvent.selectOptions(screen.getByLabelText(copy.filters.branch), "all");
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.customer), MAR.agency_id);
    await waitFor(() =>
      expect(backend.requests.at(-1)?.search).toBe(
        `?fortnight_start=${FORTNIGHT}&agency_id=${MAR.agency_id}`,
      ),
    );
    expect(router.state.location.searchStr).toBe(`?agency=${MAR.agency_id}`);
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.customer), "direct");
    await waitFor(() => expect(backend.requests.at(-1)?.search).toContain("customer=direct"));
  });

  it("only reads without the capability to invoice", async () => {
    openFinance(PATH, createFinanceBackend(), {
      membership: financeMembership({ capabilities: ["finance.view"] }),
    });
    expect(await screen.findByText(copy.readOnlyNotice)).toBeTruthy();
    await within(await services()).findByText("R-0001");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Preparar/ })).toBeNull();
  });

  it("lets a member of one branch invoice, and does not offer other branches", async () => {
    openFinance(PATH, createFinanceBackend(), {
      membership: financeMembership({
        scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
      }),
    });
    expect(
      await screen.findByRole("button", {
        name: copy.groups.prepareFor(SOL.agency_name, copy.currencies.USD),
      }),
    ).toBeTruthy();
    expect(screen.queryByLabelText(copy.filters.branch)).toBeNull();
  });

  it("recovers from a failed page without showing a partial fortnight", async () => {
    let failing = true;
    openFinance(PATH, createFinanceBackend({ pageSize: 3 }), {
      failReads: (path, search) =>
        failing && path.endsWith("/billable-services") && search.includes("page=2"),
    });
    const list = await services();
    const retry = await within(list).findByRole("button", { name: "Reintentar" });
    expect(screen.queryByText("R-0001")).toBeNull();
    failing = false;
    await userEvent.click(retry);
    expect(await within(await services()).findByText("R-0001")).toBeTruthy();
  });
});

describe("services chosen by hand", () => {
  it("keeps the selection across the pages of a fortnight with 500 services", async () => {
    const many = Array.from({ length: 500 }, (_, index) =>
      billable(index + 1, { service_date: "2026-12-03", amount: "10.01" }),
    );
    const backend = createFinanceBackend({ services: many, rates: [approved] });
    openFinance(PATH, backend);
    await userEvent.click(checkbox(await within(await services()).findByRole("table"), /R-0001/));
    await userEvent.click(
      within(await services()).getByRole("button", { name: "Página siguiente" }),
    );
    const list = await services();
    await userEvent.click(await within(list).findByRole("checkbox", { name: /R-0026/ }));
    await press(await services(), copy.list.choosePage);
    const chosen = await region(copy.selection.label);
    expect(textOf(chosen)).toContain(copy.selection.chosen(26, SOL.agency_name, "260.26 USD"));
    await userEvent.click(
      within(await services()).getByRole("button", { name: "Página anterior" }),
    );
    await waitFor(async () => expect(checkbox(await services(), /R-0001/).checked).toBe(true));

    await press(chosen, copy.selection.prepare);
    expect(await screen.findByText("260.26 USD", { selector: "strong" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: copy.preview.back }));
    expect(textOf(await region(copy.selection.label))).toContain("26 servicios elegidos");
  });

  it("does not mix customers or currencies, nor add no-shows in bulk", async () => {
    openFinance(PATH, createFinanceBackend());
    const list = await services();
    await userEvent.click(await within(list).findByRole("checkbox", { name: /R-0007/ }));
    expect(checkbox(list, /R-0001/).disabled).toBe(true);
    expect(within(list).queryByRole("button", { name: copy.list.choosePage })).toBeNull();
    await press(await region(copy.selection.label), copy.selection.clear);
    await press(list, copy.list.choosePage);
    expect(checkbox(list, /R-0001/).checked).toBe(true);
    expect(checkbox(list, /R-0002/).checked).toBe(true);
    expect(checkbox(list, /R-0003/).checked).toBe(false);
    expect(checkbox(list, /R-0003/).disabled).toBe(false);
    expect(checkbox(list, /R-0005/).disabled).toBe(true);
  });

  it("drops from the preview the services that stopped being billable", async () => {
    const backend = createFinanceBackend({ rates: [approved] });
    openFinance(PATH, backend);
    await userEvent.click(await screen.findByRole("button", { name: copy.list.choosePage }));
    backend.state.services[1] = { ...fortnightServices[1], reason: "suspended" };
    await press(await region(copy.selection.label), copy.selection.prepare);
    expect(await screen.findByText(copy.preview.obstacles.service_not_billable)).toBeTruthy();
    expect(screen.getByText(copy.reasons.suspended)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: copy.preview.steps.dropBlocked }));
    await issueButton();
    expect(screen.queryByText(copy.preview.obstaclesTitle)).toBeNull();
  });
});

describe("preview and issue", () => {
  it("explains what prevents it and keeps the draft while it is solved", async () => {
    const backend = createFinanceBackend({ rates: [unusedRate], periods: [] });
    const router = openFinance(PATH, backend);
    await prepareSol();
    const obstacles = await region(copy.preview.obstaclesTitle);
    expect(within(obstacles).getByText(copy.preview.obstacles.rate_missing)).toBeTruthy();
    expect(within(obstacles).getByText(copy.preview.obstacles.period_not_open)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: copy.preview.issue }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      within(obstacles)
        .getByRole("link", { name: copy.preview.steps.rate_missing })
        .getAttribute("href"),
    ).toBe(`/app/finanzas?from=${TODAY}&to=${TODAY}`);

    await userEvent.click(
      within(obstacles).getByRole("link", { name: copy.preview.steps.period_not_open }),
    );
    await screen.findByText(es.finance.periods.emptyTitle);
    backend.state.rates.push(approved);
    backend.state.periods.push({ id: approved.id, month: "2026-12", status: "open", revision: 1 });
    await router.navigate({ to: PATH });
    await issueButton();
    expect(screen.queryByRole("region", { name: copy.preview.obstaclesTitle })).toBeNull();
    expect(screen.getByText("RD$ 10,524.00")).toBeTruthy();
    expect(screen.getByText("RD$ 60.00000000 por dólar")).toBeTruthy();
  });

  it("includes a no-show only when the person decides it, and issues once", async () => {
    const backend = createFinanceBackend({ rates: [approved] });
    openFinance(PATH, backend);
    await prepareSol();
    const excluded = await region(copy.preview.excluded);
    expect(within(excluded).getByText(copy.reasons.other_currency)).toBeTruthy();
    await userEvent.click(within(excluded).getByRole("button", { name: /Incluir el no-show/ }));
    expect(await screen.findByText(copy.preview.included)).toBeTruthy();
    expect(await screen.findByText("225.40 USD", { selector: "strong" })).toBeTruthy();

    backend.beforeNextWrite(() => "lose-reply");
    await userEvent.click(await issueButton());
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText(copy.preview.confirm(SOL.agency_name, "225.40 USD", "25 dic 2026")),
    ).toBeTruthy();
    await press(dialog, copy.preview.issue);
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    const locked = screen.getByRole("button", { name: copy.preview.back }) as HTMLButtonElement;
    expect(locked.disabled).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    const done = await region(copy.issued.title);
    expect(textOf(done)).toContain(
      copy.issued.text("VEN/2026/0002", SOL.agency_name, "225.40 USD"),
    );
    expect(document.activeElement?.textContent).toBe(copy.issued.title);
    expect(backend.writes[1]).toEqual(backend.writes[0]);
    expect(backend.writes[0].body).toMatchObject({
      agency_id: SOL.agency_id,
      currency: "USD",
      fortnight_start: FORTNIGHT,
      invoice_date: TODAY,
      no_show_ids: [fortnightServices[2].service_id],
      expected_revision: 0,
    });
    expect(backend.state.invoices).toHaveLength(3);

    expect(within(done).getByRole("link", { name: copy.issued.see }).getAttribute("href")).toBe(
      `/app/finanzas/facturas/${backend.state.invoices[0].id}`,
    );

    await press(done, copy.issued.more);
    await within(await services()).findByText("R-0005");
    expect(screen.queryByText("R-0001")).toBeNull();
  });

  it("says that something changed since the preview and shows it again", async () => {
    const backend = createFinanceBackend({ rates: [approved] });
    openFinance(PATH, backend);
    await prepareSol();
    await issueButton();
    backend.beforeNextWrite(() => {
      backend.state.services[0] = { ...fortnightServices[0], amount: "120.10" };
      return undefined;
    });
    await confirm();
    expect(await screen.findByText(copy.preview.conflict)).toBeTruthy();
    expect(
      await screen.findByText(copy.preview.totalChanged("175.40 USD", "195.40 USD")),
    ).toBeTruthy();
    expect(backend.state.invoices).toHaveLength(2);
    await confirm();
    expect(await region(copy.issued.title)).toBeTruthy();
  });

  it("explains a selection that no longer exists", async () => {
    const backend = createFinanceBackend();
    openFinance(PATH, backend);
    await userEvent.click(
      await within(await services()).findByRole("checkbox", { name: /R-0007/ }),
    );
    backend.state.services = [];
    await press(await region(copy.selection.label), copy.selection.prepare);
    expect(await screen.findByText(copy.preview.gone)).toBeTruthy();
    await userEvent.click(button(document.body, copy.preview.back));
    expect(await region(copy.selection.label)).toBeTruthy();
  });

  it("warns when no general term is configured without blocking issue, and rejects stale due dates", async () => {
    const backend = createFinanceBackend({ rates: [approved] });
    openFinance(PATH, backend);
    await prepareSol();
    expect(await screen.findByText(copy.preview.paymentTermMissingNotice)).toBeTruthy();
    const link = screen.getByRole("link", { name: copy.preview.paymentTermMissingLink });
    expect(link.getAttribute("href")).toBe("/app/finanzas/por-cobrar/plazos");

    await issueButton();
    backend.beforeNextWrite(() => {
      backend.state.paymentTerms = {
        revision: 1,
        default_days: 30,
        agencies: [],
        saved_at: FINANCE_NOW,
      };
      return undefined;
    });
    await confirm();
    expect(await screen.findByText(copy.preview.conflict)).toBeTruthy();
    expect(await screen.findByText("Vence el 24 ene 2027")).toBeTruthy();
    expect(backend.state.invoices).toHaveLength(2);
    await confirm();
    expect(await region(copy.issued.title)).toBeTruthy();
  });

  it("shows a refused invoice without losing the preview", async () => {
    const backend = createFinanceBackend({ rates: [approved] });
    openFinance(PATH, backend);
    await prepareSol();
    await issueButton();
    backend.beforeNextWrite(() => financeFailure(403, "access_denied", "Sin permiso."));
    await confirm();
    expect(await screen.findByText("Sin permiso.")).toBeTruthy();
    expect(await row(/R-0001/)).toBeTruthy();
  });
});
