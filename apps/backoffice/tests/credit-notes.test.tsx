// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agencyInvoice,
  createFinanceBackend,
  creditRequest,
  december,
  directInvoice,
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  november,
} from "../e2e/finance-fixture";
import { es } from "../src/i18n/es";
import { button, openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.credits;
const request = copy.request;
const approvals = es.finance.approvals;
const NOTES = "/app/finanzas/notas";
const INVOICE = `/app/finanzas/facturas/${agencyInvoice.id}`;
const [first, second] = agencyInvoice.lines;
const partial = creditRequest(agencyInvoice, [first.service_id]);
const issued = creditRequest(agencyInvoice, [first.service_id], {
  status: "issued",
  number: "NCR/2026/0001",
  entry_id: "cccccccc-0000-4000-8000-000000000001",
  note_date: "2026-12-25",
  approval_revision: 2,
  decided_by_user_id: MANAGER_ID,
  decided_by_name: "Marta Sintética",
  decided_at: "2026-12-25T13:45:00+00:00",
});
const branchOnly = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });
const box = async (code: RegExp) =>
  within(await region(es.finance.invoices.services)).findByRole<HTMLInputElement>("checkbox", {
    name: code,
  });
const isDisabled = (element: HTMLElement) => (element as HTMLButtonElement).disabled;
const reasonOf = (dialog: HTMLElement) =>
  within(dialog).getByLabelText<HTMLTextAreaElement>(es.finance.reason.label);

describe("the PDF of a credit note", () => {
  const saved: string[] = [];
  const download = es.finance.invoices.download;
  const open = (note: typeof issued, backend = createFinanceBackend({ notes: [note] })) => {
    openFinance(`${NOTES}/${note.id}`, backend, {
      membership: financeMembership({ capabilities: ["finance.view"] }),
    });
    return backend;
  };
  beforeEach(() => {
    saved.length = 0;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    // jsdom has neither of them.
    Object.assign(URL, { createObjectURL: () => "blob:note", revokeObjectURL: () => {} });
  });
  afterEach(() => vi.restoreAllMocks());

  it("saves an approved note for whoever can see it", async () => {
    const backend = open(issued);
    await userEvent.click(await screen.findByRole("button", { name: download }));
    await waitFor(() => expect(saved).toEqual(["nota-de-credito-NCR-2026-0001.pdf"]));
    expect(backend.writes).toEqual([
      {
        method: "POST",
        path: `credit-notes/${issued.id}/pdf`,
        body: { operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/) },
      },
    ]);
  });

  it("says that it failed and retries the same download", async () => {
    const backend = open(issued);
    backend.beforeNextWrite(() => "lose-reply");
    const action = await screen.findByRole("button", { name: download });
    await userEvent.click(action);
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    await userEvent.click(action);
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
    const [first, second] = backend.writes.map((write) => write.body.operation_id);
    expect(second).toBe(first);
  });

  it.each(["pending", "rejected"] as const)("does not offer it when it is %s", async (status) => {
    open({ ...partial, status });
    expect(await region(copy.summary)).toBeTruthy();
    expect(screen.queryByRole("button", { name: download })).toBeNull();
  });
});

