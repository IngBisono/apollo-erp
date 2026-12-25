// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarExcursion, calendarTransfer } from "../e2e/reservations-fixture";
import type { Membership } from "../src/api/identity-response";
import type {
  Reservation,
  ReservationCalendarDay,
  ReservationCalendarService,
  ReservationVoucher,
} from "../src/api/reservations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";
import { es } from "../src/i18n/es";
import {
  addCalendarMonths,
  calendarMonthWeeks,
  formatLongCalendarDate,
} from "../src/lib/calendar-date";
import {
  createDefaultReservationsUrlSearch,
  isPrivateReservationSearch,
  isReservationSearchText,
  parseReservationsRouteSearch,
  RESERVATION_SEARCH_CRITERIA,
  serializeReservationsRouteSearch,
} from "../src/lib/url-filters";
import { voucherDetails } from "./voucher-fixture";

const copy = es.reservations.calendar;
const searchCopy = es.reservations.search;
const RESERVATION_ID = calendarTransfer.reservation_id;

const reservation: Reservation = {
  id: RESERVATION_ID,
  code: calendarTransfer.code,
  status: "active",
  status_reason: null,
  type: "transfer",
  branch_id: null,
  holder_name: calendarTransfer.holder_name,
  email: "elena@example.invalid",
  phone: "809-555-0123",
  adults: 2,
  children: 0,
  infants: 0,
  members: [],
  language: null,
  public_notes: "Cartel con nombre.",
  internal_notes: "NOTA INTERNA",
  source: "office",
  channel: "b2c",
  agency_id: null,
  agency_name: null,
  contact_id: null,
  agency_reference: null,
  representative_user_id: null,
  revision: 1,
  routes: [],
};

const voucher: ReservationVoucher = {
  ...voucherDetails,
  type: "transfer",
  code: reservation.code,
  status: "active",
  revision: 1,
  holder_name: reservation.holder_name,
  members: [],
  adults: 2,
  children: 0,
  infants: 0,
  public_notes: reservation.public_notes,
  agency_name: null,
  agency_reference: null,
  routes: [],
};

const ALL_CAPABILITIES = ["write", "suspend", "cancel"].map((name) => `reservations.${name}`);

function membershipWith(capabilities: readonly string[]): Membership {
  return {
    id: "12345678-1234-4123-8123-123456789abc",
    profile: "reservations",
    label: "Reservaciones",
    package_version: 1,
    revision: 1,
    additional_package: null,
    capabilities: ["reservations.view", ...capabilities],
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
  };
}

function gatewayFor(membership: Membership): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-synth",
    identity: { user_id: 7, operator_id: "alcega-rd", memberships: [membership] },
    membership,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    bootstrap: vi.fn(),
    selectMembership: vi.fn(),
    logout: vi.fn(),
    revalidateActiveMembership: vi.fn(),
    invalidate: vi.fn(),
    syncFromAccessWorkspace: vi.fn(),
    getLoginUrl: vi.fn(() => "/access"),
    navigateToLogin: vi.fn(),
    onCacheClear: vi.fn(() => () => {}),
  };
}

type Backend = {
  counts: Record<string, Omit<ReservationCalendarDay, "date">>;
  services: ReservationCalendarService[];
  failSummary: boolean;
  hasMore: boolean;
};

