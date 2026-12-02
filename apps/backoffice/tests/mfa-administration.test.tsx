// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler, useLayoutEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { IdentityApiError } from "../src/api/identity-api";
import {
  createMfaAdministrationApi,
  type MfaAdministrationApi,
  MfaAdministrationError,
} from "../src/api/mfa-administration-api";
import { AdministrationQueries } from "../src/features/identity/AdministrationQueries";
import { AdministrationWorkspace } from "../src/features/identity/AdministrationWorkspace";
import { MfaRecoveryAdministration } from "../src/features/identity/MfaRecoveryAdministration";
import { useMfaAdministration } from "../src/features/identity/use-mfa-administration";
import { administrator, concession } from "./administration-editor-fixture";

const target = { user_id: 2, name: "Cuenta sintética", email: "target@example.invalid" };
const state = { user_id: 2, revision: 3, pending: false };
const token = "a".repeat(64);
const receipt = () => ({
  user_id: 2,
  revision: 4,
  authorization_token: token,
  replayed: false,
  expires_at: new Date(Date.now() + 600000)
    .toISOString()
    .replace("000Z", "000000Z")
    .replace(/(\.\d{3})Z$/, "$1000Z"),
});
function api(): MfaAdministrationApi {
  return {
    status: vi.fn().mockResolvedValue(state),
    authorize: vi.fn().mockImplementation(async () => receipt()),
  };
}
function mount(mfa = api()) {
  const close = vi.fn();
  const failure = vi.fn();
  const verifyAccess = vi.fn().mockRejectedValue(new IdentityApiError("api", 403, "access_denied"));
  const props = {
    api: mfa,
    actor: administrator,
    target,
    csrf: "csrf",
    onClose: close,
    onFailure: failure,
    verifyAccess,
  };
  return {
    ...render(<MfaRecoveryAdministration {...props} />),
    props,
    mfa,
    close,
    failure,
    verifyAccess,
  };
}
async function prepare() {
  await screen.findByLabelText("Motivo de la recuperación MFA");
  await userEvent.type(
    screen.getByLabelText("Motivo de la recuperación MFA"),
    "Verificación presencial\nConstancia sintética",
  );
  await userEvent.type(screen.getByLabelText("Referencia de la constancia"), "SYNTHETIC-ONLY");
  await userEvent.click(
    screen.getByLabelText(/Verifiqué personalmente la identidad fuera del ERP/),
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar autorización MFA" }));
  return screen.findByRole("button", { name: "Confirmar autorización MFA" });
}
async function authorize() {
  await userEvent.click(await prepare());
  await screen.findByText(token, { exact: true });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function mountWorkspace(mfa = api()) {
  const empty = { data: [], page: 1, has_more: false };
  const directory = {
    ...empty,
    data: [{ ...concession, user: { ...target, active: true } }],
  };
  const queries = {
    directory: vi.fn().mockResolvedValue(directory),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const failure = vi.fn();
  const verifyAccess = vi.fn<(signal: AbortSignal) => Promise<void>>().mockResolvedValue(undefined);
  render(
    <AdministrationWorkspace
      queries={queries}
      writes={{ invite: vi.fn(), create: vi.fn(), revise: vi.fn() }}
      mfaApi={mfa}
      actor={administrator}
      csrf="csrf"
      onFailure={failure}
      verifyMfaAccess={verifyAccess}
    />,
  );
  return { mfa, queries, failure, verifyAccess };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("requires personally verified identity and an explicit review before one frozen POST", async () => {
  const view = mount();
  await screen.findByLabelText("Motivo de la recuperación MFA");
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Autorizar recuperación MFA" }),
  );
  expect(view.mfa.authorize).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Revisar autorización MFA" }).hasAttribute("disabled"),
  ).toBe(true);
  await userEvent.click(await prepare());
  await screen.findByText(token, { exact: true });
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
  const [actor, csrf, input, signal] = vi.mocked(view.mfa.authorize).mock.calls[0];
  expect(actor).toEqual(administrator);
  expect(csrf).toBe("csrf");
  expect(signal).toBeInstanceOf(AbortSignal);
  expect(input).toMatchObject({
    user_id: 2,
    expected_revision: 3,
    reason: "Verificación presencial\nConstancia sintética",
    evidence_reference: "SYNTHETIC-ONLY",
  });
  expect(input.operation_id).toMatch(/^[a-f0-9-]{36}$/);
  expect(Object.isFrozen(input)).toBe(true);
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

it.each(["reservations", "operations", "sales", "finance"] as const)(
  "denies profile %s without consulting private state",
  (profile) => {
    const mfa = api();
    render(
      <MfaRecoveryAdministration
        api={mfa}
        actor={{ ...administrator, profile }}
        target={target}
        csrf="csrf"
        onClose={vi.fn()}
        onFailure={vi.fn()}
        verifyAccess={vi.fn()}
      />,
    );
    expect(mfa.status).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
  },
);

it("denies branch authority, missing capability and self without GET", () => {
  for (const actor of [
    { ...administrator, capabilities: [] },
    { ...administrator, scope: { ...administrator.scope, branch_id: "branch-a" } },
  ]) {
    const mfa = api();
    const view = render(
      <MfaRecoveryAdministration
        api={mfa}
        actor={actor}
        target={target}
        csrf="csrf"
        onClose={vi.fn()}
        onFailure={vi.fn()}
        verifyAccess={vi.fn()}
      />,
    );
    expect(mfa.status).not.toHaveBeenCalled();
    view.unmount();
  }
  const mfa = api();
  render(
    <MfaRecoveryAdministration
      api={mfa}
      actor={administrator}
      actorUserId={2}
      target={target}
      csrf="csrf"
      onClose={vi.fn()}
      onFailure={vi.fn()}
      verifyAccess={vi.fn()}
    />,
  );
  expect(mfa.status).not.toHaveBeenCalled();
});

it("rejects byte overflow/reference controls without preparing or sending an intent", async () => {
  const view = mount();
  await screen.findByLabelText("Motivo de la recuperación MFA");
  fireEvent.change(screen.getByLabelText("Motivo de la recuperación MFA"), {
    target: { value: "é".repeat(1001) },
  });
  fireEvent.change(screen.getByLabelText("Referencia de la constancia"), {
    target: { value: "SYNTHETIC" },
  });
  await userEvent.click(screen.getByLabelText(/Verifiqué personalmente/));
  await userEvent.click(screen.getByRole("button", { name: "Revisar autorización MFA" }));
  expect(screen.getByRole("alert").textContent).toMatch(/2000 bytes/);
  expect(view.mfa.authorize).not.toHaveBeenCalled();
});

it.each([" leading reason", "reason trailing "])(
  "requires canonical constance without silently trimming: %s",
  async (reason) => {
    const view = mount();
    await screen.findByLabelText("Motivo de la recuperación MFA");
    fireEvent.change(screen.getByLabelText("Motivo de la recuperación MFA"), {
      target: { value: reason },
    });
    fireEvent.change(screen.getByLabelText("Referencia de la constancia"), {
      target: { value: "SYNTHETIC" },
    });
    await userEvent.click(screen.getByLabelText(/Verifiqué personalmente/));
    await userEvent.click(screen.getByRole("button", { name: "Revisar autorización MFA" }));
    expect(screen.getByRole("alert").textContent).toMatch(/sin espacios/);
    expect(
      (screen.getByLabelText("Motivo de la recuperación MFA") as HTMLTextAreaElement).value,
    ).toBe(reason);
    expect(view.mfa.authorize).not.toHaveBeenCalled();
  },
);

it("prevents duplicate dispatch and focuses progress outside busy containers", async () => {
  const view = mount();
  const pending = deferred<ReturnType<typeof receipt>>();
  vi.mocked(view.mfa.authorize).mockReturnValue(pending.promise);
  const button = await prepare();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
  const progress = screen.getByRole("status");
  expect(document.activeElement).toBe(progress);
  expect(progress.closest("fieldset,[aria-busy=true]")).toBeNull();
  await act(async () => pending.resolve(receipt()));
  await screen.findByText(token, { exact: true });
});

it("reconciles uncertainty only on explicit action with the same UUID and immutable intent", async () => {
  const view = mount();
  vi.mocked(view.mfa.authorize)
    .mockRejectedValueOnce(new MfaAdministrationError("unavailable", true))
    .mockResolvedValueOnce({ ...receipt(), authorization_token: null, replayed: true });
  await userEvent.click(await prepare());
  await screen.findByRole("alert");
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(token)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Reconciliar la misma autorización" }));
  await screen.findByText(/El replay no recupera el secreto/);
  expect(view.mfa.authorize).toHaveBeenCalledTimes(2);
  expect(vi.mocked(view.mfa.authorize).mock.calls[1][2]).toBe(
    vi.mocked(view.mfa.authorize).mock.calls[0][2],
  );
  expect(screen.queryByText(token)).toBeNull();
});

it.each([408, 429])(
  "keeps the original intent after HTTP %s interrupts reconciliation",
  async (status) => {
    const transport = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("lost response"))
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              code: status === 429 ? "too_many_attempts" : "service_unavailable",
              message: "Solicitud interrumpida.",
            },
          },
          { status },
        ),
      )
      .mockImplementationOnce(async () =>
        Response.json({
          data: { ...receipt(), authorization_token: null, replayed: true },
        }),
      );
    const mfa = createMfaAdministrationApi("https://apollo.example.invalid", transport);
    mount({ ...mfa, status: api().status });

    await userEvent.click(await prepare());
    const reconcile = { name: "Reconciliar la misma autorización" };
    await userEvent.click(await screen.findByRole("button", reconcile));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      status === 429 ? /Espera.*límite/ : /Resultado no verificado/,
    );
    expect(screen.queryByRole("button", { name: "Preparar una autorización nueva" })).toBeNull();
    await userEvent.click(screen.getByRole("button", reconcile));
    await screen.findByText(/Resultado reconciliado/);
    const bodies = await Promise.all(
      transport.mock.calls.map(([request]) => (request as Request).json()),
    );
    expect(bodies).toHaveLength(3);
    expect(bodies[0].operation_id).toMatch(/^[a-f0-9-]{36}$/);
    expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
  },
);