describe("asking for a credit note", () => {
  it("offers the PDF next to crediting and voiding", async () => {
    openFinance(INVOICE, createFinanceBackend());
    const actions = await region(request.title);
    expect(screen.getByRole("button", { name: es.finance.invoices.download })).toBeTruthy();
    expect(await box(new RegExp(first.reservation_code))).toBeTruthy();
    expect(within(actions).getByRole("button", { name: request.void })).toBeTruthy();
  });

  it("shows what is credited and what stays, demands a reason and sends the chosen services", async () => {
    const backend = createFinanceBackend();
    const router = openFinance(INVOICE, backend);
    const section = await region(request.title);
    expect(isDisabled(button(section, request.credit))).toBe(true);
    await userEvent.click(await box(/R-101/));
    expect(textOf(section)).toContain(request.chosen(1, "12,000.00 USD"));
    await press(section, request.credit);

    const dialog = await screen.findByRole("alertdialog");
    expect(document.activeElement).toBe(reasonOf(dialog));
    expect(textOf(dialog)).toContain(request.description);
    expect(textOf(dialog)).toContain("12,000.00 USD (1 servicio)R-101, Titular Sintético");
    expect(textOf(dialog)).toContain(`${request.kept}8,000.00 USD (1 servicio)`);
    await press(dialog, request.submitCredit);
    expect(await within(dialog).findByText(request.reasonMissing)).toBeTruthy();
    expect(backend.writes).toEqual([]);

    await userEvent.type(reasonOf(dialog), "No se prestó{Enter}el servicio");
    await press(dialog, request.submitCredit);
    expect(
      await screen.findByRole("heading", { name: copy.creditRequest(agencyInvoice.number) }),
    ).toBeTruthy();
    expect(backend.writes).toHaveLength(1);
    expect(backend.writes[0]).toMatchObject({
      method: "POST",
      path: "credit-notes",
      body: {
        expected_revision: 0,
        invoice_id: agencyInvoice.id,
        service_ids: [first.service_id],
        reason: "No se prestó el servicio",
      },
    });
    expect(router.state.location.pathname).toBe(`${NOTES}/${backend.writes[0].body.operation_id}`);
    // Whoever asked never decides, and is told so instead of being offered a button that fails.
    const decision = await region(copy.decisionTitle);
    expect(within(decision).getByText(approvals.ownRequest)).toBeTruthy();
    expect(within(decision).queryByRole("button")).toBeNull();
  });

  it("voids what is left naming every service, and gives the focus back when it is closed", async () => {
    const backend = createFinanceBackend();
    openFinance(INVOICE, backend);
    const section = await region(request.title);
    await press(section, request.void);
    let dialog = await screen.findByRole("alertdialog", {
      name: request.voidTitle(agencyInvoice.number),
    });
    expect(textOf(dialog)).toContain(request.keptNothing);
    await press(dialog, es.catalog.actions.cancelForm);
    await waitFor(() => expect(document.activeElement).toBe(button(section, request.void)));

    await press(section, request.void);
    dialog = await screen.findByRole("alertdialog");
    await userEvent.type(reasonOf(dialog), "Factura duplicada");
    await press(dialog, request.submitVoid);
    await screen.findByRole("heading", { name: copy.voidRequest(agencyInvoice.number) });
    expect(backend.writes[0].body.service_ids).toEqual([first.service_id, second.service_id]);
    expect(screen.getByText(copy.effects.void)).toBeTruthy();
  });

  it("does not offer again what another note credited or waits for a decision", async () => {
    const backend = createFinanceBackend({ notes: [partial] });
    openFinance(INVOICE, backend);
    const section = await region(request.title);
    expect(within(section).getByText(request.waitingHint)).toBeTruthy();
    expect(isDisabled(button(section, request.void))).toBe(true);
    const line = await row(/^—.*R-101/);
    expect(within(line).queryByRole("checkbox")).toBeNull();
    expect(within(line).getByRole("link", { name: request.waitingLine }).getAttribute("href")).toBe(
      `${NOTES}/${partial.id}`,
    );
    cleanup();

    openFinance(INVOICE, createFinanceBackend({ notes: [issued] }));
    const left = await region(request.title);
    expect(within(left).queryByText(request.waitingHint)).toBeNull();
    expect(await screen.findByText(request.creditedWith("NCR/2026/0001"))).toBeTruthy();
    // What is left can still be voided, and only that.
    await press(left, request.void);
    expect(textOf(await screen.findByRole("alertdialog"))).toContain("8,000.00 USD (1 servicio)");
    cleanup();

    const all = creditRequest(agencyInvoice, [first.service_id, second.service_id]);
    openFinance(INVOICE, createFinanceBackend({ notes: [{ ...issued, lines: all.lines }] }));
    expect(await screen.findByText(request.nothingLeft)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("arrives from the changes after invoicing with the service chosen", async () => {
    openFinance("/app/finanzas/facturas/cambios", createFinanceBackend());
    await userEvent.click(
      await screen.findByRole("link", {
        name: es.finance.exceptions.creditOne("R-102", agencyInvoice.number),
      }),
    );
    expect((await box(/R-102/)).checked).toBe(true);
    expect((await box(/R-101/)).checked).toBe(false);
    expect(isDisabled(button(await region(request.title), request.credit))).toBe(false);
  });

  it("explains that somebody credited it first, and repeats a lost answer with the same id", async () => {
    const backend = createFinanceBackend();
    openFinance(INVOICE, backend);
    await userEvent.click(await box(/R-101/));
    await press(await region(request.title), request.credit);
    let dialog = await screen.findByRole("alertdialog");
    await userEvent.type(reasonOf(dialog), "No se prestó");
    backend.beforeNextWrite(() => {
      backend.state.notes.push(issued);
      return undefined;
    });
    await press(dialog, request.submitCredit);
    expect(await within(dialog).findByText(request.conflict)).toBeTruthy();
    // What was asked stays as it was seen, although the invoice behind already changed.
    expect(textOf(dialog)).toContain(`${request.kept}8,000.00 USD`);
    await press(dialog, es.finance.actions.close);
    expect(await screen.findByText(request.creditedWith("NCR/2026/0001"))).toBeTruthy();

    await press(await region(request.title), request.void);
    dialog = await screen.findByRole("alertdialog");
    await userEvent.type(reasonOf(dialog), "Lo que queda tampoco");
    backend.beforeNextWrite(() => "lose-reply");
    await press(dialog, request.submitVoid);
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: es.patterns.form.uncertainRetryOriginal,
      }),
    );
    await screen.findByRole("heading", { name: copy.voidRequest(agencyInvoice.number) });
    expect(backend.writes[2]).toEqual(backend.writes[1]);
    expect(backend.state.notes).toHaveLength(2);
  });

  it("asks only for whoever may, and only once it knows what is credited", async () => {
    const reader = financeMembership({ capabilities: ["finance.view"] });
    openFinance(INVOICE, createFinanceBackend({ notes: [issued] }), { membership: reader });
    expect(await screen.findByText(request.creditedWith("NCR/2026/0001"))).toBeTruthy();
    expect(screen.queryByRole("region", { name: request.title })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    cleanup();

    let failing = true;
    openFinance(INVOICE, createFinanceBackend(), {
      failReads: (path) => failing && path.endsWith("/credit-notes"),
    });
    expect(await screen.findByText(request.unknown)).toBeTruthy();
    expect(screen.queryByRole("region", { name: request.title })).toBeNull();
    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await region(request.title)).toBeTruthy();
  });
});

