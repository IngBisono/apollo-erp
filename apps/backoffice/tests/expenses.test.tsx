// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinanceBackend,
  FINANCE_NOW,
  type FinanceBackend,
  financeMembership,
  MANAGER_ID,
  TREASURER_ID,
} from "../e2e/finance-fixture";
import type { FinanceExpense } from "../src/api/finance-api";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.expenses;
const approvalsCopy = es.finance.approvals;
const LIST = "/app/finanzas/gastos";
const branchOnly = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});
const viewer = financeMembership({ capabilities: ["finance.view"] });

const seededExpense = (patch: Partial<FinanceExpense> = {}): FinanceExpense => ({
  id: "66666666-0000-4000-8000-000000000001",
  number: "CJD/2026/0091",
  status: "registered",
  revision: 1,
  entry_id: "44444444-0000-4000-8000-000000000091",
  branch_id: "puj-01",
  method: "cash",
  currency: "DOP",
  rate: null,
  amount: "650.00",
  expense_date: "2026-12-25",
  category: "fuel",
  description: "Tanque lleno unidad 4",
  recipient: "Carlos Chofer",
  reservation_id: null,
  reservation_code: null,
  merchant: "Estación Este",
  receipt_number: "EE-001",
  no_receipt_reason: null,
  without_receipt: false,
  registered_by_user_id: TREASURER_ID,
  registered_by_name: "Teresa Sintética",
  registered_at: "2026-12-25T13:00:00+00:00",
  void: null,
  ...patch,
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
const field = (scope: HTMLElement, label: string) => within(scope).getByLabelText(label);
const typed = (scope: HTMLElement, label: string) =>
  (field(scope, label) as HTMLInputElement).value;
const written = (backend: FinanceBackend, path: string) =>
  backend.writes.filter((write) => write.path === path);

describe("expenses", () => {
  async function openForm() {
    await userEvent.click(await screen.findByRole("button", { name: copy.register }));
    const editor = await region(copy.form.heading);
    await within(editor).findByRole("option", { name: "puj-01" });
    return editor;
  }

  it("defaults quick cash entry to today, cash, DOP and branch of a branch-scoped user", async () => {
    const backend = createFinanceBackend({ membership: branchOnly });
    openFinance(LIST, backend, { membership: branchOnly });
    const editor = await openForm();

    expect(typed(editor, copy.form.branch)).toBe("puj-01");
    expect(typed(editor, copy.form.method)).toBe("cash");
    expect(typed(editor, copy.form.currency)).toBe("DOP");
    expect(typed(editor, copy.form.date)).toBe("2026-12-25");

    await userEvent.selectOptions(field(editor, copy.form.category), "fuel");
    await userEvent.type(field(editor, copy.form.amount), "350.00");
    await userEvent.type(field(editor, copy.form.recipient), "Pedro Chofer");
    await userEvent.type(field(editor, copy.form.merchant), "Estación Central");
    await userEvent.type(field(editor, copy.form.receiptNumber), "EC-123");
    await press(editor, copy.form.submit);

    const link = await screen.findByRole("link", { name: copy.seeSaved });
    expect(document.activeElement).toBe(link.parentElement);
    expect(written(backend, "expenses")[0].body).toMatchObject({
      expected_revision: 0,
      branch_id: "puj-01",
      method: "cash",
      currency: "DOP",
      amount: "350.00",
      expense_date: "2026-12-25",
      category: "fuel",
      recipient: "Pedro Chofer",
      merchant: "Estación Central",
      receipt_number: "EC-123",
    });
  }, 15_000);

  it("requires description for category other and registers without-receipt expenses with visible text badge", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();

    await userEvent.selectOptions(field(editor, copy.form.branch), "puj-01");
    await userEvent.selectOptions(field(editor, copy.form.category), "other");
    await userEvent.type(field(editor, copy.form.amount), "125.00");
    await userEvent.type(field(editor, copy.form.recipient), "Ana Guía");
    await userEvent.selectOptions(
      field(editor, copy.form.receiptMode),
      copy.form.receiptModes.without,
    );
    await userEvent.type(field(editor, copy.form.noReceiptReason), "Puesto ambulante sin recibo");
    await press(editor, copy.form.submit);

    expect(await within(editor).findByText(copy.form.missing.description)).toBeTruthy();

    await userEvent.type(field(editor, copy.form.description), "Souvenirs urgentes");
    await userEvent.type(field(editor, copy.form.reservationCode), "R-000103");
    await press(editor, copy.form.searchReservation);
    expect(
      await within(editor).findByText(
        copy.form.reservationFound("R-000103", "Clara Directa Sintética"),
      ),
    ).toBeTruthy();

    await press(editor, copy.form.submit);
    await screen.findByRole("link", { name: copy.seeSaved });

    const createdRow = await row(/Ana Guía/);
    expect(textOf(createdRow)).toContain(copy.noReceiptBadge);
    expect(textOf(createdRow)).toContain("R-000103");
  }, 15_000);

  it("shows clear errors for cash_insufficient and expense_receipt_repeated without hiding inputs", async () => {
    const backend = createFinanceBackend({
      expenses: [seededExpense()],
    });
    openFinance(LIST, backend);
    const editor = await openForm();

    await userEvent.selectOptions(field(editor, copy.form.branch), "puj-01");
    await userEvent.selectOptions(field(editor, copy.form.category), "fuel");
    await userEvent.type(field(editor, copy.form.amount), "50000");
    await userEvent.type(field(editor, copy.form.recipient), "Pedro");
    await userEvent.type(field(editor, copy.form.merchant), "estación este");
    await userEvent.type(field(editor, copy.form.receiptNumber), "eE - 001");
    await press(editor, copy.form.submit);
    expect(await within(editor).findByText(copy.form.insufficient)).toBeTruthy();

    await userEvent.clear(field(editor, copy.form.amount));
    await userEvent.type(field(editor, copy.form.amount), "100");
    await press(editor, copy.form.submit);
    expect(await within(editor).findByText(copy.form.receiptRepeated)).toBeTruthy();
  }, 15_000);

  it("blocks submitting an unsearched reservation code and scopes reservation not-found text to branch", async () => {
    const operatorWideBackend = createFinanceBackend();
    openFinance(LIST, operatorWideBackend);
    const wideEditor = await openForm();

    await userEvent.selectOptions(field(wideEditor, copy.form.branch), "puj-01");
    await userEvent.selectOptions(field(wideEditor, copy.form.category), "fuel");
    await userEvent.type(field(wideEditor, copy.form.amount), "250.00");
    await userEvent.type(field(wideEditor, copy.form.recipient), "Mario Chofer");
    await userEvent.type(field(wideEditor, copy.form.merchant), "Estación Norte");
    await userEvent.type(field(wideEditor, copy.form.receiptNumber), "EN-44");
    await userEvent.type(field(wideEditor, copy.form.reservationCode), "R-000103");
    await press(wideEditor, copy.form.submit);

    expect(await within(wideEditor).findByText(copy.form.missing.searchReservation)).toBeTruthy();
    expect(written(operatorWideBackend, "expenses")).toHaveLength(0);

    await userEvent.clear(field(wideEditor, copy.form.reservationCode));
    await userEvent.type(field(wideEditor, copy.form.reservationCode), "R-999999");
    await press(wideEditor, copy.form.searchReservation);
    expect(await within(wideEditor).findByText(copy.form.reservationNotFound)).toBeTruthy();
    expect(within(wideEditor).queryByText(/sucursal/i, { selector: ".error" })).toBeNull();

    await userEvent.clear(field(wideEditor, copy.form.reservationCode));
    await press(wideEditor, copy.form.submit);
    await screen.findByRole("link", { name: copy.seeSaved });
    expect(written(operatorWideBackend, "expenses")[0].body.reservation_id).toBeUndefined();

    cleanup();
    const branchBackend = createFinanceBackend({ membership: branchOnly });
    openFinance(LIST, branchBackend, { membership: branchOnly });
    const branchEditor = await openForm();
    await userEvent.type(field(branchEditor, copy.form.reservationCode), "R-999999");
    await press(branchEditor, copy.form.searchReservation);
    expect(await within(branchEditor).findByText(copy.form.reservationNotFoundBranch)).toBeTruthy();
  }, 15_000);

  it("filters by without_receipt and category and hides registration for view-only users", async () => {
    const backend = createFinanceBackend({
      membership: viewer,
      expenses: [
        seededExpense(),
        seededExpense({
          id: "66666666-0000-4000-8000-000000000002",
          number: "BCD/2026/0092",
          method: "transfer",
          category: "tolls",
          description: null,
          recipient: "Luis Peaje",
          merchant: null,
          receipt_number: null,
          no_receipt_reason: "Cabina sin impresora",
          without_receipt: true,
        }),
      ],
    });
    openFinance(LIST, backend, { membership: viewer });
    await row(/Estación Este/);
    expect(screen.queryByRole("button", { name: copy.register })).toBeNull();
    expect(screen.getByText(es.finance.readOnlyNotice)).toBeTruthy();

    await userEvent.selectOptions(
      screen.getByLabelText(copy.filters.receipt),
      copy.filters.withoutReceipt,
    );
    const filteredRow = await row(/Luis Peaje/);
    expect(screen.queryByRole("row", { name: /Estación Este/ })).toBeNull();
    expect(within(filteredRow).getByText(copy.noReceiptBadge)).toBeTruthy();
  }, 15_000);

  it("requests expense void from detail and decides it in Approvals with expense details visible", async () => {
    const expense = seededExpense({
      merchant: null,
      receipt_number: null,
      no_receipt_reason: "Lavado informal",
      without_receipt: true,
      category: "vehicle_wash",
      description: "Lavado microbús 3",
    });
    const backend = createFinanceBackend({ expenses: [expense] });
    openFinance(`${LIST}/${expense.id}`, backend);

    await userEvent.click(await screen.findByRole("button", { name: copy.void.ask }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(field(dialog, es.finance.reason.label), "Se registró en otra sucursal");
    await press(dialog, copy.void.submit);
    expect(await screen.findByText(copy.void.requested)).toBeTruthy();

    // Same user sees own request in Approvals and cannot approve it.
    cleanup();
    const pendingList = backend.treasury.expenses;
    const sameUserBackend = createFinanceBackend({ expenses: pendingList });
    openFinance("/app/finanzas/aprobaciones", sameUserBackend);
    const ownApprovalRow = await row(/Anular el gasto/);
    expect(within(ownApprovalRow).getByText(approvalsCopy.ownRequest)).toBeTruthy();

    // Another approver sees expense details in the Approvals review dialog and approves it.
    cleanup();
    const reviewerBackend = createFinanceBackend({
      userId: MANAGER_ID,
      expenses: pendingList,
    });
    openFinance("/app/finanzas/aprobaciones", reviewerBackend, { userId: MANAGER_ID });
    await userEvent.click(
      await screen.findByRole("button", { name: approvalsCopy.reviewExpenseVoid }),
    );
    const reviewDialog = await screen.findByRole("alertdialog");
    expect(textOf(reviewDialog)).toContain("Lavado de vehículos");
    expect(textOf(reviewDialog)).toContain("Carlos Chofer");
    expect(textOf(reviewDialog)).toContain("Lavado informal");
    expect(textOf(reviewDialog)).toContain("Se registró en otra sucursal");
    await press(reviewDialog, approvalsCopy.actions.approved);

    expect(await screen.findByText(/Se aprobó: Anular el gasto/)).toBeTruthy();
    expect(reviewerBackend.treasury.expenses[0].status).toBe("voided");
  }, 15_000);
});