it("retains the same authorization when closing is attempted during dispatch or uncertainty", async () => {
  const view = mount();
  const pending = deferred<ReturnType<typeof receipt>>();
  vi.mocked(view.mfa.authorize)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new MfaAdministrationError("unavailable", true))
    .mockResolvedValueOnce({ ...receipt(), authorization_token: null, replayed: true });
  await userEvent.click(await prepare());
  const close = screen.getByRole("button", { name: "Cerrar recuperación MFA" });
  expect((close as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(close);
  expect(view.close).not.toHaveBeenCalled();
  expect(vi.mocked(view.mfa.authorize).mock.calls[0][3]?.aborted).toBe(false);
  // A protocol error after a committed request remains uncertain, not safely cancelled.
  await act(async () => pending.resolve({ ...receipt(), user_id: 999 }));
  await screen.findByRole("button", { name: "Reconciliar la misma autorización" });
  expect((close as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(close);
  expect(view.close).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reconciliar la misma autorización" }));
  await screen.findByRole("button", { name: "Reconciliar la misma autorización" });
  await userEvent.click(screen.getByRole("button", { name: "Reconciliar la misma autorización" }));
  await screen.findByText(/El replay no recupera el secreto/);
  const commands = vi.mocked(view.mfa.authorize).mock.calls.map((call) => call[2]);
  expect(commands).toHaveLength(3);
  expect(commands[1]).toBe(commands[0]);
  expect(commands[2]).toBe(commands[0]);
  expect((close as HTMLButtonElement).disabled).toBe(false);
  await userEvent.click(close);
  expect(view.close).toHaveBeenCalledTimes(1);
});

it.each([
  {
    label: "revoked",
    active: false,
    starts_at: "2026-10-01T00:00:00+00:00",
    ends_at: null,
    offered: false,
  },
  {
    label: "future",
    active: true,
    starts_at: "2026-10-20T00:00:00+00:00",
    ends_at: null,
    offered: false,
  },
  {
    label: "expired",
    active: true,
    starts_at: "2026-10-01T00:00:00+00:00",
    ends_at: "2026-10-18T00:00:00+00:00",
    offered: false,
  },
  {
    label: "ends now",
    active: true,
    starts_at: "2026-10-01T00:00:00+00:00",
    ends_at: "2026-10-19T00:00:00+00:00",
    offered: false,
  },
  {
    label: "starts now",
    active: true,
    starts_at: "2026-10-19T00:00:00+00:00",
    ends_at: null,
    offered: true,
  },
  {
    label: "current finite",
    active: true,
    starts_at: "2026-10-01T00:00:00+00:00",
    ends_at: "2026-10-20T00:00:00+00:00",
    offered: true,
  },
])(
  "offers MFA recovery only for a current membership: $label",
  async ({ offered, active, starts_at, ends_at }) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-19T00:00:00Z"));
    const recovery = vi.fn();
    const empty = { data: [], page: 1, has_more: false };
    render(
      <AdministrationQueries
        api={{
          directory: vi.fn().mockResolvedValue({
            ...empty,
            data: [
              {
                ...concession,
                active,
                starts_at,
                ends_at,
                user: { name: target.name, email: target.email, active: true },
              },
            ],
          }),
          history: vi.fn().mockResolvedValue(empty),
          security: vi.fn().mockResolvedValue(empty),
        }}
        actor={administrator}
        actorUserId={1}
        onFailure={vi.fn()}
        onMfaRecovery={recovery}
      />,
    );
    await screen.findByText(target.name);
    const action = screen.queryByRole("button", { name: /^Autorizar recuperación MFA de/ });
    expect(action !== null).toBe(offered);
    if (action) {
      await userEvent.click(action);
      expect(recovery).toHaveBeenCalledWith(target);
    } else expect(recovery).not.toHaveBeenCalled();
  },
);

it("does not start recovery if the displayed membership expired before the click", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-19T00:00:00Z"));
  const recovery = vi.fn();
  const empty = { data: [], page: 1, has_more: false };
  render(
    <AdministrationQueries
      api={{
        directory: vi.fn().mockResolvedValue({
          ...empty,
          data: [
            {
              ...concession,
              ends_at: "2026-10-19T00:01:00+00:00",
              user: { name: target.name, email: target.email, active: true },
            },
          ],
        }),
        history: vi.fn().mockResolvedValue(empty),
        security: vi.fn().mockResolvedValue(empty),
      }}
      actor={administrator}
      actorUserId={1}
      onFailure={vi.fn()}
      onMfaRecovery={recovery}
    />,
  );
  const action = await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ });
  clock.mockReturnValue(Date.parse("2026-10-19T00:01:00Z"));
  await userEvent.click(action);
  expect(recovery).not.toHaveBeenCalled();
  expect(
    screen.getByText(/ya no está vigente.*Actualiza el directorio/).closest('[aria-live="polite"]'),
  ).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Actualizar consulta" }));
});

