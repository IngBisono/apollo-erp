// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AIRPORT_ID,
  createUnplannedBackend,
  GO_SHOW_ID,
  goShowService,
  HOTEL_ID,
  NOW,
  opsMembership,
  ROUTE_ID,
  reservationService,
  TODAY,
  type UnplannedBackend,
} from "../e2e/unplanned-fixture";
import type { Membership } from "../src/api/identity-response";
import type { OperationUnplannedServiceInput } from "../src/api/operations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";
import {
  buildUnplannedCommand,
  emptyUnplannedForm,
  formatRegularizationEventLines,
  regularizationActions,
  type UnplannedFormValues,
} from "../src/features/operations/unplanned-helpers";
import { es } from "../src/i18n/es";
import { parseUnplannedUrlSearch } from "../src/lib/url-filters";

const copy = es.operations.unplanned;
const DETAIL = `/app/operaciones/${GO_SHOW_ID}`;
const REGULARIZE = /\/regularization$/;
const REGISTER = /\/unplanned-services$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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
  backend: UnplannedBackend,
  membership = opsMembership,
  intercept?: (
    method: string,
    url: URL,
    defaultReply: () => { status: number; body: unknown },
  ) => { status: number; body: unknown },
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const text = request.method === "POST" ? await request.text() : "";
      const runDefault = () => backend.handle(request.method, url, text ? JSON.parse(text) : null);
      const reply = intercept ? intercept(request.method, url, runDefault) : runDefault();
      return new Response(JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createBusinessRouter({
    authGateway: gatewayFor(membership),
    queryClient,
    onNavigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const addresses: string[] = [];
  router.subscribe("onResolved", () => addresses.push(router.state.location.href));
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, addresses };
}

const withCapabilities = (...capabilities: string[]): Membership => ({
  ...opsMembership,
  capabilities,
});

async function openAction(action: keyof typeof copy.actions) {
  await userEvent.click(await screen.findByRole("button", { name: copy.actions[action] }));
  return screen.findByRole("alertdialog");
}

const typeReason = (dialog: HTMLElement, text: string) =>
  userEvent.type(within(dialog).getByRole("textbox", { name: /^Motivo/ }), text);
const confirm = (dialog: HTMLElement, action: keyof typeof copy.actions) =>
  userEvent.click(within(dialog).getByRole("button", { name: copy.actions[action] }));

const validDraft: UnplannedFormValues = {
  ...emptyUnplannedForm,
  origin: "go_show",
  lead_name: " Pasajera Sintética ",
  adults: "2",
  origin_id: AIRPORT_ID,
  destination_id: HOTEL_ID,
  date: TODAY,
  time: "14:30",
  authorized_by: "Supervisión",
  authorization_reason: "Vuelo ya en pista",
  evidence: "none",
};

describe("unplanned service rules", () => {
  it("builds the declared body and never assumes evidence", () => {
    expect(buildUnplannedCommand(validDraft, Date.parse(NOW)).body).toEqual({
      expected_revision: 0,
      origin: "go_show",
      lead_name: "Pasajera Sintética",
      adults: 2,
      children: 0,
      infants: 0,
      origin_id: AIRPORT_ID,
      destination_id: HOTEL_ID,
      scheduled_at: "2026-12-20T14:30:00-04:00",
      mode: "private",
      flight: null,
      phone: null,
      language: null,
      claimed_agency_name: null,
      internal_note: null,
      authorized_by: "Supervisión",
      authorization_reason: "Vuelo ya en pista",
      evidence: { available: false, kinds: [], note: null },
    });
    const errorsOf = (change: Partial<UnplannedFormValues>) =>
      buildUnplannedCommand({ ...validDraft, ...change }, Date.parse(NOW)).errors;
    expect(errorsOf({ evidence: "" })).toEqual({ evidence: copy.register.validation.evidence });
    expect(errorsOf({ evidence: "available" })).toEqual({
      evidence_kinds: copy.register.validation.evidenceKinds,
    });
    expect(errorsOf({ adults: "0" })).toHaveProperty("adults");
    expect(errorsOf({ destination_id: AIRPORT_ID })).toHaveProperty("destination_id");
    expect(errorsOf({ phone: "abc", language: "esp" })).toMatchObject({
      phone: expect.any(String),
      language: expect.any(String),
    });
    // Two days ahead is too late for a go-show and fine for an urgent request.
    expect(errorsOf({ date: "2026-12-22" })).toEqual({
      date: copy.register.validation.windows.go_show,
    });
    expect(errorsOf({ date: "2026-12-22", origin: "agency_urgent" })).toBeNull();
    expect(errorsOf({ date: "2026-12-12", origin: "agency_urgent" })).toHaveProperty("date");
  });

  it("offers only the transitions the contract admits", () => {
    const actionsFor = (
      status: "pending" | "investigating" | "regularized" | "rejected",
      closed = false,
    ) =>
      regularizationActions(
        goShowService({ closed, regularization: { status, resolution: null, revision: 1 } }),
      );
    expect(actionsFor("pending")).toEqual(["investigate", "link", "reject"]);
    expect(actionsFor("investigating")).toEqual(["link", "reject"]);
    expect(actionsFor("regularized")).toEqual(["undo"]);
    expect(actionsFor("regularized", true)).toEqual([]);
    expect(actionsFor("rejected", true)).toEqual(["reopen"]);
  });

  it("tells the regularization history in Spanish and keeps only safe address parameters", () => {
    const state = (status: "pending" | "investigating" | "regularized" | "rejected") => ({
      status,
      resolution: status === "rejected" ? "Sin respaldo" : null,
      route_id: null,
      reservation_id: null,
      revision: 1,
    });
    const lines = (
      before: Parameters<typeof state>[0] | null,
      after: Parameters<typeof state>[0],
    ) =>
      formatRegularizationEventLines({
        before: before ? state(before) : null,
        after: state(after),
      });
    expect(lines(null, "pending")).toEqual([copy.history.registered]);
    expect(lines("pending", "investigating")).toEqual([copy.history.investigating]);
    expect(lines("investigating", "regularized")).toEqual([copy.history.linked]);
    expect(lines("regularized", "investigating")).toEqual([copy.history.unlinked]);
    expect(lines("rejected", "investigating")).toEqual([copy.history.reopened]);
    expect(lines("pending", "rejected")).toEqual([
      copy.history.rejected,
      "Resolución: Sin respaldo",
    ]);
    expect(
      parseUnplannedUrlSearch({ regularization_status: "otro", page: "0", lead_name: "Ana" }),
    ).toEqual({ regularization_status: "all", page: 1 });
  });
});

describe("unplanned service tray", () => {
  const services = () => [
    goShowService(),
    goShowService({
      id: "aaaa7777-7777-4777-8777-777777777702",
      origin: "agency_urgent",
      closed: true,
      closed_cause: "unplanned_rejected",
      scheduled_at: "2026-12-19T10:00:00-04:00",
      regularization: { status: "rejected", resolution: "Sin respaldo", revision: 2 },
    }),
  ];

  it("asks for one status at a time, explains the default order and keeps filters in the address", async () => {
    const backend = createUnplannedBackend({ services: services(), pageSize: 1 });
    const { router } = open("/app/operaciones/sin-regularizar?lead_name=Ana", backend);

    expect(await screen.findByText(copy.list.orderNotice)).toBeTruthy();
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Go-show")).toBeTruthy();
    expect(
      within(table).getByText("Pendiente", { selector: '[data-label="Regularización"]' }),
    ).toBeTruthy();
    expect(within(table).getByText(es.operations.noReservation)).toBeTruthy();
    expect(router.state.location.href).toBe("/app/operaciones/sin-regularizar");
    expect(document.title).toContain(copy.list.title);
    expect(screen.getByRole("link", { name: "No previstos" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.queryByRole("link", { name: es.operations.actions.backToBoard })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: es.patterns.table.nextPage }));
    expect(await screen.findByText("Urgente de agencia")).toBeTruthy();
    expect(router.state.location.searchStr).toBe("?page=2");

    await userEvent.selectOptions(screen.getByLabelText(copy.statusLabel), "rejected");
    await waitFor(() =>
      expect(router.state.location.searchStr).toBe("?regularization_status=rejected"),
    );
    expect(await screen.findByText("Urgente de agencia")).toBeTruthy();
    expect(screen.queryByText(copy.list.orderNotice)).toBeNull();
    expect(
      backend.requests
        .filter((request) => REGISTER.test(request.path))
        .map((request) => request.search),
    ).toEqual(["", "?page=2", "?regularization_status=rejected"]);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("lets operations.view read everything and write nothing", async () => {
    const backend = createUnplannedBackend({ services: services() });
    const viewer = withCapabilities("operations.view");
    const { router } = open("/app/operaciones/sin-regularizar", backend, viewer);
    await screen.findByRole("table");
    expect(screen.queryByRole("link", { name: copy.registerAction })).toBeNull();

    await userEvent.click(
      screen.getAllByRole("link", { name: es.operations.actions.detail })[0] as HTMLElement,
    );
    expect(await screen.findByText(copy.detail.declaredHeading)).toBeTruthy();
    for (const label of Object.values(copy.actions)) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
    }
    await router.navigate({ to: "/app/operaciones/registrar" });
    expect(await screen.findByText(copy.register.deniedTitle)).toBeTruthy();
    expect(backend.writes(/./)).toEqual([]);
  });

  it("refuses the tray without operations.view and asks nothing", async () => {
    const backend = createUnplannedBackend({ services: services() });
    open("/app/operaciones/sin-regularizar", backend, withCapabilities("reservations.view"));
    expect(await screen.findByText(es.operations.accessDeniedTitle)).toBeTruthy();
    expect(backend.requests).toEqual([]);
  });

  it("marks unplanned services on the day board", async () => {
    open(
      "/app/operaciones",
      createUnplannedBackend({ services: [goShowService(), reservationService()] }),
    );
    const row = await screen.findByRole("row", { name: /Pasajera Sintética/ });
    expect(within(row).getByText("Go-show")).toBeTruthy();
    expect(within(row).getAllByText(es.operations.noReservation)).toHaveLength(1);
    expect(within(row).getByText("Regularización: Pendiente")).toBeTruthy();
    expect(screen.getByRole("link", { name: copy.trayAction })).toBeTruthy();
    expect(screen.getByRole("link", { name: copy.registerAction })).toBeTruthy();
    expect(screen.getByRole("row", { name: /R-0101/ }).textContent).not.toContain("Regularización");
  });
});

async function fillRegistration() {
  await userEvent.click(screen.getByRole("radio", { name: /Go-show/ }));
  await userEvent.type(screen.getByLabelText(copy.register.leadName), "Ana Sintética");
  await userEvent.type(screen.getByLabelText("Teléfono (opcional)"), "+1 809 555 0199");
  await userEvent.type(screen.getByLabelText("Adultos"), "2");
  await screen.findByRole("option", { name: "Aeropuerto Punta Cana" });
  await userEvent.selectOptions(screen.getByLabelText("Lugar de origen"), AIRPORT_ID);
  await screen.findByRole("option", { name: "Hotel Sol Bávaro" });
  await userEvent.selectOptions(screen.getByLabelText("Lugar de destino"), HOTEL_ID);
  await userEvent.click(screen.getByRole("button", { name: /Usar fecha y hora actual/ }));
  await userEvent.type(screen.getByLabelText(copy.register.authorizedBy), "Supervisión");
  await userEvent.type(screen.getByLabelText(copy.register.authorizationReason), "Vuelo en pista");
}

describe("unplanned service registration", () => {
  it("validates, asks for explicit evidence and a confirmation, and opens the new service", async () => {
    const backend = createUnplannedBackend({});
    const { router, addresses } = open("/app/operaciones/registrar", backend);
    const review = await screen.findByRole("button", { name: copy.register.review });
    expect(screen.getByText(copy.register.permanentNotice)).toBeTruthy();

    await userEvent.click(review);
    expect(await screen.findByText(copy.register.validation.origin)).toBeTruthy();
    expect(screen.getByText(copy.register.validation.evidence)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Go-show/ })),
    );

    await fillRegistration();
    await userEvent.click(review);
    // Everything else is valid: only the evidence is still undeclared.
    expect(await screen.findByText(copy.register.validation.evidence)).toBeTruthy();
    expect(screen.queryByText(copy.register.validation.origin)).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: copy.register.evidenceAvailable }));
    await userEvent.click(review);
    expect(await screen.findByText(copy.register.validation.evidenceKinds)).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Voucher" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Mensaje" }));
    await userEvent.click(review);

    const heading = await screen.findByRole("heading", { name: copy.register.reviewHeading });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText("Ana Sintética")).toBeTruthy();
    expect(screen.getByText("Hotel Sol Bávaro")).toBeTruthy();
    expect(screen.getByText("Voucher, Mensaje")).toBeTruthy();
    expect(backend.writes(REGISTER)).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: copy.register.backToEdit }));
    expect(screen.getByLabelText<HTMLInputElement>(copy.register.leadName).value).toBe(
      "Ana Sintética",
    );
    await userEvent.click(screen.getByRole("button", { name: copy.register.review }));
    await userEvent.click(await screen.findByRole("button", { name: copy.register.confirm }));

    expect(await screen.findByText(copy.detail.declaredHeading)).toBeTruthy();
    const body = backend.writes(REGISTER)[0]?.body as OperationUnplannedServiceInput;
    expect(body).toMatchObject({
      operation_id: expect.stringMatching(uuid),
      expected_revision: 0,
      scheduled_at: "2026-12-20T14:15:00-04:00",
      evidence: { available: true, kinds: ["voucher", "message"], note: null },
    });
    expect(router.state.location.href).toBe(`/app/operaciones/${body.operation_id}`);
    // The random identifier may contain the digits of the phone.
    expect(addresses.join(" ").replaceAll(body.operation_id, "")).not.toMatch(/Ana|809|Supervis/i);
    expect(document.title).not.toContain("Ana");
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("Ana");
  }, 20_000);

  it("retries an uncertain registration with the same identifier and blocks edits meanwhile", async () => {
    const backend = createUnplannedBackend({});
    open("/app/operaciones/registrar", backend);
    await screen.findByRole("button", { name: copy.register.review });
    await fillRegistration();
    await userEvent.click(screen.getByRole("radio", { name: copy.register.evidenceNone }));
    await userEvent.click(screen.getByRole("button", { name: copy.register.review }));
    backend.failNext(REGISTER);
    await userEvent.click(await screen.findByRole("button", { name: copy.register.confirm }));
    await userEvent.click(
      await screen.findByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    expect(await screen.findByText(copy.detail.declaredHeading)).toBeTruthy();
    const [first, second, ...rest] = backend.writes(REGISTER);
    expect(second?.body).toEqual(first?.body);
    expect(rest).toEqual([]);
    expect(backend.services.size).toBe(1);
  }, 20_000);

  it("explains a refused registration without losing the draft", async () => {
    const backend = createUnplannedBackend({});
    open("/app/operaciones/registrar", backend);
    await screen.findByRole("button", { name: copy.register.review });
    await fillRegistration();
    await userEvent.click(screen.getByRole("radio", { name: copy.register.evidenceNone }));
    await userEvent.click(screen.getByRole("button", { name: copy.register.review }));
    backend.failNext(REGISTER, { status: 422, code: "validation_failed" });
    await userEvent.click(await screen.findByRole("button", { name: copy.register.confirm }));
    const alert = await screen.findByText(copy.register.rejected422);
    await waitFor(() => expect(document.activeElement).toBe(alert.parentElement));
    await userEvent.click(screen.getByRole("button", { name: copy.register.backToEdit }));
    expect(screen.getByLabelText<HTMLInputElement>(copy.register.leadName).value).toBe(
      "Ana Sintética",
    );
  }, 20_000);
});