/** Mounts the real router over an API that answers from `backend`, which each test can change. */
function open(
  entry: string,
  overrides: Partial<Backend> = {},
  capabilities: readonly string[] = ALL_CAPABILITIES,
) {
  const backend: Backend = {
    counts: { "2026-12-23": { transfers: 2, excursions: 1, suspended: 1 } },
    services: [calendarTransfer, calendarExcursion],
    failSummary: false,
    hasMore: false,
    ...overrides,
  };
  const requests: URL[] = [];
  let saved = reservation;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request) => {
      const url = new URL(input.url);
      const path = url.pathname.replace("/api/apollo/v1/reservations", "");
      if (url.pathname.startsWith("/api/apollo/v1/reservations")) requests.push(url);
      if (path === "/calendar") {
        if (backend.failSummary) return json({ error: { code: "unavailable", message: "x" } }, 503);
        const from = url.searchParams.get("date_from") ?? "";
        const to = url.searchParams.get("date_to") ?? "";
        const data = Object.entries(backend.counts)
          .filter(([date]) => date >= from && date <= to)
          .map(([date, counts]) => ({ date, ...counts }));
        return json({ data });
      }
      if (path.startsWith("/calendar/")) {
        const cancelled = url.searchParams.get("include_cancelled") === "true";
        return json({
          data: backend.services.filter((item) => cancelled || item.status !== "cancelled"),
          page: Number(url.searchParams.get("page") ?? 1),
          has_more: backend.hasMore,
        });
      }
      const action = /\/(suspend|cancel)$/.exec(path)?.[1];
      if (action) {
        const status = action === "suspend" ? "suspended" : "cancelled";
        saved = { ...saved, status, revision: saved.revision + 1 };
        backend.services = backend.services.map((item) =>
          item.reservation_id === RESERVATION_ID ? { ...item, status } : item,
        );
        backend.counts = {
          "2026-12-23": {
            transfers: 1,
            excursions: 1,
            suspended: action === "suspend" ? 2 : 1,
          },
        };
        return json({ data: saved });
      }
      if (path.endsWith("/voucher")) return json({ data: { ...voucher, status: saved.status } });
      if (path === `/${RESERVATION_ID}`) return json({ data: saved });
      return json({ data: [], page: 1, has_more: false });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createBusinessRouter({
    authGateway: gatewayFor(membershipWith(capabilities)),
    queryClient,
    onNavigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return {
    backend,
    requests,
    router,
    address: () => router.state.location.searchStr,
    listRequests: () =>
      requests
        .filter((url) => url.pathname === "/api/apollo/v1/reservations")
        .map((url) => Object.fromEntries(url.searchParams)),
  };
}

const cell = (date: string) =>
  screen.findByRole("gridcell", { name: new RegExp(`^${formatLongCalendarDate(date)}`) });
const focusedDate = () => (document.activeElement as HTMLElement | null)?.dataset.date;
const monthTitle = (name: string) => screen.findByRole("heading", { level: 2, name });
const openFirstService = async () => {
  await userEvent.click(
    await screen.findByRole("button", {
      name: copy.openService(calendarTransfer.code, calendarTransfer.time),
    }),
  );
  return screen.findByRole("dialog");
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-23T18:00:00-04:00"));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("calendar dates", () => {
  it("builds full Monday-first weeks of at most 42 days for any month", () => {
    expect(calendarMonthWeeks("2027-02")).toHaveLength(4);
    expect(calendarMonthWeeks("2026-12")[0][0]).toBe("2026-11-30");
    expect(calendarMonthWeeks("2026-12").at(-1)?.at(-1)).toBe("2027-01-03");
    expect(calendarMonthWeeks("2026-08")).toHaveLength(6);
    for (let index = 0; index < 48; index += 1) {
      const month = addCalendarMonths("2026-01-01", index).slice(0, 7);
      const weeks = calendarMonthWeeks(month);
      const dates = weeks.flat();
      expect(dates.length).toBeLessThanOrEqual(42);
      expect(dates.filter((date) => date.startsWith(month))).toHaveLength(
        new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate(),
      );
      expect(new Date(`${weeks[0][0]}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(weeks.every((week) => week.some((date) => date.startsWith(month)))).toBe(true);
    }
  });

  it("moves by months across years and clamps to the last day", () => {
    expect(addCalendarMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(addCalendarMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(addCalendarMonths("2027-01-31", -1)).toBe("2026-12-31");
  });
});

describe("reservation addresses", () => {
  it.each([
    [{}, "calendar"],
    [{ month: "2026-12" }, "calendar"],
    [{ view: "list" }, "list"],
    [{ status: "suspended", all_dates: 1 }, "list"],
    [{ page: 2 }, "list"],
    [{ code: "R-0001" }, "list"],
    [{ mode: "invalid" }, "list"],
  ])("opens %j as %s", (raw, view) => {
    expect(parseReservationsRouteSearch(raw).view).toBe(view);
  });

  it("keeps month and day consistent and ignores invalid ones", () => {
    const parse = (raw: Record<string, unknown>) =>
      serializeReservationsRouteSearch(parseReservationsRouteSearch(raw));
    expect(parse({ month: "2026-11", day: "2026-12-23" })).toEqual({
      month: "2026-12",
      day: "2026-12-23",
    });
    expect(parse({ month: "2026-13", day: "2026-02-30", day_page: 3 })).toEqual({});
    expect(parse({ day: "2026-12-23", day_page: 2, include_cancelled: true })).toEqual({
      month: "2026-12",
      day: "2026-12-23",
      day_page: 2,
      include_cancelled: true,
    });
  });

  it("turns the former code parameter into a search and never accepts or writes a person's name", () => {
    const parse = (raw: Record<string, unknown>) =>
      serializeReservationsRouteSearch(parseReservationsRouteSearch(raw));
    expect(parse({ code: "R-0001", date_from: "2026-12-01" })).toEqual({
      search_by: "code",
      search: "R-0001",
      date_from: "2026-12-01",
    });
    expect(parse({ code: 1234 })).toEqual({ search_by: "code", search: "1234" });
    expect(parse({ holder: "Ana María" })).toEqual({ view: "list" });
    for (const search_by of ["holder", "sales_contact"] as const) {
      expect(parse({ search_by, search: "Ana María", mode: "private" })).toEqual({
        mode: "private",
      });
      expect(
        serializeReservationsRouteSearch({
          view: "list",
          ...createDefaultReservationsUrlSearch(),
          search_by,
          search: "Ana María",
        }),
      ).toEqual({ view: "list" });
    }
    expect(parse({ search_by: "other", search: "Ana" })).toEqual({ view: "list" });
    expect(parse({ search_by: "origin_destination", search: "PUJ" })).toEqual({ view: "list" });
  });

  it("counts characters like the API", () => {
    expect(isReservationSearchText("a ")).toBe(false);
    expect(isReservationSearchText("e\u0301")).toBe(false);
    expect(isReservationSearchText("a b")).toBe(true);
    expect(isReservationSearchText("x".repeat(161))).toBe(false);
  });
});

describe("reservation calendar", () => {
  it("opens on the current month and names every day with its counts", async () => {
    const { requests, address } = open("/app/reservaciones");
    expect(await monthTitle("diciembre de 2026")).toBeTruthy();
    expect(address()).toBe("");
    expect(
      await screen.findByRole("gridcell", {
        name: "miércoles, 23 de diciembre de 2026, hoy, 2 traslados activos, 1 excursión activa, 1 servicio suspendido",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(
      copy.weekdays.map(({ short }) => short),
    );
    expect(Object.fromEntries(requests[0].searchParams)).toEqual({
      date_from: "2026-11-30",
      date_to: "2027-01-03",
    });
  });

  it("changes month and year with the buttons and comes back with today", async () => {
    const { address } = open("/app/reservaciones");
    await userEvent.click(await screen.findByRole("button", { name: copy.nextMonth }));
    expect(await monthTitle("enero de 2027")).toBeTruthy();
    expect(address()).toBe("?month=2027-01");
    expect(await screen.findByText(copy.emptyMonth)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: copy.previousMonth }));
    expect(await monthTitle("diciembre de 2026")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: copy.nextMonth }));
    await userEvent.click(screen.getByRole("button", { name: copy.today }));
    await waitFor(() => expect(address()).toBe("?month=2026-12&day=2026-12-23"));
  });

  it("follows Santo Domingo midnight in a browser of another time zone", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    try {
      vi.setSystemTime(new Date("2026-12-31T23:59:50-04:00"));
      expect(new Date().getFullYear()).toBe(2027);
      open("/app/reservaciones");
      expect(await monthTitle("diciembre de 2026")).toBeTruthy();
      expect((await cell("2026-12-31")).getAttribute("aria-current")).toBe("date");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11_000);
      });
      expect(await monthTitle("enero de 2027")).toBeTruthy();
      expect((await cell("2027-01-01")).getAttribute("aria-current")).toBe("date");
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("moves with the keyboard across weeks, months and years and opens a day with Enter", async () => {
    const { address } = open("/app/reservaciones");
    const today = await cell("2026-12-23");
    expect(screen.getAllByRole("gridcell").filter((item) => item.tabIndex === 0)).toEqual([today]);
    act(() => today.focus());
    for (const [keys, expected] of [
      ["{ArrowRight}", "2026-12-24"],
      ["{ArrowLeft}", "2026-12-23"],
      ["{ArrowDown}", "2026-12-30"],
      ["{ArrowUp}", "2026-12-23"],
      ["{Home}", "2026-12-21"],
      ["{End}", "2026-12-27"],
      ["{ArrowDown}", "2027-01-03"],
      ["{PageUp}", "2026-12-03"],
      ["{PageDown}", "2027-01-03"],
      ["{Shift>}{PageUp}{/Shift}", "2026-01-03"],
      ["{Shift>}{PageDown}{/Shift}", "2027-01-03"],
      ["{ArrowUp}", "2026-12-27"],
    ]) {
      await userEvent.keyboard(keys);
      await waitFor(() => expect(focusedDate()).toBe(expected));
    }
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(address()).toBe("?month=2026-12&day=2026-12-27"));
    expect((await cell("2026-12-27")).getAttribute("aria-selected")).toBe("true");
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe(
        copy.dayTitle("domingo, 27 de diciembre de 2026"),
      ),
    );
  });

  it("lists the services of a day without inventing an operational state", async () => {
    open("/app/reservaciones?day=2026-12-23", {
      services: [
        { ...calendarTransfer, lead_name: "Encargada Ruta" },
        {
          ...calendarExcursion,
          operational: { mission: "none", planning_status: null, execution_status: null },
        },
        {
          ...calendarTransfer,
          reservation_id: "77777777-7777-4777-8777-777777777790",
          code: "R-0090",
          status: "suspended",
          operational: {
            mission: "withdrawn",
            planning_status: "assigned",
            execution_status: "pending",
          },
        },
      ],
    });
    const row = async (code: string) =>
      (await screen.findByRole("row", { name: new RegExp(code) })).textContent;
    const transfer = await row(calendarTransfer.code);
    for (const text of [
      calendarTransfer.time,
      calendarTransfer.holder_name,
      "Encargado: Encargada Ruta",
      "Llegada",
      "Privado",
      "Vigente",
      "Autorizada",
    ])
      expect(transfer).toContain(text);
    const excursion = await row(calendarExcursion.code);
    for (const text of [
      calendarExcursion.type === "excursion" ? calendarExcursion.excursion_name : "",
      "Turno: Mañana",
      "Recogida: 07:30",
      copy.noMission,
      "Tarifa pendiente",
    ])
      expect(excursion).toContain(text);
    expect(await row("R-0090")).toContain(copy.withdrawn);
    expect(await row("R-0090")).toContain("Suspendida");
    expect(document.body.textContent).not.toMatch(/financier/i);
  });

  it("shows the excursion operational status when it has an active mission", async () => {
    open("/app/reservaciones?day=2026-12-23", {
      services: [
        {
          ...calendarExcursion,
          operational: {
            mission: "open",
            planning_status: "assigned",
            execution_status: "in_progress",
          },
        },
      ],
    });
    const row = await screen.findByRole("row", { name: new RegExp(calendarExcursion.code) });
    expect(row.textContent).toContain("Asignado · En curso");
  });

  it("shows No-show on the calendar and quick detail without exposing operations evidence", async () => {
    open("/app/reservaciones?day=2026-12-23", {
      services: [
        {
          ...calendarExcursion,
          operational: {
            mission: "open",
            planning_status: "assigned",
            execution_status: "no_show",
          },
        },
      ],
    });
    const row = await screen.findByRole("row", { name: new RegExp(calendarExcursion.code) });
    expect(row.textContent).toContain(`Asignado · ${es.operations.executionStatuses.no_show}`);
  });

  it("includes cancelled services only on request and paginates the day", async () => {
    const { requests, address } = open("/app/reservaciones?day=2026-12-23", {
      services: [calendarTransfer, { ...calendarExcursion, status: "cancelled" }],
      hasMore: true,
    });
    await screen.findByRole("row", { name: new RegExp(calendarTransfer.code) });
    expect(screen.queryByText(calendarExcursion.code)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: es.patterns.table.nextPage }));
    await waitFor(() => expect(address()).toContain("day_page=2"));
    await userEvent.click(await screen.findByLabelText(copy.includeCancelled));
    expect(
      (await screen.findByRole("row", { name: new RegExp(calendarExcursion.code) })).textContent,
    ).toContain("Cancelada");
    expect(address()).toBe("?month=2026-12&day=2026-12-23&include_cancelled=true");
    expect(requests.at(-1)?.search).toBe("?include_cancelled=true");
  });

  it("reports a failed month, claims nothing about its days and recovers", async () => {
    const { backend } = open("/app/reservaciones", { failSummary: true });
    expect(await screen.findByText(es.reservations.errors.loadCalendarFailed)).toBeTruthy();
    expect((await cell("2026-12-23")).getAttribute("aria-label")).not.toContain(copy.noServices);
    backend.failSummary = false;
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("gridcell", { name: /2 traslados activos/ })).toBeTruthy();
  });
});

describe("quick detail", () => {
  it.each([
    [[], "active", []],
    [["reservations.write"], "active", ["Editar"]],
    [ALL_CAPABILITIES, "active", ["Editar", "Suspender", "Cancelar reserva"]],
    [ALL_CAPABILITIES, "suspended", ["Editar", "Reactivar", "Cancelar reserva"]],
    [ALL_CAPABILITIES, "cancelled", []],
  ] as const)(
    "with %j offers the allowed actions on a %s reservation",
    async (granted, status, expected) => {
      open("/app/reservaciones?day=2026-12-23", {}, granted);
      const previous = reservation.status;
      Object.assign(reservation, { status });
      try {
        const dialog = within(await openFirstService());
        await dialog.findByText(es.reservations.columns.channelAgency);
        await dialog.findByRole("article");
        expect(dialog.queryAllByRole("button", { name: "Descargar PDF" })).toHaveLength(
          status === "active" ? 1 : 0,
        );
        expect(dialog.getByRole("link", { name: "Ver detalle" })).toBeTruthy();
        const offered = ["Editar", "Suspender", "Reactivar", "Cancelar reserva"].filter(
          (name) => dialog.queryByRole("button", { name }) ?? dialog.queryByRole("link", { name }),
        );
        expect(offered).toEqual(expected);
      } finally {
        Object.assign(reservation, { status: previous });
      }
    },
  );

  it("suspends from the dialog, returns focus at each step and refreshes the calendar", async () => {
    open("/app/reservaciones?day=2026-12-23");
    const dialog = await openFirstService();
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    const article = await within(dialog).findByRole("article");
    expect(article.textContent).toContain("Cartel con nombre.");
    expect(dialog.textContent).not.toContain("NOTA INTERNA");

    const suspend = await within(dialog).findByRole("button", { name: "Suspender" });
    await userEvent.click(suspend);
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("dialog")).toBe(dialog);
    await waitFor(() => expect(document.activeElement).toBe(suspend));

    await userEvent.click(suspend);
    const confirm = within(await screen.findByRole("alertdialog"));
    await userEvent.type(confirm.getByLabelText(/Motivo interno/), "Dato interno");
    await userEvent.click(confirm.getByRole("button", { name: "Suspender" }));
    const notice = await within(dialog).findByText(/quedó suspendida/);
    await waitFor(() => expect(document.activeElement).toBe(notice));
    expect(within(dialog).getByRole("link", { name: "Reactivar" })).toBeTruthy();
    await waitFor(() =>
      expect(within(dialog).getByRole("article").textContent).toContain("Suspendida"),
    );
    expect(within(dialog).getByRole("article").textContent).not.toContain("Dato interno");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toBe(calendarTransfer.code));
    expect(
      await screen.findByRole("gridcell", { name: /1 traslado activo.*2 servicios suspendidos/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("row", { name: new RegExp(calendarTransfer.code) }).textContent,
    ).toContain("Suspendida");
  });

  it("moves focus to the day when cancelling removes the service from it", async () => {
    open("/app/reservaciones?day=2026-12-23");
    const dialog = await openFirstService();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Cancelar reserva" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    await userEvent.type(confirm.getByLabelText(/Motivo interno/), "Desistió");
    await userEvent.click(confirm.getByRole("button", { name: "Cancelar reserva" }));
    await within(dialog).findByText(/quedó cancelada/);
    await waitFor(() => expect(within(dialog).queryByText(copy.columns.operational)).toBeNull());
    await userEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
    expect(screen.queryByRole("button", { name: new RegExp(calendarTransfer.code) })).toBeNull();
  });
});

describe("view switch", () => {
  it("marks only the shown view as current and moves focus to the heading", async () => {
    const { address } = open("/app/reservaciones?month=2026-11");
    const current = () =>
      within(screen.getByRole("navigation", { name: es.reservations.views.label }))
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page")
        .map((link) => link.textContent);
    await monthTitle("noviembre de 2026");
    expect(current()).toEqual([es.reservations.views.calendar]);
    await userEvent.click(screen.getByRole("link", { name: es.reservations.views.list }));
    await screen.findByLabelText(es.reservations.filters.dateFrom);
    expect(address()).toBe("?view=list");
    expect(current()).toEqual([es.reservations.views.list]);
    expect(document.activeElement?.tagName).toBe("H1");
    await userEvent.selectOptions(screen.getByLabelText(es.reservations.filters.mode), "private");
    await waitFor(() => expect(address()).toBe("?mode=private"));
    expect(current()).toEqual([es.reservations.views.list]);
    await userEvent.click(screen.getByRole("link", { name: es.reservations.views.calendar }));
    await monthTitle("diciembre de 2026");
    expect(current()).toEqual([es.reservations.views.calendar]);
  });
});

describe("reservation search", () => {
  const criterion = () => screen.findByLabelText<HTMLSelectElement>(searchCopy.criterion);
  const submit = () => userEvent.click(screen.getByRole("button", { name: searchCopy.submit }));
  const searchPerson = async (value: "holder" | "sales_contact") => {
    await userEvent.selectOptions(await criterion(), value);
    await userEvent.type(screen.getByLabelText(searchCopy.text), "Elena Navarro");
    await submit();
  };

  it.each(RESERVATION_SEARCH_CRITERIA)(
    "searches by %s from the calendar in every date, only when submitted",
    async (value) => {
      const { listRequests, address } = open("/app/reservaciones");
      await userEvent.selectOptions(await criterion(), value);
      const paired = value === "origin_destination";
      await userEvent.type(
        screen.getByLabelText(paired ? searchCopy.originText : searchCopy.text),
        "Punta Cana",
      );
      if (paired) await userEvent.type(screen.getByLabelText(searchCopy.destinationText), "PUJ");
      else expect(screen.queryByLabelText(searchCopy.destinationText)).toBeNull();
      expect(listRequests()).toEqual([]);
      await submit();
      const expected = {
        search_by: value,
        search: "Punta Cana",
        ...(paired ? { search_destination: "PUJ" } : {}),
      };
      await waitFor(() => expect(listRequests()).toEqual([expected]));
      await waitFor(() =>
        expect(Object.fromEntries(new URLSearchParams(address()))).toEqual(
          isPrivateReservationSearch(value) ? { view: "list" } : expected,
        ),
      );
      expect(await screen.findByText(searchCopy.emptyTitle)).toBeTruthy();
      expect(screen.getByText(new RegExp(searchCopy.allDates))).toBeTruthy();
      await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
    },
  );

  it("explains a short text beside its field and requests nothing", async () => {
    const { listRequests } = open("/app/reservaciones");
    await userEvent.selectOptions(await criterion(), "origin_destination");
    await userEvent.type(screen.getByLabelText(searchCopy.originText), "PUJ");
    const destination = screen.getByLabelText(searchCopy.destinationText);
    await userEvent.type(destination, " a ");
    await submit();
    expect(document.activeElement).toBe(destination);
    expect(destination.getAttribute("aria-invalid")).toBe("true");
    const described = destination.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([
      searchCopy.tooShort,
      searchCopy.help,
    ]);
    expect(listRequests()).toEqual([]);
  });

  it("combines the search with the filters and keeps it when they are cleared", async () => {
    const { listRequests, address } = open("/app/reservaciones?view=list");
    await searchPerson("holder");
    await waitFor(() => expect(listRequests().at(-1)?.search).toBe("Elena Navarro"));
    await userEvent.selectOptions(screen.getByLabelText(es.reservations.filters.mode), "private");
    await waitFor(() =>
      expect(listRequests().at(-1)).toEqual({
        search_by: "holder",
        search: "Elena Navarro",
        mode: "private",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.reservations.fromTodayAction }),
    );
    await waitFor(() => expect(listRequests().at(-1)?.date_from).toBe("2026-12-23"));
    expect(screen.getByText(new RegExp(searchCopy.limitedDates))).toBeTruthy();
    await userEvent.click(await screen.findByRole("button", { name: es.patterns.filters.clear }));
    await waitFor(() =>
      expect(listRequests().at(-1)).toEqual({ search_by: "holder", search: "Elena Navarro" }),
    );
    expect(address()).toBe("?view=list");
    await userEvent.click(screen.getByRole("button", { name: searchCopy.clear }));
    await waitFor(() => expect(listRequests().at(-1)).toEqual({ date_from: "2026-12-23" }));
  });

  it.each(["holder", "sales_contact"] as const)(
    "keeps the text of a %s search on screen only, through a reservation and a change of criterion",
    async (value) => {
      const { router, listRequests, address } = open("/app/reservaciones");
      const seen: string[] = [];
      const record = () => seen.push(JSON.stringify(router.history.location));
      record();
      router.history.subscribe(record);
      await searchPerson(value);
      const personal = { search_by: value, search: "Elena Navarro" };
      await waitFor(() => expect(listRequests()).toEqual([personal]));
      await waitFor(() => expect(address()).toBe("?view=list"));
      expect(screen.getByLabelText<HTMLInputElement>(searchCopy.text).value).toBe("Elena Navarro");

      await act(() => router.navigate({ to: `/app/reservaciones/${RESERVATION_ID}` as never }));
      await screen.findByRole("link", { name: es.reservations.actions.backToList });
      act(() => router.history.back());
      expect((await criterion()).value).toBe("code");
      expect(screen.getByLabelText<HTMLInputElement>(searchCopy.text).value).toBe("");
      await waitFor(() => expect(listRequests().at(-1)).toEqual({ date_from: "2026-12-23" }));

      await searchPerson(value);
      await waitFor(() => expect(listRequests().at(-1)).toEqual(personal));
      const before = listRequests().length;
      await userEvent.selectOptions(await criterion(), "code");
      expect(screen.getByLabelText<HTMLInputElement>(searchCopy.text).value).toBe("");
      await userEvent.type(screen.getByLabelText(searchCopy.text), "R-0001");
      await submit();
      await waitFor(() => expect(address()).toBe("?search_by=code&search=R-0001"));
      await waitFor(() =>
        expect(listRequests().slice(before)).toEqual([{ search_by: "code", search: "R-0001" }]),
      );

      await userEvent.click(screen.getByRole("link", { name: es.reservations.views.calendar }));
      await monthTitle("diciembre de 2026");
      expect(seen.length).toBeGreaterThan(4);
      expect(seen.join()).not.toMatch(/Elena|Navarro/);
      expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toMatch(
        /Elena|Navarro/,
      );
    },
  );

  it("forgets the name when the calendar is shown again", async () => {
    const { listRequests } = open("/app/reservaciones");
    await searchPerson("holder");
    await waitFor(() => expect(listRequests()).toHaveLength(1));
    await userEvent.click(
      await screen.findByRole("link", { name: es.reservations.views.calendar }),
    );
    await monthTitle("diciembre de 2026");
    await userEvent.click(screen.getByRole("link", { name: es.reservations.views.list }));
    await waitFor(() => expect(listRequests().at(-1)).toEqual({ date_from: "2026-12-23" }));
  });

  it.each([
    ["?holder=Elena%20Navarro", "?view=list"],
    ["?search_by=holder&search=Elena%20Navarro&mode=private", "?mode=private"],
    ["?search_by=sales_contact&search=Elena%20Navarro", "?view=list"],
  ])("does not run the old address %s and replaces it", async (old, clean) => {
    const { router, listRequests, address } = open(`/app/reservaciones${old}`);
    await criterion();
    await waitFor(() => expect(address()).toBe(clean));
    await waitFor(() => expect(router.history.location.href).toBe(`/app/reservaciones${clean}`));
    expect(router.history.length).toBe(1);
    await waitFor(() => expect(listRequests()).toHaveLength(1));
    expect(listRequests()[0]).not.toHaveProperty("search");
    expect(screen.getByLabelText<HTMLInputElement>(searchCopy.text).value).toBe("");
  });

  it("opens the former addresses in the list with their search", async () => {
    const { listRequests } = open("/app/reservaciones?code=R-0001&rate_status=pending");
    expect((await criterion()).value).toBe("code");
    await waitFor(() =>
      expect(listRequests().at(-1)).toEqual({
        search_by: "code",
        search: "R-0001",
        rate_status: "pending",
      }),
    );
    expect(screen.queryByRole("grid")).toBeNull();
  });
});