it.each([false, true])(
  "blocks administrative reads while retaining the intent (pending read: %s)",
  async (pendingRead) => {
    const { mfa, queries, failure } = mountWorkspace();
    const write = deferred<ReturnType<typeof receipt>>();
    const read = deferred<void>();
    vi.mocked(mfa.authorize)
      .mockReturnValueOnce(write.promise)
      .mockResolvedValueOnce({ ...receipt(), authorization_token: null, replayed: true });
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    const confirm = await prepare();
    const directory = screen.getByRole("button", { name: "Directorio" });
    const events = screen.getByRole("button", { name: "Eventos de seguridad" });
    const history = screen.getByRole("button", { name: /^Ver historial de/ });
    const refresh = screen.getByRole("button", { name: "Actualizar consulta" });
    if (pendingRead) {
      queries.directory.mockImplementationOnce(async () => {
        await read.promise;
        throw new IdentityApiError("unavailable");
      });
      await userEvent.click(refresh);
      expect(await screen.findByText("Cargando consulta administrativa…")).toBeTruthy();
    }
    await userEvent.click(confirm);
    if (pendingRead) {
      await act(async () => read.resolve());
      expect(await screen.findByText(/Consulta no disponible/)).toBeTruthy();
    }
    expect(failure).not.toHaveBeenCalled();
    const controls = pendingRead ? [directory, events] : [directory, events, history, refresh];
    for (const control of controls) {
      expect(control.matches(":disabled")).toBe(true);
      await userEvent.click(control);
    }
    expect(queries.directory).toHaveBeenCalledTimes(pendingRead ? 2 : 1);
    expect(queries.security).not.toHaveBeenCalled();
    expect(queries.history).not.toHaveBeenCalled();
    await act(async () => write.resolve({ ...receipt(), user_id: 999 }));
    const reconcile = await screen.findByRole("button", {
      name: "Reconciliar la misma autorización",
    });
    for (const control of controls) expect(control.matches(":disabled")).toBe(true);
    await userEvent.click(reconcile);
    await screen.findByText(/Resultado reconciliado/);
    expect(vi.mocked(mfa.authorize).mock.calls[1][2]).toBe(
      vi.mocked(mfa.authorize).mock.calls[0][2],
    );
    expect(directory.matches(":disabled")).toBe(false);
  },
);

