// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assignedToReview,
  goShowService,
  opsMembership,
  reservationService,
  routeChangedHistory,
} from "../e2e/unplanned-fixture";
import type { OperationMissionEvent, OperationsApi } from "../src/api/operations-api";
import { OperationActionDialogHost } from "../src/features/operations/OperationActionDialogs";
import { PendingRouteChange } from "../src/features/operations/PendingRouteChange";
import { es } from "../src/i18n/es";

const copy = es.operations;
const service = reservationService({ revision: 3, ...assignedToReview });
const history = routeChangedHistory(service, ["scheduled_at", "passengers"]);
const page = (data: readonly OperationMissionEvent[], has_more = false) => ({
  data,
  page: 1,
  has_more,
  as_of: service.as_of,
});

afterEach(cleanup);

function renderNotice(
  getServiceEvents: OperationsApi["getServiceEvents"],
  initial: typeof service | ReturnType<typeof goShowService> = service,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (current: typeof initial) => (
    <QueryClientProvider client={queryClient}>
      <PendingRouteChange
        operationsApi={{ getServiceEvents } as unknown as OperationsApi}
        membership={opsMembership}
        service={current}
      />
    </QueryClientProvider>
  );
  const view = render(tree(initial));
  return { update: (current: typeof initial) => view.rerender(tree(current)) };
}

function renderAction(
  kind: "route_review" | "unassign" | "complete" | "return_to_pending",
  getServiceEvents: OperationsApi["getServiceEvents"] = async () => page(history),
) {
  const operationsApi = {
    getService: async () => service,
    getServiceEvents,
    getMissionResources: async () => ({
      mission_id: service.mission_id,
      revision: service.revision,
      scheduled_at: service.scheduled_at,
      passengers: 3,
      overlap_minutes: 60,
      drivers: [],
      vehicles: [],
    }),
  } as unknown as OperationsApi;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <OperationActionDialogHost
        action={{ kind, serviceId: service.id }}
        operationsApi={operationsApi}
        membership={opsMembership}
        csrfToken="csrf-synth"
        onClose={vi.fn()}
        onSwitchAction={vi.fn()}
        onCompleted={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return screen.findByRole("alertdialog");
}

describe("what changed in the reservation of an assigned transfer", () => {
  it("names the fields that the transfer changed, also for a linked go-show", async () => {
    renderNotice(async () => page(history));
    expect(await screen.findByText("Cambió la hora y los pasajeros")).toBeTruthy();
    cleanup();

    const goShow = goShowService({ revision: 3, ...assignedToReview });
    renderNotice(async () => page(routeChangedHistory(goShow, ["flight", "lead_name"])), goShow);
    expect(await screen.findByText("Cambió el vuelo y el encargado")).toBeTruthy();
  });

  it("says that the history is loading, and never that nothing changed", async () => {
    let answer: (value: ReturnType<typeof page>) => void = () => {};
    renderNotice(() => new Promise((resolve) => (answer = resolve)));
    expect(screen.getByText(copy.routeChangedHistoryLoading)).toBeTruthy();
    expect(screen.queryByText(copy.routeChangedHistorySilent)).toBeNull();
    answer(page(history));
    expect(await screen.findByText("Cambió la hora y los pasajeros")).toBeTruthy();
    expect(screen.queryByText(copy.routeChangedHistoryLoading)).toBeNull();
  });

  it("says that the history failed and recovers with a retry", async () => {
    const getServiceEvents = vi
      .fn<OperationsApi["getServiceEvents"]>()
      .mockRejectedValueOnce(new Error("Sin conexión"))
      .mockResolvedValue(page(history));
    renderNotice(getServiceEvents);
    expect(await screen.findByText(copy.routeChangedHistoryError)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
    expect(await screen.findByText("Cambió la hora y los pasajeros")).toBeTruthy();
    expect(screen.queryByText(copy.routeChangedHistoryError)).toBeNull();
  });

  it("admits when the history does not tell the change or does not reach it", async () => {
    renderNotice(async () => page([]));
    expect(await screen.findByText(copy.routeChangedHistorySilent)).toBeTruthy();
    cleanup();

    renderNotice(async () => page(history.slice(0, 1), true));
    expect(
      await screen.findByText(copy.routeChangedPartialSummary("Cambió la hora y los pasajeros")),
    ).toBeTruthy();
    expect(screen.getByText(copy.routeChangedPartialNotice)).toBeTruthy();
  });

  it("reads the history again when the service moves to another revision", async () => {
    const newer = { ...service, revision: 4 };
    const getServiceEvents = vi
      .fn<OperationsApi["getServiceEvents"]>()
      .mockResolvedValueOnce(page(history))
      .mockResolvedValue(page(routeChangedHistory(newer, ["origin"])));
    const view = renderNotice(getServiceEvents);
    await screen.findByText("Cambió la hora y los pasajeros");
    view.update(newer);
    expect(await screen.findByText("Cambió el origen")).toBeTruthy();
    expect(getServiceEvents).toHaveBeenCalledTimes(2);
  });

  it("shows the change in the review dialog, and a failed history does not block the decision", async () => {
    const dialog = await renderAction("route_review");
    expect(await within(dialog).findByText("Cambió la hora y los pasajeros")).toBeTruthy();
    cleanup();

    const failed = await renderAction("route_review", async () => {
      throw new Error("Sin conexión");
    });
    expect(await within(failed).findByText(copy.routeChangedHistoryError)).toBeTruthy();
    expect(
      within(failed).getByRole("button", { name: copy.actions.changeAssignment }),
    ).toHaveProperty("disabled", false);
  });
});

describe("hint of the reason", () => {
  it.each([
    ["route_review", copy.dialogs.reasonOptionalHint, copy.dialogs.reasonHint],
    ["unassign", copy.dialogs.reasonOptionalHint, copy.dialogs.reasonHint],
    ["complete", copy.dialogs.reasonOptionalHint, copy.dialogs.reasonHint],
    ["return_to_pending", copy.dialogs.reasonHint, copy.dialogs.reasonOptionalHint],
  ] as const)(
    "%s asks for a minimum only when the reason is required",
    async (kind, shown, hidden) => {
      const dialog = await renderAction(kind);
      await waitFor(() => expect(within(dialog).getByText(shown)).toBeTruthy());
      expect(within(dialog).queryByText(hidden)).toBeNull();
    },
  );
});
