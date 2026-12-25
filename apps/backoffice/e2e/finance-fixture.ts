import type {
  FinanceApprovalListItem,
  FinanceEntry,
  FinanceExchangeRate,
  FinanceExchangeRateChange,
  FinancePeriod,
  FinancePeriodChange,
} from "../src/api/finance-api";
import type { Membership } from "../src/api/identity-response";

/** Synthetic finance server shared by the unit and browser suites. No real data. */
export const FINANCE_NOW = "2026-12-25T14:00:00Z";
export const TODAY = "2026-12-25";
export const TREASURER_ID = 7;
export const MANAGER_ID = 9;

const uuid = (prefix: string, index: number) =>
  `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;

export function financeMembership(patch: Partial<Membership> = {}): Membership {
  return {
    id: "72345678-1234-4234-8234-123456789abc",
    profile: "finance",
    label: "Finanzas",
    package_version: 1,
    revision: 3,
    additional_package: null,
    capabilities: ["finance.view", "finance.treasury", "finance.refund"],
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
    ...patch,
  };
}

export const exchangeRate = (patch: Partial<FinanceExchangeRate> = {}): FinanceExchangeRate => ({
  id: uuid("11111111", 1),
  rate_date: TODAY,
  currency: "USD",
  rate: "61.12345678",
  status: "proposed",
  revision: 1,
  ...patch,
});

export const usedRate = exchangeRate({
  id: uuid("11111111", 2),
  rate_date: "2026-12-24",
  rate: "60.95000000",
  status: "approved",
  revision: 2,
});
export const unusedRate = exchangeRate({
  id: uuid("11111111", 3),
  rate_date: "2026-12-23",
  rate: "60.90000001",
  status: "approved",
  revision: 2,
});

export const december: FinancePeriod = {
  id: uuid("22222222", 1),
  month: "2026-12",
  status: "open",
  revision: 1,
};
export const november: FinancePeriod = {
  id: uuid("22222222", 2),
  month: "2026-11",
  status: "closed",
  revision: 2,
};
export const october: FinancePeriod = {
  id: uuid("22222222", 3),
  month: "2026-10",
  status: "closed",
  revision: 2,
};

export const octoberRequest: FinanceApprovalListItem = {
  id: uuid("33333333", 1),
  kind: "period_reopening",
  subject_id: october.id,
  subject_revision: october.revision,
  subject: october.month,
  reason: "Falta registrar la factura del proveedor de lanchas",
  status: "pending",
  requested_by_user_id: TREASURER_ID,
  requested_by_name: "Teresa Sintética",
  requested_at: "2026-12-24T19:30:00+00:00",
  decided_by_user_id: null,
  decided_by_name: null,
  decided_at: null,
  revision: 1,
};

export const dollarEntry: FinanceEntry = {
  id: uuid("44444444", 1),
  number: "VEN/2026/0001",
  journal: "sales",
  branch_id: null,
  entry_date: usedRate.rate_date,
  currency: "USD",
  rate_id: usedRate.id,
  rate: usedRate.rate,
  description: "Traslado aeropuerto, agencia sintética",
  lines: [
    {
      account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
      label: "Traslado aeropuerto",
      debit: "1219000.00",
      credit: "0.00",
      amount: "20000.00",
    },
    {
      account: { role: "income", code: "4101", name: "Ingresos por servicios" },
      label: "Traslado aeropuerto",
      debit: "0.00",
      credit: "1219000.00",
      amount: "-20000.00",
    },
  ],
};

export const pesoEntry: FinanceEntry = {
  id: uuid("44444444", 2),
  number: "CJD/2026/0007",
  journal: "cash_dop",
  branch_id: "puj-01",
  entry_date: "2026-12-22",
  currency: "DOP",
  rate_id: null,
  rate: null,
  description: "Cobro en caja",
  lines: [
    {
      account: { role: null, code: null, name: "Cuenta sin código" },
      label: "Cobro",
      debit: "850.10",
      credit: "0.00",
      amount: "850.10",
    },
    {
      account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
      label: "Cobro",
      debit: "0.00",
      credit: "850.10",
      amount: "-850.10",
    },
  ],
};

type Reply = { status: number; body: unknown };
type Write = { method: string; path: string; body: Record<string, unknown> };

const reply = (body: unknown, status = 200): Reply => ({ status, body });
const failure = (status: number, code: string, message = "No se pudo completar la operación.") =>
  reply({ error: { code, message } }, status);
const conflict = () => failure(409, "conflict", "La operación entra en conflicto.");

export function createFinanceBackend({
  membership = financeMembership(),
  userId = TREASURER_ID,
  rates = [usedRate, unusedRate],
  periods = [december, november, october],
  approvals = [octoberRequest],
  entries = [dollarEntry, pesoEntry],
  pageSize = 25,
}: {
  membership?: Membership;
  userId?: number;
  rates?: FinanceExchangeRate[];
  periods?: FinancePeriod[];
  approvals?: FinanceApprovalListItem[];
  entries?: FinanceEntry[];
  pageSize?: number;
} = {}) {
  const state = {
    rates: [...rates],
    periods: [...periods],
    approvals: [...approvals],
    entries: [...entries],
  };
  const history = {
    rates: [] as FinanceExchangeRateChange[],
    periods: [] as FinancePeriodChange[],
  };
  const applied = new Map<string, { fingerprint: string; result: unknown }>();
  const requests: { method: string; path: string; search: string }[] = [];
  const writes: Write[] = [];
  /** Runs before the write is handled: another person acting, or a failure. */
  const interceptors: ((write: Write) => Reply | "lose-reply" | undefined)[] = [];
  const actor = { actor_user_id: userId, actor_name: "Teresa Sintética" };
  const occurred_at = "2026-12-25T14:00:00+00:00";

  function page<T>(url: URL, items: readonly T[]) {
    const number = Number(url.searchParams.get("page") ?? 1);
    const start = (number - 1) * pageSize;
    return reply({
      data: items.slice(start, start + pageSize),
      page: number,
      has_more: items.length > start + pageSize,
    });
  }
  const between = (url: URL, day: string) =>
    day >= (url.searchParams.get("from") ?? "") && day <= (url.searchParams.get("to") ?? "9999");
  const withStatus = (url: URL, status: string) =>
    [null, status].includes(url.searchParams.get("status"));
  const replace = <T extends { id: string }>(items: T[], next: NoInfer<T>): T => {
    items[items.findIndex((item) => item.id === next.id)] = next;
    return next;
  };

  function read(path: string, url: URL): Reply {
    const [resource, id, action] = path.split("/");
    if (resource === "exchange-rates") {
      if (action === "history") {
        return page(
          url,
          history.rates.filter((change) => change.after.id === id),
        );
      }
      if (id) {
        const rate = state.rates.find((item) => item.id === id);
        return rate ? reply({ data: rate }) : failure(404, "not_found");
      }
      return page(
        url,
        state.rates
          .filter((rate) => between(url, rate.rate_date) && withStatus(url, rate.status))
          .sort((a, b) => b.rate_date.localeCompare(a.rate_date)),
      );
    }
    if (resource === "periods") {
      return action === "history"
        ? page(
            url,
            history.periods.filter((change) => change.after.id === id),
          )
        : page(
            url,
            state.periods
              .filter((period) => withStatus(url, period.status))
              .sort((a, b) => b.month.localeCompare(a.month)),
          );
    }
    if (resource === "approvals") {
      return page(
        url,
        state.approvals.filter((item) => withStatus(url, item.status)),
      );
    }
    if (resource === "entries") {
      if (id) {
        const entry = state.entries.find((item) => item.id === id);
        return entry ? reply({ data: entry }) : failure(404, "not_found");
      }
      const journal = url.searchParams.get("journal");
      return page(
        url,
        state.entries.filter(
          (entry) => between(url, entry.entry_date) && (!journal || entry.journal === journal),
        ),
      );
    }
    return failure(404, "not_found");
  }

  function change(path: string, body: Record<string, unknown>): Reply {
    const [resource, id, action] = path.split("/");
    const operation_id = String(body.operation_id);
    const log = { operation_id, ...actor, occurred_at };
    const fresh = (revision: number) => revision === body.expected_revision;
    if (resource === "exchange-rates") {
      const [units, decimals = ""] = String(body.rate ?? "").split(".");
      const stored = `${units}.${decimals.padEnd(8, "0")}`;
      if (!id) {
        const rate_date = String(body.rate_date);
        if (state.rates.some((rate) => rate.rate_date === rate_date)) return conflict();
        const after = exchangeRate({ id: operation_id, rate_date, rate: stored });
        state.rates.push(after);
        history.rates.unshift({ ...log, action: "proposed", before: null, after });
        return reply({ data: after });
      }
      const before = state.rates.find((rate) => rate.id === id);
      if (!before) return failure(404, "not_found");
      const approving = action === "approval";
      const used = state.entries.some((entry) => entry.rate_id === id);
      if (!fresh(before.revision) || used || (approving && before.status !== "proposed")) {
        return conflict();
      }
      const after: FinanceExchangeRate = replace(state.rates, {
        ...before,
        rate: approving ? before.rate : stored,
        status: approving ? "approved" : "proposed",
        revision: before.revision + 1,
      });
      history.rates.unshift({ ...log, action: approving ? "approved" : "revised", before, after });
      return reply({ data: after });
    }
    if (resource === "periods") {
      if (!id) {
        const month = String(body.month);
        if (state.periods.some((period) => period.month === month)) return conflict();
        const after: FinancePeriod = { id: operation_id, month, status: "open", revision: 1 };
        state.periods.push(after);
        history.periods.unshift({ ...log, action: "opened", before: null, after });
        return reply({ data: after });
      }
      const before = state.periods.find((period) => period.id === id);
      if (!before) return failure(404, "not_found");
      if (!fresh(before.revision) || before.status !== (action === "closure" ? "open" : "closed")) {
        return conflict();
      }
      if (action === "closure") {
        const after: FinancePeriod = replace(state.periods, {
          ...before,
          status: "closed",
          revision: before.revision + 1,
        });
        history.periods.unshift({ ...log, action: "closed", before, after });
        return reply({ data: after });
      }
      if (state.approvals.some((item) => item.subject_id === id && item.status === "pending")) {
        return conflict();
      }
      const request: FinanceApprovalListItem = {
        ...octoberRequest,
        id: operation_id,
        subject_id: id,
        subject_revision: before.revision,
        subject: before.month,
        reason: String(body.reason),
        requested_by_user_id: userId,
        requested_at: occurred_at,
      };
      state.approvals.unshift(request);
      return reply({ data: request });
    }
    if (resource === "approvals") {
      const before = state.approvals.find((item) => item.id === id);
      if (!before) return failure(404, "not_found");
      if (before.requested_by_user_id === userId) return failure(403, "access_denied");
      const period = state.periods.find((item) => item.id === before.subject_id);
      const approving = body.decision === "approved";
      const stale = period?.status !== "closed" || period.revision !== before.subject_revision;
      if (!fresh(before.revision) || before.status !== "pending" || (approving && stale)) {
        return conflict();
      }
      if (approving && period) {
        replace(state.periods, { ...period, status: "open", revision: period.revision + 1 });
      }
      const after = replace(state.approvals, {
        ...before,
        status: approving ? "approved" : "rejected",
        decided_by_user_id: userId,
        decided_by_name: "Marta Sintética",
        decided_at: occurred_at,
        revision: before.revision + 1,
      });
      return reply({ data: after });
    }
    return failure(404, "not_found");
  }

  return {
    state,
    requests,
    writes,
    /** The next write meets this first. `lose-reply` applies it and answers with a server failure. */
    beforeNextWrite(interceptor: (typeof interceptors)[number]) {
      interceptors.push(interceptor);
    },
    handle(method: string, url: URL, body: unknown): Reply {
      const path = url.pathname.replace("/api/apollo/v1/", "");
      if (path === "session") {
        return reply({ data: { authenticated: true, csrf_token: "synthetic-csrf-1" } });
      }
      if (path === "identity") {
        return reply({
          data: { user_id: userId, operator_id: "alcega-rd", memberships: [membership] },
        });
      }
      if (path === "identity/context") return reply({ data: membership });
      const resource = path.replace("finance/", "");
      requests.push({ method, path: resource, search: url.search });
      if (method === "GET") return read(resource, url);

      const write = { method, path: resource, body: body as Record<string, unknown> };
      writes.push(write);
      const outcome = interceptors.shift()?.(write);
      if (outcome && outcome !== "lose-reply") return outcome;
      const id = String(write.body.operation_id);
      const fingerprint = JSON.stringify([resource, write.body]);
      const previous = applied.get(id);
      const result = previous
        ? previous.fingerprint === fingerprint
          ? reply(previous.result)
          : conflict()
        : change(resource, write.body);
      if (result.status === 200) applied.set(id, { fingerprint, result: result.body });
      return outcome === "lose-reply" ? failure(503, "service_unavailable") : result;
    },
  };
}

export type FinanceBackend = ReturnType<typeof createFinanceBackend>;
export { failure as financeFailure };