it.each(["GET", "POST"])(
  "keeps verified administration after a target-specific %s denial",
  async (method) => {
    const mfa = api();
    if (method === "GET") {
      vi.mocked(mfa.status).mockRejectedValueOnce(
        new IdentityApiError("api", 403, "access_denied"),
      );
    } else {
      vi.mocked(mfa.authorize).mockRejectedValueOnce(
        new MfaAdministrationError("api", false, 403, "access_denied"),
      );
    }
    const { queries, failure, verifyAccess } = mountWorkspace(mfa);
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    if (method === "POST") await userEvent.click(await prepare());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "No se puede autorizar la recuperación MFA de esta cuenta.",
    );
    expect(queries.directory).toHaveBeenCalledTimes(1);
    expect(verifyAccess).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(failure).not.toHaveBeenCalled();
    expect(mfa.authorize).toHaveBeenCalledTimes(method === "POST" ? 1 : 0);
  },
);

it.each([
  ["directory", "submitting", 401, "unauthenticated"],
  ["history", "submitting", 419, "csrf_mismatch"],
  ["security", "uncertain", 401, "unauthenticated"],
  ["directory", "receipt", 419, "csrf_mismatch"],
] as const)(
  "retires the workspace after %s confirms authority loss during %s",
  async (kind, phase, status, code) => {
    const { mfa, queries, failure } = mountWorkspace();
    const read = deferred<never>();
    const write = deferred<ReturnType<typeof receipt>>();
    queries[kind].mockReturnValueOnce(read.promise);
    vi.mocked(mfa.authorize).mockReturnValueOnce(write.promise);
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    const confirm = await prepare();
    const controls = {
      directory: "Actualizar consulta",
      history: /^Ver historial de/,
      security: "Eventos de seguridad",
    };
    await userEvent.click(screen.getByRole("button", { name: controls[kind] }));
    await userEvent.click(confirm);
    const signal = vi.mocked(mfa.authorize).mock.calls[0][3];
    if (phase === "receipt") {
      await act(async () => write.resolve(receipt()));
      await screen.findByText(token, { exact: true });
    } else if (phase === "uncertain") {
      await act(async () => write.reject(new MfaAdministrationError("unavailable", true)));
      await screen.findByRole("button", { name: "Reconciliar la misma autorización" });
    }
    const denial = new IdentityApiError("api", status, code);
    await act(async () => read.reject(denial));
    expect(failure).toHaveBeenCalledExactlyOnceWith(denial);
    if (phase === "submitting") {
      expect(signal?.aborted).toBe(true);
      await act(async () => write.resolve(receipt()));
    }
    expect(screen.queryByText(token, { exact: true })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Consultas administrativas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconciliar la misma autorización" })).toBeNull();
  },
);

it.each(["directory", "history", "security"] as const)(
  "keeps a visible receipt after a transient %s read failure",
  async (kind) => {
    const { queries, failure } = mountWorkspace();
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    await authorize();
    queries[kind].mockRejectedValueOnce(new IdentityApiError("unavailable"));
    const controls = {
      directory: "Actualizar consulta",
      history: /^Ver historial de/,
      security: "Eventos de seguridad",
    };
    await userEvent.click(screen.getByRole("button", { name: controls[kind] }));
    await screen.findByText(/Consulta no disponible/);
    expect(failure).not.toHaveBeenCalled();
    expect(screen.getByText(token, { exact: true })).toBeTruthy();
  },
);

it("keeps a confirmed MFA receipt across a successful directory refresh and releases it on close", async () => {
  const { mfa, queries } = mountWorkspace();
  await userEvent.click(
    await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
  );
  await authorize();
  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));
  await waitFor(() => expect(queries.directory).toHaveBeenCalledTimes(2));
  expect(screen.getByText(token, { exact: true })).toBeTruthy();
  expect(mfa.status).toHaveBeenCalledTimes(1);
  expect(mfa.authorize).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Cerrar recuperación MFA" }));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
});

it.each(["history", "security"] as const)(
  "withdraws a visible receipt when %s authority is lost despite a later successful directory read",
  async (kind) => {
    const { queries, failure, verifyAccess } = mountWorkspace();
    const context = deferred<void>();
    verifyAccess.mockReturnValueOnce(context.promise);
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    await authorize();

    const denied = new IdentityApiError("api", 403, "access_denied");
    queries[kind].mockRejectedValueOnce(denied);
    const control = kind === "history" ? /^Ver historial de/ : "Eventos de seguridad";
    await userEvent.click(screen.getByRole("button", { name: control }));
    await waitFor(() => expect(verifyAccess).toHaveBeenCalledOnce());
    const [signal] = verifyAccess.mock.calls[0];

    queries.directory.mockResolvedValueOnce({ data: [], page: 1, has_more: false });
    await userEvent.click(screen.getByRole("button", { name: "Directorio" }));
    await screen.findByText("No hay registros en esta página.");
    expect(queries.directory).toHaveBeenCalledTimes(2);
    expect(signal.aborted).toBe(false);
    await act(async () => context.reject(denied));

    expect(failure).toHaveBeenCalledExactlyOnceWith(denied);
    expect(screen.queryByText(token, { exact: true })).toBeNull();
  },
);

