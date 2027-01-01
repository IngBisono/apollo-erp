// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinanceBackend,
  FINANCE_NOW,
  financeMembership,
  MAR,
  SOL,
} from "../e2e/finance-fixture";
import { es } from "../src/i18n/es";
import { openFinance } from "./finance-harness";

const copy = es.finance.receivable.paymentTerms;
const TERMS_PATH = "/app/finanzas/por-cobrar/plazos";
const DEACTIVATED_AGENCY_ID = "33333333-0000-4000-8000-000000000099";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("payment terms", () => {
  it("opens from Por cobrar without adding a main finance tab and saves terms with history", async () => {
    const backend = createFinanceBackend();
    openFinance("/app/finanzas/por-cobrar", backend);
    const navLinks = within(
      await screen.findByRole("navigation", { name: es.finance.viewsLabel }),
    ).getAllByRole("link");
    expect(navLinks.some((link) => link.textContent?.includes(copy.title))).toBe(false);

    await userEvent.click(await screen.findByRole("link", { name: copy.open }));
    expect(await screen.findByRole("heading", { level: 1, name: copy.title })).toBeTruthy();
    expect(await screen.findByText(copy.notConfigured)).toBeTruthy();

    const defaultInput = screen.getByLabelText<HTMLInputElement>(copy.defaultLabel);
    await userEvent.type(defaultInput, "181");
    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    expect(await screen.findByText(copy.validation.defaultRange)).toBeTruthy();
    expect(backend.writes).toEqual([]);

    await userEvent.clear(defaultInput);
    await userEvent.type(defaultInput, "30");
    await screen.findByRole("option", { name: SOL.agency_name });
    await userEvent.selectOptions(await screen.findByLabelText(copy.agencyColumn), SOL.agency_id);
    await userEvent.type(screen.getByLabelText(copy.agencyDaysLabel), "0");
    // Trying to save with pending agency inputs warns and keeps the typed inputs without saving.
    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    expect(await screen.findByText(copy.validation.pendingAgency)).toBeTruthy();
    expect(backend.writes).toEqual([]);

    // Pressing Enter in agency days adds the agency instead of submitting the whole form.
    await userEvent.type(screen.getByLabelText(copy.agencyDaysLabel), "{Enter}");
    expect(await screen.findByText(SOL.agency_name)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    expect(await screen.findByText(copy.saved)).toBeTruthy();
    expect(backend.writes).toEqual([
      {
        method: "POST",
        path: "payment-terms",
        body: {
          operation_id: expect.any(String),
          expected_revision: 0,
          default_days: 30,
          agencies: [{ agency_id: SOL.agency_id, days: 0 }],
        },
      },
    ]);
    await waitFor(() => expect(screen.getByText(/Revisión 1/)).toBeTruthy());
    expect(screen.getByText("Plazo general: 30 días")).toBeTruthy();
    expect(screen.getByText(`${SOL.agency_name}: agregado con 0 días`)).toBeTruthy();

    // Removing the override returns the agency to the general term and records the diff.
    await userEvent.click(screen.getByRole("button", { name: copy.removeAgency(SOL.agency_name) }));
    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(backend.state.paymentTerms.agencies).toEqual([]));
    expect(backend.state.paymentTerms.revision).toBe(2);
    expect(await screen.findByText(`${SOL.agency_name}: quitado (tenía 0 días)`)).toBeTruthy();
  });

  it("refreshes the latest settings on concurrent save conflict", async () => {
    const backend = createFinanceBackend({
      paymentTerms: { revision: 1, default_days: 15, agencies: [], saved_at: FINANCE_NOW },
    });
    openFinance(TERMS_PATH, backend);
    const defaultInput = await screen.findByLabelText<HTMLInputElement>(copy.defaultLabel);
    expect(defaultInput.value).toBe("15");

    await userEvent.clear(defaultInput);
    await userEvent.type(defaultInput, "45");
    backend.beforeNextWrite(() => {
      backend.state.paymentTerms = {
        revision: 2,
        default_days: 20,
        agencies: [{ agency_id: MAR.agency_id, agency_name: MAR.agency_name, days: 10 }],
        saved_at: FINANCE_NOW,
      };
      return undefined;
    });
    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    expect(await screen.findByText(copy.conflict)).toBeTruthy();
    await waitFor(() => expect(defaultInput.value).toBe("20"));
    expect(await screen.findByText(MAR.agency_name)).toBeTruthy();
  });

  it("locks editing when only finance.view or a branch scope is held, and protects deactivated agencies", async () => {
    const branchMember = financeMembership({
      scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
    });
    openFinance(TERMS_PATH, createFinanceBackend({ membership: branchMember }), {
      membership: branchMember,
    });
    expect(await screen.findByText(es.finance.branchNotice)).toBeTruthy();
    expect((await screen.findByLabelText<HTMLInputElement>(copy.defaultLabel)).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: copy.save })).toBeNull();
    cleanup();

    const backend = createFinanceBackend({
      deactivatedAgencies: [DEACTIVATED_AGENCY_ID],
      paymentTerms: {
        revision: 1,
        default_days: 30,
        agencies: [
          {
            agency_id: DEACTIVATED_AGENCY_ID,
            agency_name: "Agencia Inactiva Sintética",
            days: 15,
          },
        ],
        saved_at: FINANCE_NOW,
      },
    });
    openFinance(TERMS_PATH, backend);
    expect(
      await screen.findByText(copy.deactivatedLabel("Agencia Inactiva Sintética")),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/Días: Agencia Inactiva Sintética/)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: copy.removeAgency("Agencia Inactiva Sintética") }),
    );
    await userEvent.click(screen.getByRole("button", { name: copy.save }));
    await waitFor(() => expect(backend.state.paymentTerms.agencies).toEqual([]));
  });
});