describe("credit notes and their decision", () => {
  const manager = financeMembership({ capabilities: ["finance.view", "approvals.manager"] });
  const asManager = { membership: manager, userId: MANAGER_ID };

  it("lists notes and requests by status, with their invoice", async () => {
    const other = creditRequest(directInvoice, [directInvoice.lines[0].service_id], {
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      status: "rejected",
    });
    const backend = createFinanceBackend({ notes: [issued, other] });
    const router = openFinance(NOTES, backend);
    const note = await row(/NCR\/2026\/0001/);
    expect(textOf(note)).toContain(copy.statuses.issued);
    expect(textOf(note)).toContain("12,000.00 USD");
    expect(
      within(note).getByRole("link", { name: agencyInvoice.number }).getAttribute("href"),
    ).toBe(INVOICE);
    expect(textOf(await row(/VEN\/2026\/0000/))).toContain(copy.statuses.rejected);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: es.patterns.filters.statusLabel }),
      "rejected",
    );
    await waitFor(() => expect(router.state.location.searchStr).toBe("?status=rejected"));
    await waitFor(() => expect(screen.queryByText(/NCR\/2026\/0001/)).toBeNull());
  });

  it("is only approved from the whole note, by another person", async () => {
    const backend = createFinanceBackend({ notes: [partial], ...asManager });
    openFinance("/app/finanzas/aprobaciones", backend, asManager);
    const waiting = await row(/Nota de crédito de la factura VEN\/2026\/0001/);
    expect(within(waiting).queryByRole("button")).toBeNull();
    await userEvent.click(within(waiting).getByRole("link", { name: /^Revisar y decidir/ }));

    const summary = await region(copy.summary);
    expect(textOf(summary)).toContain(partial.reason);
    expect(textOf(summary)).toContain("60.95000000 por dólar, la misma de la factura");
    expect(textOf(await row(/R-101/))).toContain("12,000.00 USD");
    expect(screen.queryByText("R-102")).toBeNull();
    const decision = await region(copy.decisionTitle);
    expect(within(decision).getByText(copy.rateHelp)).toBeTruthy();
    await press(decision, approvals.actions.approved);
    await press(await screen.findByRole("alertdialog"), approvals.actions.approved);

    expect(
      await screen.findByRole("heading", { name: copy.numbered("NCR/2026/0001") }),
    ).toBeTruthy();
    expect(backend.writes[0]).toMatchObject({
      path: `approvals/${partial.approval_id}/decision`,
      body: { expected_revision: 1, decision: "approved" },
    });
    const done = await region(copy.summary);
    expect(within(done).getByRole("link", { name: "NCR/2026/0001" }).getAttribute("href")).toMatch(
      /^\/app\/finanzas\/asientos\//,
    );
    expect(
      within(done).getByRole("link", { name: copy.seeBilling }).getAttribute("href"),
    ).toContain("from=2026-11-16");
    expect(screen.queryByRole("region", { name: copy.decisionTitle })).toBeNull();
  });

  it("can be rejected, and then nothing changed", async () => {
    const backend = createFinanceBackend({ notes: [partial], ...asManager });
    openFinance(`${NOTES}/${partial.id}`, backend, asManager);
    await press(await region(copy.decisionTitle), approvals.actions.rejected);
    await press(await screen.findByRole("alertdialog"), approvals.actions.rejected);
    expect(await screen.findByText(copy.rejectedHelp)).toBeTruthy();
    expect(backend.state.entries).toHaveLength(2);
  });

  it("says why it cannot be approved now and still lets it be rejected", async () => {
    const closed = { ...december, status: "closed" as const };
    openFinance(
      `${NOTES}/${partial.id}`,
      createFinanceBackend({ notes: [partial], periods: [closed, november], ...asManager }),
      asManager,
    );
    const decision = await region(copy.decisionTitle);
    expect(within(decision).getByText(copy.obstacles.period_not_open)).toBeTruthy();
    expect(within(decision).getByRole("link").getAttribute("href")).toBe("/app/finanzas/meses");
    expect(isDisabled(button(decision, approvals.actions.approved))).toBe(true);
    expect(isDisabled(button(decision, approvals.actions.rejected))).toBe(false);
  });

  it("shows what changed when the month closed while it was being decided", async () => {
    const backend = createFinanceBackend({ notes: [partial], ...asManager });
    openFinance(`${NOTES}/${partial.id}`, backend, asManager);
    await press(await region(copy.decisionTitle), approvals.actions.approved);
    backend.beforeNextWrite(() => {
      backend.state.periods.shift();
      return financeFailure(409, "conflict");
    });
    await press(await screen.findByRole("alertdialog"), approvals.actions.approved);
    expect(await screen.findByText(copy.decisionConflict)).toBeTruthy();
    expect(await screen.findByText(copy.obstacles.period_not_open)).toBeTruthy();
  });

  it("lets a person of one branch ask but not decide, and explains a note that is not theirs", async () => {
    const asked = { ...partial, requested_by_user_id: MANAGER_ID };
    const router = openFinance(`${NOTES}/${partial.id}`, createFinanceBackend({ notes: [asked] }), {
      membership: branchOnly,
    });
    const decision = await region(copy.decisionTitle);
    expect(within(decision).getByText(approvals.waiting)).toBeTruthy();
    expect(within(decision).queryByRole("button")).toBeNull();
    await router.navigate({ to: INVOICE });
    expect(await region(request.title)).toBeTruthy();
    await router.navigate({ to: `${NOTES}/88888888-0000-4000-8000-000000000009` });
    expect(await screen.findByText(copy.missingTitle)).toBeTruthy();
    await router.navigate({ to: NOTES });
    expect(await screen.findByText(copy.branchNotice, { exact: false })).toBeTruthy();
  });
});