it("keeps the POST intent if the context lookup after 403 fails transiently", async () => {
  const view = mount();
  view.verifyAccess.mockRejectedValueOnce(new IdentityApiError("unavailable"));
  vi.mocked(view.mfa.authorize).mockRejectedValueOnce(
    new MfaAdministrationError("api", false, 403, "access_denied"),
  );
  await userEvent.click(await prepare());
  const reconcile = await screen.findByRole("button", {
    name: "Reconciliar la misma autorización",
  });
  expect(view.failure).not.toHaveBeenCalled();
  await userEvent.click(reconcile);
  await screen.findByText(token, { exact: true });
  const calls = vi.mocked(view.mfa.authorize).mock.calls;
  expect(calls[1][2]).toBe(calls[0][2]);
});

it.each(["unchanged", "changed", "unavailable"] as const)(
  "revalidates a 403 from a pending admin read with %s context",
  async (outcome) => {
    const { mfa, queries, failure, verifyAccess } = mountWorkspace();
    const read = deferred<never>();
    const write = deferred<ReturnType<typeof receipt>>();
    const context = deferred<void>();
    queries.history.mockReturnValueOnce(read.promise);
    verifyAccess.mockReturnValueOnce(context.promise);
    vi.mocked(mfa.authorize).mockReturnValueOnce(write.promise);
    await userEvent.click(
      await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ }),
    );
    const confirm = await prepare();
    await userEvent.click(screen.getByRole("button", { name: /^Ver historial de/ }));
    await userEvent.click(confirm);
    await act(async () => read.reject(new IdentityApiError("api", 403, "access_denied")));
    expect(verifyAccess).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(failure).not.toHaveBeenCalled();
    const changed = new IdentityApiError("api", 403, "access_denied");
    await act(async () => {
      if (outcome === "changed") context.reject(changed);
      else if (outcome === "unavailable") context.reject(new IdentityApiError("unavailable"));
      else context.resolve();
    });
    await act(async () => write.resolve(receipt()));
    if (outcome === "changed") {
      expect(failure).toHaveBeenCalledExactlyOnceWith(changed);
      expect(screen.queryByText(token, { exact: true })).toBeNull();
    } else {
      expect(failure).not.toHaveBeenCalled();
      expect(screen.getByText(token, { exact: true })).toBeTruthy();
    }
  },
);

it("allows a new review or close after an initial 413 from the transport", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: state }))
    .mockResolvedValueOnce(new Response(null, { status: 413 }))
    .mockResolvedValueOnce(Response.json({ data: state }));
  const view = mount(createMfaAdministrationApi("http://localhost", transport));
  await userEvent.click(await prepare());
  await screen.findByText(/servidor rechazó el tamaño/);
  const close = screen.getByRole<HTMLButtonElement>("button", { name: "Cerrar recuperación MFA" });
  expect(close.disabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Reconciliar la misma autorización" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Preparar una autorización nueva" }));
  await screen.findByLabelText("Motivo de la recuperación MFA");
  await userEvent.click(close);
  expect(view.close).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(3);
});

it("allows a new review or close after the limiter rejects the first dispatch", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: "too_many_attempts", message: "Límite de solicitudes." } },
        { status: 429 },
      ),
    );
  const mfa = createMfaAdministrationApi("http://localhost", transport);
  const view = mount({ ...mfa, status: api().status });
  await userEvent.click(await prepare());
  await screen.findByText(/Espera.*límite/);
  expect(screen.queryByRole("button", { name: "Reconciliar la misma autorización" })).toBeNull();
  expect(screen.getByRole("button", { name: "Preparar una autorización nueva" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Cerrar recuperación MFA" }));
  expect(view.close).toHaveBeenCalledOnce();
  expect(transport).toHaveBeenCalledOnce();
});

it("resolves an uncertain intent on conflict and requires a fresh GET and verification", async () => {
  const mfa = api();
  vi.mocked(mfa.authorize)
    .mockRejectedValueOnce(new MfaAdministrationError("unavailable", true))
    .mockRejectedValueOnce(new MfaAdministrationError("api", false, 409, "conflict"));
  vi.mocked(mfa.status)
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({ ...state, revision: 4 });
  mount(mfa);
  await userEvent.click(await prepare());
  await userEvent.click(
    await screen.findByRole("button", { name: "Reconciliar la misma autorización" }),
  );

  await screen.findByText(/Conflicto de revisión/);
  expect(screen.queryByRole("button", { name: "Reconciliar la misma autorización" })).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Cerrar recuperación MFA" }).disabled,
  ).toBe(false);
  expect(mfa.status).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Preparar una autorización nueva" }));
  const reason = await screen.findByLabelText<HTMLTextAreaElement>("Motivo de la recuperación MFA");
  expect(reason.value).toBe("");
  const verified = screen.getByLabelText<HTMLInputElement>(/Verifiqué personalmente/);
  expect(verified.checked).toBe(false);
  expect(mfa.status).toHaveBeenCalledTimes(2);

  vi.mocked(mfa.authorize).mockResolvedValueOnce({ ...receipt(), revision: 5 });
  await userEvent.click(await prepare());
  await screen.findByText(token, { exact: true });
  const [, , original] = vi.mocked(mfa.authorize).mock.calls[0];
  const [, , retry] = vi.mocked(mfa.authorize).mock.calls[1];
  const [, , renewed] = vi.mocked(mfa.authorize).mock.calls[2];
  expect(retry).toBe(original);
  expect(renewed.operation_id).not.toBe(original.operation_id);
  expect(renewed.expected_revision).toBe(4);
});