describe("regularization", () => {
  it("shows what was declared, by whom it was authorized and what is unverified", async () => {
    open(DETAIL, createUnplannedBackend({ services: [goShowService()] }));
    expect(await screen.findByText("Agencia Declarada (sin verificar)")).toBeTruthy();
    expect(screen.getByText(copy.register.authorizedBy).nextElementSibling?.textContent).toBe(
      "Supervisión de turno",
    );
    await waitFor(() =>
      expect(
        screen.getByText(copy.detail.registeredByLabel).nextElementSibling?.textContent,
      ).toMatch(/Despacho RD/),
    );
    expect(screen.getByText("Autorización declarada: Vuelo ya en pista")).toBeTruthy();
    expect(screen.getByText("Vuelo ya en pista")).toBeTruthy();
    expect(screen.getByText("Voucher, Confirmación verbal")).toBeTruthy();
    expect(screen.queryByRole("link", { name: es.operations.actions.viewReservation })).toBeNull();
  });

  it("investigates with the regularization revision, never the mission's, and returns focus", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("investigate");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole("textbox", { name: /Motivo/ })),
    );
    await confirm(dialog, "investigate");
    expect(await within(dialog).findByText(es.operations.validation.reasonRequired)).toBeTruthy();
    await typeReason(dialog, "Llamar a la agencia");
    await confirm(dialog, "investigate");
    expect(await screen.findByText(copy.history.investigating)).toBeTruthy();
    expect(backend.writes(REGULARIZE).map((request) => request.body)).toEqual([
      {
        operation_id: expect.stringMatching(uuid),
        expected_revision: 1,
        target_status: "investigating",
        reason: "Llamar a la agencia",
      },
    ]);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: copy.detail.regularizationHeading }),
      ),
    );
  });

  it("rejects with a resolution, warns about the board and reopens unassigned", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("reject");
    expect(within(dialog).getByText(copy.dialogs.descriptions.reject)).toBeTruthy();
    await typeReason(dialog, "Nadie lo respalda");
    await confirm(dialog, "reject");
    expect(await within(dialog).findByText(copy.dialogs.resolutionRequired)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: /^Resolución/ }),
      "No se presta",
    );
    await confirm(dialog, "reject");
    expect(await screen.findByText("Resolución: No se presta")).toBeTruthy();
    expect(backend.writes(REGULARIZE)[0]?.body).toMatchObject({
      target_status: "rejected",
      resolution: "No se presta",
    });

    const reopen = await openAction("reopen");
    await typeReason(reopen, "Apareció el voucher");
    await confirm(reopen, "reopen");
    expect(await screen.findByText(copy.history.reopened)).toBeTruthy();
    const body = backend.writes(REGULARIZE)[1]?.body;
    expect(body).toMatchObject({ expected_revision: 2, target_status: "investigating" });
    expect(body).not.toHaveProperty("resolution");
  });

  it("links by choosing among every page of candidates, shows the differences and undoes the link", async () => {
    const candidates = [1, 2, 3].map((n) =>
      reservationService({
        id: `aaaa111${n}-1111-4111-8111-111111111111`,
        mission_id: `bbbb111${n}-1111-4111-8111-111111111111`,
        route_id: n === 3 ? ROUTE_ID : `dddd222${n}-1111-4111-8111-111111111111`,
        code: `R-010${n}`,
      }),
    );
    const backend = createUnplannedBackend({
      services: [
        goShowService(),
        ...candidates,
        reservationService({
          id: "aaaa1119-1111-4111-8111-111111111111",
          code: "R-0109",
          planning_status: "assigned",
        }),
      ],
      pageSize: 2,
    });
    // Only the administrator holds both modules; Operations alone never gets the link.
    open(DETAIL, backend, {
      ...withCapabilities(...opsMembership.capabilities, "reservations.view"),
      profile: "administrator",
    });
    const dialog = await openAction("link");
    expect(await within(dialog).findAllByRole("radio")).toHaveLength(3);
    expect(within(dialog).queryByText(/R-0109/)).toBeNull();
    expect(
      backend.requests
        .filter((request) => request.path === "/operations/services")
        .map((request) => new URLSearchParams(request.search).get("page") ?? "1"),
    ).toEqual(["1", "2"]);

    await typeReason(dialog, "Era su reserva");
    await confirm(dialog, "link");
    expect(await within(dialog).findByText(copy.dialogs.routeRequired)).toBeTruthy();
    const option = within(dialog).getByRole("radio", {
      name: /R-0103 · Mateo Santana.*15:00.*3 pax.*Aeropuerto Punta Cana → Hotel Sol Bávaro/,
    });
    await userEvent.click(option);
    await confirm(dialog, "link");

    expect(
      await screen.findByText(copy.detail.differences("fecha y hora, pasajeros")),
    ).toBeTruthy();
    expect(screen.getByText(/En la reserva: 3 pax/)).toBeTruthy();
    expect(screen.getByText(copy.detail.reservationApplies)).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: es.operations.actions.viewReservation }).length,
    ).toBeGreaterThan(0);
    expect(backend.writes(REGULARIZE)[0]?.body).toMatchObject({
      expected_revision: 1,
      target_status: "regularized",
      route_id: ROUTE_ID,
    });

    const undo = await openAction("undo");
    expect(within(undo).getByText(copy.dialogs.descriptions.undo)).toBeTruthy();
    backend.failNext(REGULARIZE, { status: 403, code: "access_denied" });
    await typeReason(undo, "Reserva equivocada");
    await confirm(undo, "undo");
    expect(await within(undo).findByText(copy.dialogs.undoForbidden)).toBeTruthy();
    backend.failNext(REGULARIZE, { status: 409, code: "invalid_transition" });
    await confirm(undo, "undo");
    expect(await within(undo).findByText(copy.dialogs.undoInvalid)).toBeTruthy();
    await confirm(undo, "undo");
    expect(await screen.findByText(copy.history.unlinked)).toBeTruthy();
  }, 20_000);

  it("hides the reservation link without Reservations access and forbids undoing a withdrawn link", async () => {
    const linked = {
      ...goShowService({
        regularization: { status: "regularized", resolution: null, revision: 2 },
      }),
      attention: [],
      closed: true,
      closed_cause: "reservation_cancelled" as const,
      code: "R-0101",
      holder_name: "Mateo Santana",
      route_id: ROUTE_ID,
      reservation_id: reservationService().reservation_id,
    };
    open(
      DETAIL,
      createUnplannedBackend({ services: [linked] }),
      withCapabilities("operations.view", "operations.dispatch"),
    );
    expect(await screen.findByText(copy.detail.undoBlocked)).toBeTruthy();
    expect(screen.queryByRole("button", { name: copy.actions.undo })).toBeNull();
    expect(screen.queryByRole("link", { name: es.operations.actions.viewReservation })).toBeNull();
  });

  it("says what Reservations must do when there is nothing to link", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("link");
    expect(await within(dialog).findByText(copy.dialogs.candidatesEmptyTitle)).toBeTruthy();
    expect(within(dialog).getByText(copy.dialogs.candidatesEmptyDescription)).toBeTruthy();
    const submit = within(dialog).getByRole<HTMLButtonElement>("button", {
      name: copy.actions.link,
    });
    expect(submit.disabled).toBe(true);
    backend.services.set(reservationService().id, reservationService());
    await userEvent.click(
      within(dialog).getByRole("button", { name: copy.dialogs.candidatesRefresh }),
    );
    expect(await within(dialog).findByRole("radio")).toBeTruthy();
  });

  it.each([
    ["route_not_linkable", copy.dialogs.routeNotLinkable],
    ["route_date_mismatch", copy.dialogs.routeDateMismatch],
  ])("explains %s, refreshes the list and keeps the reason", async (code, message) => {
    const backend = createUnplannedBackend({ services: [goShowService(), reservationService()] });
    open(DETAIL, backend);
    const dialog = await openAction("link");
    await userEvent.click(await within(dialog).findByRole("radio"));
    await typeReason(dialog, "Era su reserva");
    backend.failNext(REGULARIZE, { status: 409, code }, () =>
      backend.services.delete(reservationService().id),
    );
    await confirm(dialog, "link");
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect(await within(dialog).findByText(copy.dialogs.candidatesEmptyTitle)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: /Motivo/ }).value).toBe(
      "Era su reserva",
    );
  });

  it("reloads after a conflict, says what changed and sends the new revision", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("reject");
    await userEvent.type(within(dialog).getByRole("textbox", { name: /Resolución/ }), "Sin base");
    await typeReason(dialog, "Nadie lo respalda");
    backend.services.set(
      GO_SHOW_ID,
      goShowService({
        revision: 9,
        regularization: { status: "investigating", resolution: null, revision: 2 },
      }),
    );
    await confirm(dialog, "reject");
    expect(await within(dialog).findByText(copy.dialogs.conflictTitle)).toBeTruthy();
    const change = await within(dialog).findByRole("row", { name: /Regularización/ });
    expect(change.textContent).toContain("En investigación");
    expect(change.textContent).toContain("Pendiente");
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.dialogs.applyLatestRevision }),
    );
    await confirm(dialog, "reject");
    expect(await screen.findByText("Resolución: Sin base")).toBeTruthy();
    const bodies = backend
      .writes(REGULARIZE)
      .map((request) => request.body as { operation_id: string; expected_revision: number });
    expect(bodies.map((body) => body.expected_revision)).toEqual([1, 2]);
    expect(bodies[0]?.operation_id).not.toBe(bodies[1]?.operation_id);
  });

  it("does not insist when the conflict leaves the action without effect", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("investigate");
    await typeReason(dialog, "Llamar a la agencia");
    backend.services.set(
      GO_SHOW_ID,
      goShowService({
        regularization: { status: "investigating", resolution: null, revision: 2 },
      }),
    );
    await confirm(dialog, "investigate");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: es.operations.dialogs.applyLatestRevision,
      }),
    );
    expect(within(dialog).getByText(copy.dialogs.notApplicable("En investigación"))).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLButtonElement>("button", { name: copy.actions.investigate })
        .disabled,
    ).toBe(true);
  });

  it("retries an uncertain regularization with the same identifier and applies it once", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("investigate");
    await typeReason(dialog, "Llamar a la agencia");
    backend.failNext(REGULARIZE);
    await confirm(dialog, "investigate");
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: es.patterns.form.uncertainRetryOriginal,
      }),
    );
    expect(await screen.findByText(copy.history.investigating)).toBeTruthy();
    const [first, second] = backend.writes(REGULARIZE);
    expect(second?.body).toEqual(first?.body);
    expect(backend.services.get(GO_SHOW_ID)?.unplanned?.regularization.revision).toBe(2);
  });

  it("shows reload failure explanation with Retry button after a 409 conflict and applies latest once retry succeeds", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    let failConflictReload = false;
    open(DETAIL, backend, opsMembership, (method, url, runDefault) => {
      if (
        method === "GET" &&
        url.pathname === `/api/apollo/v1/operations/services/${GO_SHOW_ID}` &&
        failConflictReload
      ) {
        return { status: 503, body: { error: { code: "unavailable", message: "No disponible" } } };
      }
      return runDefault();
    });

    const dialog = await openAction("investigate");
    await typeReason(dialog, "Llamar a la agencia");
    backend.services.set(
      GO_SHOW_ID,
      goShowService({
        revision: 9,
        regularization: { status: "investigating", resolution: null, revision: 2 },
      }),
    );
    failConflictReload = true;
    await confirm(dialog, "investigate");

    expect(await within(dialog).findByText(copy.dialogs.conflictTitle)).toBeTruthy();
    expect(await within(dialog).findByText(copy.dialogs.conflictReloadFailed)).toBeTruthy();
    const retryBtn = within(dialog).getByRole("button", { name: es.catalog.actions.retry });
    failConflictReload = false;
    await userEvent.click(retryBtn);

    expect(
      await within(dialog).findByRole("button", {
        name: es.operations.dialogs.applyLatestRevision,
      }),
    ).toBeTruthy();
    const change = await within(dialog).findByRole("row", { name: /Regularización/ });
    expect(change.textContent).toContain("En investigación");
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.dialogs.applyLatestRevision }),
    );
    expect(within(dialog).getByText(copy.dialogs.notApplicable("En investigación"))).toBeTruthy();
  });

  it("explains 403 on undo without assuming branch mismatch as the sole cause", async () => {
    const linked = {
      ...goShowService({
        regularization: { status: "regularized", resolution: null, revision: 2 },
      }),
      attention: [],
      closed: false,
      closed_cause: null,
      code: "R-0101",
      holder_name: "Mateo Santana",
      route_id: ROUTE_ID,
      reservation_id: reservationService().reservation_id,
    };
    const backend = createUnplannedBackend({ services: [linked] });
    open(DETAIL, backend);
    const undo = await openAction("undo");
    backend.failNext(REGULARIZE, { status: 403, code: "access_denied" });
    await typeReason(undo, "Permiso cambiado");
    await confirm(undo, "undo");

    const feedback = await within(undo).findByText(copy.dialogs.undoForbidden);
    expect(feedback.textContent).not.toContain("Este servicio lo registró otra sucursal");
    expect(feedback.textContent).toContain("permisos");
    expect(feedback.textContent).toContain("sucursal");
  });

  it("caps loadCandidates at 20 pages and displays a partial-list notice when more pages remain", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    const servicePagesRequested: number[] = [];
    open(DETAIL, backend, opsMembership, (method, url, runDefault) => {
      if (
        method === "GET" &&
        url.pathname === "/api/apollo/v1/operations/services" &&
        url.searchParams.get("planning_status") === "unassigned"
      ) {
        const page = Number(url.searchParams.get("page") ?? "1");
        servicePagesRequested.push(page);
        const routeNum = String(page).padStart(2, "0");
        return {
          status: 200,
          body: {
            data: [
              reservationService({
                id: `aaaa1111-1111-4111-8111-1111111111${routeNum}`,
                mission_id: `bbbb1111-1111-4111-8111-1111111111${routeNum}`,
                route_id: `dddd1111-1111-4111-8111-1111111111${routeNum}`,
                code: `R-20${routeNum}`,
              }),
            ],
            page,
            has_more: true,
            as_of: NOW,
          },
        };
      }
      return runDefault();
    });

    const dialog = await openAction("link");
    expect(await within(dialog).findAllByRole("radio")).toHaveLength(20);
    expect(servicePagesRequested).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(within(dialog).getByText(copy.dialogs.candidatesPartialNotice(20))).toBeTruthy();
  });

  it("explains 404 when regularizing and keeps the written reason", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("investigate");
    await typeReason(dialog, "Confirmar con aeropuerto");
    backend.failNext(REGULARIZE, { status: 404, code: "not_found" });
    await confirm(dialog, "investigate");

    expect(await within(dialog).findByText(es.operations.dialogs.notInBranch404)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: /Motivo/ }).value).toBe(
      "Confirmar con aeropuerto",
    );
  });

  it("explains 403 on investigate and keeps the written reason", async () => {
    const backend = createUnplannedBackend({ services: [goShowService()] });
    open(DETAIL, backend);
    const dialog = await openAction("investigate");
    await typeReason(dialog, "Sin acceso tras cambio");
    backend.failNext(REGULARIZE, { status: 403, code: "access_denied" });
    await confirm(dialog, "investigate");

    expect(await within(dialog).findByText(copy.dialogs.forbidden)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: /Motivo/ }).value).toBe(
      "Sin acceso tras cambio",
    );
  });
});

describe("service that is not found", () => {
  it("gives the page a level 1 heading and the way back", async () => {
    open(DETAIL, createUnplannedBackend({ services: [] }));
    expect(
      await screen.findByRole("heading", { level: 1, name: es.operations.notFoundTitle }),
    ).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(es.operations.notFoundDescription)).toBeTruthy();
    expect(screen.getByRole("link", { name: es.operations.actions.backToBoard })).toBeTruthy();
  });
});