it.each([
  [413, undefined],
  [422, "validation_failed"],
  [403, "access_denied"],
] as const)(
  "keeps the original uncertain outcome after reconciliation HTTP %s",
  async (status, code) => {
    const view = mount();
    view.verifyAccess.mockResolvedValue(undefined);
    vi.mocked(view.mfa.authorize)
      .mockRejectedValueOnce(new MfaAdministrationError("unavailable", true))
      .mockRejectedValueOnce(new MfaAdministrationError("api", false, status, code));
    await userEvent.click(await prepare());
    const retry = () => screen.findByRole("button", { name: "Reconciliar la misma autorización" });
    await userEvent.click(await retry());
    await retry();
    expect(screen.queryByRole("button", { name: "Preparar una autorización nueva" })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Cerrar recuperación MFA" }).disabled,
    ).toBe(true);
    const calls = vi.mocked(view.mfa.authorize).mock.calls;
    expect(calls[1][2]).toBe(calls[0][2]);
    expect(view.failure).not.toHaveBeenCalled();
  },
);

it("permits new review or close after confirmed validation rejection", async () => {
  const view = mount();
  vi.mocked(view.mfa.authorize).mockRejectedValueOnce(
    new MfaAdministrationError("api", false, 422, "validation_failed"),
  );
  await userEvent.click(await prepare());
  await screen.findByText(/Autorización rechazada/);
  expect(screen.getByRole("button", { name: "Preparar una autorización nueva" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Cerrar recuperación MFA" }));
  expect(view.close).toHaveBeenCalledOnce();
});

it("keeps an in-flight or uncertain intent across visibility events and withholds a hidden receipt", async () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const view = mount();
  const first = deferred<ReturnType<typeof receipt>>();
  const next = deferred<ReturnType<typeof receipt>>();
  vi.mocked(view.mfa.authorize)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(next.promise);
  await userEvent.click(await prepare());
  visibility.mockReturnValue("hidden");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => first.reject(new MfaAdministrationError("unavailable", true)));
  visibility.mockReturnValue("visible");
  act(() => window.dispatchEvent(new Event("pageshow")));
  await userEvent.click(
    await screen.findByRole("button", { name: "Reconciliar la misma autorización" }),
  );
  const calls = vi.mocked(view.mfa.authorize).mock.calls;
  expect(calls[1][2]).toBe(calls[0][2]);
  visibility.mockReturnValue("hidden");
  await act(async () => next.resolve(receipt()));
  expect(screen.getByText(/Autorización confirmada/)).toBeTruthy();
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  visibility.mockReturnValue("visible");
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(view.mfa.status).toHaveBeenCalledTimes(1);
});

it("ignores a stale state refresh callback while submitting or uncertain", async () => {
  const mfa = api();
  const write = deferred<never>();
  vi.mocked(mfa.authorize).mockReturnValueOnce(write.promise);
  const { result } = renderHook(() =>
    useMfaAdministration(mfa, administrator, "csrf", target, true, vi.fn(), vi.fn()),
  );
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  const staleLoad = result.current.load;
  const fields = new FormData();
  fields.set("reason", "Synthetic verification");
  fields.set("evidence_reference", "REFERENCE");
  fields.set("verified", "on");
  act(() => result.current.prepare(fields));
  act(() => {
    void result.current.confirm();
  });
  await act(staleLoad);
  expect(result.current.state.phase).toBe("submitting");
  await act(async () => write.reject(new MfaAdministrationError("unavailable", true)));
  await act(staleLoad);
  expect(result.current.state.phase).toBe("uncertain");
  expect(result.current.state).toMatchObject({ intent: vi.mocked(mfa.authorize).mock.calls[0][2] });
  expect(mfa.status).toHaveBeenCalledTimes(1);
});

it("requires a fresh GET, fresh constance and new UUID after conflict without adjusting revision", async () => {
  const view = mount();
  vi.mocked(view.mfa.authorize).mockRejectedValueOnce(
    new MfaAdministrationError("api", false, 409, "conflict"),
  );
  await userEvent.click(await prepare());
  await screen.findByText(/Conflicto de revisión/);
  expect(view.mfa.status).toHaveBeenCalledTimes(1);
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
  vi.mocked(view.mfa.status).mockResolvedValue({ ...state, revision: 4, pending: true });
  await userEvent.click(screen.getByRole("button", { name: "Preparar una autorización nueva" }));
  await screen.findByLabelText("Motivo de la recuperación MFA");
  expect(
    (screen.getByLabelText("Motivo de la recuperación MFA") as HTMLTextAreaElement).value,
  ).toBe("");
  expect((screen.getByLabelText(/Verifiqué personalmente/) as HTMLInputElement).checked).toBe(
    false,
  );
  await prepare();
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Confirmar autorización MFA" }));
  const commands = vi.mocked(view.mfa.authorize).mock.calls.map((call) => call[2]);
  expect(commands[1].expected_revision).toBe(4);
  expect(commands[1].operation_id).not.toBe(commands[0].operation_id);
});

it.each([
  [401, "unauthenticated", false],
  [403, "access_denied", false],
  [419, "csrf_mismatch", false],
  [401, "unauthenticated", true],
  [419, "csrf_mismatch", true],
] as const)(
  "withdraws the area on status %s %s (reconciliation: %s)",
  async (status, code, retry) => {
    const view = mount();
    if (retry)
      vi.mocked(view.mfa.authorize).mockRejectedValueOnce(
        new MfaAdministrationError("unavailable", true),
      );
    vi.mocked(view.mfa.authorize).mockRejectedValueOnce(
      new MfaAdministrationError("api", false, status, code),
    );
    await userEvent.click(await prepare());
    if (retry)
      await userEvent.click(
        await screen.findByRole("button", { name: "Reconciliar la misma autorización" }),
      );
    await waitFor(() => expect(view.failure).toHaveBeenCalledTimes(1));
    expect(view.verifyAccess).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(token)).toBeNull();
  },
);

it("handles failed state lookup with an explicit read-only retry", async () => {
  const mfa = api();
  vi.mocked(mfa.status).mockRejectedValueOnce(new IdentityApiError("unavailable"));
  mount(mfa);
  await screen.findByRole("alert");
  expect(mfa.status).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Consultar estado de nuevo" }));
  await screen.findByLabelText("Motivo de la recuperación MFA");
  expect(mfa.authorize).not.toHaveBeenCalled();
});

it.each([
  [401, "unauthenticated"],
  [403, "access_denied"],
  [419, "csrf_mismatch"],
] as const)("retires the area after private state denial %s", async (status, code) => {
  const mfa = api();
  vi.mocked(mfa.status).mockRejectedValueOnce(new IdentityApiError("api", status, code));
  const view = mount(mfa);
  await waitFor(() => expect(view.failure).toHaveBeenCalledTimes(1));
  expect(view.verifyAccess).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(mfa.authorize).not.toHaveBeenCalled();
});

it("accepts an expired historical replay only as a secret-free receipt", async () => {
  const view = mount();
  vi.mocked(view.mfa.authorize).mockResolvedValue({
    ...receipt(),
    authorization_token: null,
    replayed: true,
    expires_at: "2000-01-01T00:00:00.000000Z",
  });
  await userEvent.click(await prepare());
  await screen.findByText(/El replay no recupera el secreto/);
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(view.mfa.authorize).toHaveBeenCalledTimes(1);
});

it("permanently withdraws a first token on visibility loss and closing without storage", async () => {
  const storage = vi.spyOn(Storage.prototype, "setItem");
  const view = mount();
  await authorize();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  visibility.mockReturnValue("visible");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Cerrar recuperación MFA" }));
  expect(view.close).toHaveBeenCalledTimes(1);
  expect(storage).not.toHaveBeenCalled();
});

it.each([600000, -600000])(
  "caps exposure from dispatch with the station clock offset by %s ms",
  async (skew) => {
    const view = mount();
    const confirm = await prepare();
    const response = deferred<ReturnType<typeof receipt>>();
    const received = receipt();
    const wallTime = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(wallTime + skew);
    const elapsed = vi.spyOn(performance, "now").mockReturnValue(1000);
    vi.mocked(view.mfa.authorize).mockReturnValueOnce(response.promise);

    fireEvent.click(confirm);
    elapsed.mockReturnValue(13000);
    await act(async () => response.resolve(received));
    expect(screen.getByText(token, { exact: true })).toBeTruthy();

    elapsed.mockReturnValue(600999);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(screen.getByText(token, { exact: true })).toBeTruthy();
    elapsed.mockReturnValue(601000);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(screen.queryByText(token, { exact: true })).toBeNull();
  },
);

it.each(["focus", "pageshow", "visibilitychange", "render"])(
  "withdraws a code after station sleep on %s with a frozen monotonic clock",
  async (wake) => {
    const view = mount();
    const confirm = await prepare();
    const wallTime = Date.now();
    const wallClock = vi.spyOn(Date, "now").mockReturnValue(wallTime);
    vi.spyOn(performance, "now").mockReturnValue(1000);
    await act(async () => fireEvent.click(confirm));
    expect(screen.getByText(token, { exact: true })).toBeTruthy();

    wallClock.mockReturnValue(wallTime + 600001);
    if (wake === "render") {
      view.rerender(<MfaRecoveryAdministration {...view.props} />);
    } else {
      const surface = wake === "visibilitychange" ? document : window;
      act(() => surface.dispatchEvent(new Event(wake)));
    }
    expect(screen.queryByText(token, { exact: true })).toBeNull();
    expect(screen.getByText(/el código ya no se muestra/)).toBeTruthy();
  },
);

it("withdraws a code on the first tick after station sleep without page events", async () => {
  const onRender = vi.fn();
  render(
    <Profiler id="mfa-recovery" onRender={onRender}>
      <MfaRecoveryAdministration
        api={api()}
        actor={administrator}
        target={target}
        csrf="csrf"
        onClose={vi.fn()}
        onFailure={vi.fn()}
        verifyAccess={vi.fn()}
      />
    </Profiler>,
  );
  const confirm = await prepare();
  vi.useFakeTimers();
  const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(1000);
  await act(async () => fireEvent.click(confirm));
  expect(screen.getByText(token, { exact: true })).toBeTruthy();

  onRender.mockClear();
  act(() => vi.advanceTimersByTime(1000));
  expect(onRender).not.toHaveBeenCalled();
  expect(screen.getByText(token, { exact: true })).toBeTruthy();

  vi.setSystemTime(Date.now() + 600001);
  expect(screen.getByText(token, { exact: true })).toBeTruthy();
  act(() => vi.advanceTimersByTime(1000));
  expect(monotonicClock()).toBe(1000);
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(screen.getByText(/el código ya no se muestra/)).toBeTruthy();

  onRender.mockClear();
  monotonicClock.mockClear();
  act(() => vi.advanceTimersByTime(2000));
  expect(onRender).not.toHaveBeenCalled();
  expect(monotonicClock).not.toHaveBeenCalled();
});

it.each([600001, -1])(
  "withholds a late first code when the wall clock changes by %s ms before the response",
  async (change) => {
    const view = mount();
    const confirm = await prepare();
    const response = deferred<ReturnType<typeof receipt>>();
    const received = receipt();
    const wallTime = Date.now();
    const wallClock = vi.spyOn(Date, "now").mockReturnValue(wallTime);
    vi.spyOn(performance, "now").mockReturnValue(1000);
    vi.mocked(view.mfa.authorize).mockReturnValueOnce(response.promise);

    fireEvent.click(confirm);
    wallClock.mockReturnValue(wallTime + change);
    await act(async () => response.resolve(received));
    expect(screen.queryByText(token, { exact: true })).toBeNull();
    expect(screen.getByText(/el código ya no se muestra/)).toBeTruthy();
  },
);

it("permanently withdraws a code after an observed wall clock rollback within the window", async () => {
  const view = mount();
  const confirm = await prepare();
  const wallTime = Date.now();
  const wallClock = vi.spyOn(Date, "now").mockReturnValue(wallTime);
  vi.spyOn(performance, "now").mockReturnValue(1000);
  await act(async () => fireEvent.click(confirm));

  wallClock.mockReturnValue(wallTime + 2000);
  view.rerender(<MfaRecoveryAdministration {...view.props} />);
  expect(screen.getByText(token, { exact: true })).toBeTruthy();
  wallClock.mockReturnValue(wallTime + 1000);
  view.rerender(<MfaRecoveryAdministration {...view.props} />);
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(screen.getByText(/el código ya no se muestra/)).toBeTruthy();

  wallClock.mockReturnValue(wallTime + 3000);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
});

function ObservedAdministration({
  observation,
  ...props
}: Parameters<typeof MfaRecoveryAdministration>[0] & { observation: { text: string } }) {
  useLayoutEffect(() => {
    observation.text = document.body.textContent ?? "";
  });
  return <MfaRecoveryAdministration {...props} />;
}

it.each(["api", "actor", "target", "csrf"] as const)(
  "hides secrets before passive cleanup on %s replacement",
  async (change) => {
    const observation = { text: "" };
    const props = {
      observation,
      api: api(),
      actor: administrator,
      target,
      csrf: "csrf",
      onClose: vi.fn(),
      onFailure: vi.fn(),
      verifyAccess: vi.fn(),
    };
    const view = render(<ObservedAdministration {...props} />);
    await authorize();
    const next = {
      ...props,
      ...(change === "api"
        ? { api: api() }
        : change === "actor"
          ? { actor: { ...administrator, revision: 2 } }
          : change === "target"
            ? { target: { ...target, user_id: 3 } }
            : { csrf: "new-csrf" }),
    };
    view.rerender(<ObservedAdministration {...next} />);
    expect(observation.text).not.toContain(token);
    expect(screen.queryByText(token, { exact: true })).toBeNull();
  },
);

it("withdraws a delayed token at its dispatch deadline and never re-shows it after a clock rollback", async () => {
  const view = mount();
  const confirm = await prepare();
  const response = deferred<ReturnType<typeof receipt>>();
  const received = receipt();
  vi.mocked(view.mfa.authorize).mockReturnValueOnce(response.promise);
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
  });
  fireEvent.click(confirm);
  act(() => vi.advanceTimersByTime(350));
  await act(async () => response.resolve(received));
  act(() => vi.advanceTimersByTime(599649));
  expect(screen.getByText(token, { exact: true })).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  vi.setSystemTime(Date.now() - 600001);
  act(() => window.dispatchEvent(new Event("focus")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
});

it("ignores a reply from an aborted previous target after replacement", async () => {
  const view = mount();
  const pending = deferred<ReturnType<typeof receipt>>();
  vi.mocked(view.mfa.authorize).mockReturnValue(pending.promise);
  await userEvent.click(await prepare());
  const signal = vi.mocked(view.mfa.authorize).mock.calls[0][3];
  view.rerender(<MfaRecoveryAdministration {...view.props} target={{ ...target, user_id: 3 }} />);
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(receipt()));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
});

it("aborts on unmount and ignores a late authorization reply", async () => {
  const view = mount();
  const pending = deferred<ReturnType<typeof receipt>>();
  vi.mocked(view.mfa.authorize).mockReturnValue(pending.promise);
  await userEvent.click(await prepare());
  const signal = vi.mocked(view.mfa.authorize).mock.calls[0][3];
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(receipt()));
  expect(screen.queryByText(token)).toBeNull();
  expect(view.failure).not.toHaveBeenCalled();
});

it("integrates only global directory actions, suppresses other writes and restores trigger focus", async () => {
  const mfa = api();
  const row = { ...concession, user: { ...target, active: true } };
  const empty = { data: [], page: 1, has_more: false };
  const queries = {
    directory: vi.fn().mockResolvedValue({ ...empty, data: [row] }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const writes = { invite: vi.fn(), create: vi.fn(), revise: vi.fn() };
  render(
    <AdministrationWorkspace
      queries={queries}
      writes={writes}
      mfaApi={mfa}
      actor={administrator}
      csrf="csrf"
      onFailure={vi.fn()}
      verifyMfaAccess={vi.fn()}
    />,
  );
  const opener = await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ });
  await userEvent.click(opener);
  await screen.findByLabelText("Motivo de la recuperación MFA");
  expect(screen.queryByRole("button", { name: "Invitar nueva cuenta" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Agregar otro perfil a/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Revisar o revocar/ })).toBeNull();
  const late = deferred<{ data: (typeof row)[]; page: number; has_more: boolean }>();
  queries.directory.mockReturnValueOnce(late.promise);
  await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));
  await userEvent.click(screen.getByRole("button", { name: "Cerrar recuperación MFA" }));
  await act(async () => late.resolve({ ...empty, data: [row] }));
  const restored = await screen.findByRole("button", { name: /^Autorizar recuperación MFA de/ });
  expect(document.activeElement === restored || document.activeElement?.contains(restored)).toBe(
    true,
  );
});
