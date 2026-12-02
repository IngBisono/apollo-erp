// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AdministrationWriteError } from "../src/api/administration-write-api";
import { IdentityApiError } from "../src/api/identity-api";
import type { SupportApi } from "../src/api/support-api";
import { SupportAccess } from "../src/features/identity/SupportAccess";
import { SupportAdministration } from "../src/features/identity/SupportAdministration";
import { SupportEditor } from "../src/features/identity/SupportEditor";
import { administrator } from "./administration-editor-fixture";
import { emptySupportPage, supportIdentity, supportRow, supportSnapshot } from "./support-fixture";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function apis(): SupportApi {
  return {
    identity: vi.fn().mockResolvedValue(supportIdentity),
    directory: vi.fn().mockResolvedValue({ ...emptySupportPage, data: [supportRow] }),
    history: vi.fn().mockResolvedValue(emptySupportPage),
    create: vi.fn().mockResolvedValue(supportSnapshot),
    revise: vi.fn().mockResolvedValue({ ...supportSnapshot, active: false, revision: 2 }),
    invite: vi.fn().mockResolvedValue(supportSnapshot),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
it("shows only its technical access and retires the result after a denied refresh", async () => {
  const api = apis();
  vi.mocked(api.identity)
    .mockResolvedValueOnce(supportIdentity)
    .mockRejectedValueOnce(new IdentityApiError("api", 401, "unauthenticated"));
  render(<SupportAccess api={api} />);
  await screen.findByText("Verificadas por el servidor");
  expect(screen.queryByRole("button", { name: /Invitar|Conceder|Factur/ })).toBeNull();
  expect(api.directory).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Actualizar acceso técnico" }));
  await screen.findByRole("alert");
  expect(screen.queryByText("Verificadas por el servidor")).toBeNull();
  expect(screen.queryByText(supportSnapshot.support_ticket)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("alert"));
});
it("aborts an obsolete query and never paints its late result", async () => {
  const api = apis();
  const newer = apis();
  const pending = deferred<typeof supportIdentity>();
  vi.mocked(api.identity).mockReturnValue(pending.promise);
  vi.mocked(newer.identity).mockResolvedValue({ ...supportIdentity, memberships: [] });
  const view = render(<SupportAccess api={api} />);
  view.rerender(<SupportAccess api={newer} />);
  await screen.findByText("No tienes concesiones técnicas vigentes.");
  expect(vi.mocked(api.identity).mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => pending.resolve(supportIdentity));
  expect(screen.queryByText("Verificadas por el servidor")).toBeNull();
});
it("retires visible authorization at its exact known expiry", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-27T12:00:00Z"));
  const api = apis();
  vi.mocked(api.identity).mockResolvedValue({
    ...supportIdentity,
    memberships: [{ ...supportIdentity.memberships[0], ends_at: "2026-10-27T12:00:01+00:00" }],
  });
  render(<SupportAccess api={api} />);
  await act(async () => {});
  expect(screen.getByText("Verificadas por el servidor")).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(screen.queryByText("Verificadas por el servidor")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("vigencia");
});
it("revalidates read-only access when the browser regains focus", async () => {
  const api = apis();
  render(<SupportAccess api={api} />);
  await screen.findByText("Verificadas por el servidor");
  fireEvent(window, new Event("focus"));
  await waitFor(() => expect(api.identity).toHaveBeenCalledTimes(2));
  expect(api.create).not.toHaveBeenCalled();
});

async function prepareInvitation() {
  await userEvent.type(screen.getByLabelText("Nombre de la cuenta técnica"), "Cuenta sintética");
  await userEvent.type(
    screen.getByLabelText("Correo de invitación técnica"),
    "support@example.invalid",
  );
  await userEvent.type(screen.getByLabelText("Ticket de soporte"), "SUPPORT-42");
  fireEvent.change(screen.getByLabelText("Fin obligatorio del soporte"), {
    target: { value: "2099-10-27T09:00:00" },
  });
  await userEvent.type(
    screen.getByLabelText("Motivo y constancia de aprobación personal"),
    "Identidad y aprobación verificadas personalmente",
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar soporte antes de confirmar" }));
  return screen.findByRole("button", { name: "Confirmar cambio de soporte" });
}
it("requires review and explicitly retries the same immutable support invitation after uncertainty", async () => {
  const api = apis();
  const failure = vi.fn();
  const saved = vi.fn();
  vi.mocked(api.invite)
    .mockRejectedValueOnce(new AdministrationWriteError("unavailable", true))
    .mockResolvedValueOnce(supportSnapshot);
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={saved}
      onFailure={failure}
    />,
  );
  const confirm = await prepareInvitation();
  expect(api.invite).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Cambio de soporte temporal" }),
  );
  await userEvent.click(confirm);
  const retry = await screen.findByRole("button", {
    name: "Reintentar la misma operación de soporte",
  });
  expect(screen.queryByRole("button", { name: "Cerrar revisión de soporte" })).toBeNull();
  await userEvent.click(retry);
  await screen.findByText("Cambio de soporte confirmado por el servidor.");
  expect(api.invite).toHaveBeenCalledTimes(2);
  const inputs = vi.mocked(api.invite).mock.calls.map((call) => call[2]);
  expect(inputs[1]).toBe(inputs[0]);
  expect(Object.isFrozen(inputs[0])).toBe(true);
  expect(inputs[0].ends_at).toBe("2099-10-27T13:00:00+00:00");
  expect(saved).toHaveBeenCalledTimes(1);
  expect(failure).not.toHaveBeenCalled();
});
it("does not change expected revision after a rejected revocation", async () => {
  const api = apis();
  vi.mocked(api.revise).mockRejectedValue(
    new AdministrationWriteError("api", false, 409, "membership_conflict"),
  );
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target={supportSnapshot}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onFailure={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByLabelText("Concesión de soporte habilitada"));
  await userEvent.type(
    screen.getByLabelText("Motivo y constancia de aprobación personal"),
    "Finalizar soporte",
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar soporte antes de confirmar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Confirmar cambio de soporte" }));
  expect((await screen.findByRole("alert")).textContent).toContain("rechazado");
  expect(vi.mocked(api.revise).mock.calls[0][3]).toMatchObject({
    expected_revision: 1,
    active: false,
  });
  expect(screen.queryByRole("button", { name: "Confirmar cambio de soporte" })).toBeNull();
  expect(api.revise).toHaveBeenCalledTimes(1);
});
it("checks actor authority after target denial without retrying the command", async () => {
  const api = apis();
  const failure = vi.fn();
  vi.mocked(api.invite).mockRejectedValue(
    new AdministrationWriteError("api", false, 403, "access_denied"),
  );
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onFailure={failure}
    />,
  );
  await userEvent.click(await prepareInvitation());
  await screen.findByRole("alert");
  expect(api.directory).toHaveBeenCalledTimes(1);
  expect(api.invite).toHaveBeenCalledTimes(1);
  expect(failure).not.toHaveBeenCalled();
});
it("aborts an in-flight support write when its editor is retired", async () => {
  const api = apis();
  const pending = deferred<typeof supportSnapshot>();
  const saved = vi.fn();
  vi.mocked(api.invite).mockReturnValue(pending.promise);
  const view = render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={saved}
      onFailure={vi.fn()}
    />,
  );
  await userEvent.click(await prepareInvitation());
  view.unmount();
  expect(vi.mocked(api.invite).mock.calls[0][3]?.aborted).toBe(true);
  await act(async () => pending.resolve(supportSnapshot));
  expect(saved).not.toHaveBeenCalled();
});
it("keeps technical management unavailable to financial users", () => {
  const api = apis();
  render(
    <SupportAdministration
      api={api}
      actor={{ ...administrator, profile: "finance", capabilities: ["finance.view"] }}
      csrf="synthetic"
      onFailure={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(api.directory).not.toHaveBeenCalled();
});
it("shows the support directory, opens history and restores editor focus", async () => {
  const api = apis();
  render(
    <SupportAdministration api={api} actor={administrator} csrf="synthetic" onFailure={vi.fn()} />,
  );
  await screen.findByText("Cuenta técnica sintética · support@example.invalid · ID 2");
  await userEvent.click(screen.getByRole("button", { name: "Historial de soporte SUPPORT-42" }));
  await waitFor(() =>
    expect(api.history).toHaveBeenCalledWith(
      administrator,
      supportSnapshot.id,
      1,
      expect.any(AbortSignal),
    ),
  );
  const trigger = screen.getByRole("button", { name: "Invitar cuenta de soporte" });
  await userEvent.click(trigger);
  await userEvent.click(screen.getByRole("button", { name: "Cancelar edición de soporte" }));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Invitar cuenta de soporte" }),
  );
});
it("keeps the same operation retryable after a throttled explicit retry", async () => {
  const api = apis();
  vi.mocked(api.invite)
    .mockRejectedValueOnce(new AdministrationWriteError("unavailable", true))
    .mockRejectedValueOnce(new AdministrationWriteError("api", false, 429, "too_many_attempts"))
    .mockResolvedValueOnce(supportSnapshot);
  const failure = vi.fn();
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onFailure={failure}
    />,
  );
  await userEvent.click(await prepareInvitation());
  await userEvent.click(
    await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" }),
  );
  await waitFor(() => expect(api.invite).toHaveBeenCalledTimes(2));
  expect((await screen.findByRole("alert")).textContent).toMatch(/Espera.*reintenta/);
  expect(screen.queryByRole("button", { name: "Cerrar revisión de soporte" })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Reintentar la misma operación de soporte" }),
  );
  await screen.findByText("Cambio de soporte confirmado por el servidor.");
  const inputs = vi.mocked(api.invite).mock.calls.map((call) => call[2]);
  expect(inputs[2]).toBe(inputs[0]);
  expect(inputs[1]).toBe(inputs[0]);
  expect(failure).not.toHaveBeenCalled();
});
it("reports pending support writes so the host can block mode changes", async () => {
  const api = apis();
  const pending = deferred<typeof supportSnapshot>();
  vi.mocked(api.invite).mockReturnValue(pending.promise);
  const changes = vi.fn();
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onFailure={vi.fn()}
      onPendingChange={changes}
    />,
  );
  await userEvent.click(await prepareInvitation());
  expect(changes).toHaveBeenLastCalledWith("sending");
  await act(async () => pending.resolve(supportSnapshot));
  expect(changes).toHaveBeenLastCalledWith("none");
});
it("shows the accessible empty state when the account has no current support grant", async () => {
  const api = apis();
  vi.mocked(api.identity).mockRejectedValue(new IdentityApiError("api", 403, "access_denied"));
  const failure = vi.fn();
  render(<SupportAccess api={api} onFailure={failure} />);
  const empty = await screen.findByText("No tienes concesiones técnicas vigentes.");
  expect(empty.getAttribute("role")).toBe("status");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(failure).not.toHaveBeenCalled();
});
it("still reports other verification failures as errors", async () => {
  const api = apis();
  vi.mocked(api.identity).mockRejectedValue(new IdentityApiError("unavailable"));
  render(<SupportAccess api={api} />);
  await screen.findByRole("alert");
  expect(screen.queryByText("No tienes concesiones técnicas vigentes.")).toBeNull();
});
it("treats a canonical 429 on the first attempt as a closable, non-pending rejection", async () => {
  const api = apis();
  vi.mocked(api.invite)
    .mockRejectedValueOnce(new AdministrationWriteError("api", false, 429, "too_many_attempts"))
    .mockResolvedValueOnce(supportSnapshot);
  const pending = vi.fn();
  const onClose = vi.fn();
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={onClose}
      onSaved={vi.fn()}
      onFailure={vi.fn()}
      onPendingChange={pending}
    />,
  );
  await userEvent.click(await prepareInvitation());
  expect((await screen.findByRole("alert")).textContent).toContain("No se aplicó nada");
  expect(pending).toHaveBeenLastCalledWith("none");
  expect(screen.getByRole("button", { name: "Cerrar revisión de soporte" })).toBeTruthy();
  await userEvent.click(
    screen.getByRole("button", { name: "Reintentar la misma operación de soporte" }),
  );
  await screen.findByText("Cambio de soporte confirmado por el servidor.");
  const inputs = vi.mocked(api.invite).mock.calls.map((call) => call[2]);
  expect(inputs[1]).toBe(inputs[0]);
});
it.each([
  ["a different API code", new AdministrationWriteError("api", false, 429, "conflict")],
  ["the canonical code", new AdministrationWriteError("api", false, 429, "too_many_attempts")],
])(
  "keeps an uncertain operation pending when its retry gets 429 with %s",
  async (_name, limited) => {
    const api = apis();
    vi.mocked(api.invite)
      .mockRejectedValueOnce(new AdministrationWriteError("unavailable", true))
      .mockRejectedValueOnce(limited);
    const pending = vi.fn();
    render(
      <SupportEditor
        api={api}
        actor={administrator}
        csrf="synthetic"
        target="invite"
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onFailure={vi.fn()}
        onPendingChange={pending}
      />,
    );
    await userEvent.click(await prepareInvitation());
    await userEvent.click(
      await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" }),
    );
    await waitFor(() => expect(api.invite).toHaveBeenCalledTimes(2));
    await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" });
    expect(screen.queryByRole("button", { name: "Cerrar revisión de soporte" })).toBeNull();
    expect(pending).toHaveBeenLastCalledWith("uncertain");
    await userEvent.click(
      screen.getByRole("button", { name: "Reintentar la misma operación de soporte" }),
    );
    await screen.findByText("Cambio de soporte confirmado por el servidor.");
    const inputs = vi.mocked(api.invite).mock.calls.map((call) => call[2]);
    expect(inputs).toHaveLength(3);
    expect(inputs[2]).toBe(inputs[0]);
    expect(inputs[1]).toBe(inputs[0]);
    expect(inputs[2].operation_id).toBe(inputs[0].operation_id);
  },
);
it("keeps an uncertain operation pending after a 403 and releases it only by confirmed discard", async () => {
  const api = apis();
  vi.mocked(api.invite)
    .mockRejectedValueOnce(new AdministrationWriteError("unavailable", true))
    .mockRejectedValueOnce(new AdministrationWriteError("api", false, 403, "access_denied"));
  const pending = vi.fn();
  const onClose = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={onClose}
      onSaved={vi.fn()}
      onFailure={vi.fn()}
      onPendingChange={pending}
    />,
  );
  await userEvent.click(await prepareInvitation());
  await userEvent.click(
    await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" }),
  );
  await waitFor(() => expect(api.invite).toHaveBeenCalledTimes(2));
  const discard = await screen.findByRole("button", {
    name: "Descartar y revisar en el directorio",
  });
  expect(screen.queryByRole("button", { name: "Cerrar revisión de soporte" })).toBeNull();
  expect(pending).toHaveBeenLastCalledWith("uncertain");
  await userEvent.click(discard);
  expect(confirm.mock.calls[0][0]).toMatch(/pudo haberse aplicado.*directorio/);
  expect(onClose).not.toHaveBeenCalled();
  expect(pending).toHaveBeenLastCalledWith("uncertain");
  await userEvent.click(discard);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(pending).toHaveBeenLastCalledWith("none");
});
it("keeps a first-attempt rejection as an ordinary rejection", async () => {
  const api = apis();
  vi.mocked(api.invite).mockRejectedValue(
    new AdministrationWriteError("api", false, 422, "validation_failed"),
  );
  const pending = vi.fn();
  render(
    <SupportEditor
      api={api}
      actor={administrator}
      csrf="synthetic"
      target="invite"
      onClose={vi.fn()}
      onSaved={vi.fn()}
      onFailure={vi.fn()}
      onPendingChange={pending}
    />,
  );
  await userEvent.click(await prepareInvitation());
  expect((await screen.findByRole("alert")).textContent).toContain("rechazado");
  expect(pending).toHaveBeenLastCalledWith("none");
  expect(screen.getByRole("button", { name: "Cerrar revisión de soporte" })).toBeTruthy();
});
it("keeps grant edits disabled after a confirmed discard until the directory reloads successfully", async () => {
  const api = apis();
  vi.mocked(api.invite).mockRejectedValue(new AdministrationWriteError("unavailable", true));
  type Page = Awaited<ReturnType<SupportApi["directory"]>>;
  let fail!: (error: unknown) => void;
  const second = new Promise<Page>((_, reject) => {
    fail = reject;
  });
  vi.mocked(api.directory)
    .mockResolvedValueOnce({ ...emptySupportPage, data: [supportRow] })
    .mockReturnValueOnce(second)
    .mockResolvedValue({ ...emptySupportPage, data: [supportRow] });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(
    <SupportAdministration api={api} actor={administrator} csrf="synthetic" onFailure={vi.fn()} />,
  );
  await screen.findByText("Cuenta técnica sintética · support@example.invalid · ID 2");
  await userEvent.click(screen.getByRole("button", { name: "Invitar cuenta de soporte" }));
  await userEvent.click(await prepareInvitation());
  await userEvent.click(
    await screen.findByRole("button", { name: "Descartar y revisar en el directorio" }),
  );
  expect(api.directory).toHaveBeenCalledTimes(2);
  const blocked = () =>
    ["Invitar cuenta de soporte", "Conceder soporte a cuenta existente"].map(
      (name) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
    );
  expect(blocked()).toEqual([true, true]);
  expect(screen.getByText(/Actualizando el directorio de soporte tras descartar/)).toBeTruthy();
  await act(async () => fail(new IdentityApiError("unavailable")));
  expect(blocked()).toEqual([true, true]);
  await userEvent.click(
    screen.getByRole("button", { name: "Reintentar la actualización del directorio" }),
  );
  await waitFor(() => expect(blocked()).toEqual([false, false]));
  expect(api.directory).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(/Actualizando el directorio de soporte tras descartar/)).toBeNull();
  // Focus lands on a stable control, not on the unmounted retry button.
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Actualizar directorio de soporte" }),
  );
  // The reload does not confirm the discarded operation: a persistent notice remains.
  const notice = screen.getByText(/sigue sin confirmarse y podría reflejarse más tarde/);
  expect(notice.getAttribute("role")).toBe("status");
  expect(notice.textContent).not.toMatch(/verificad/);
  await userEvent.click(screen.getByRole("button", { name: "Descartar aviso" }));
  expect(screen.queryByText(/sigue sin confirmarse/)).toBeNull();
});
it("keeps the unconfirmed-operation notice until a new change starts", async () => {
  const api = apis();
  vi.mocked(api.invite).mockRejectedValue(new AdministrationWriteError("unavailable", true));
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(
    <SupportAdministration api={api} actor={administrator} csrf="synthetic" onFailure={vi.fn()} />,
  );
  await screen.findByText("Cuenta técnica sintética · support@example.invalid · ID 2");
  await userEvent.click(screen.getByRole("button", { name: "Invitar cuenta de soporte" }));
  await userEvent.click(await prepareInvitation());
  await userEvent.click(
    await screen.findByRole("button", { name: "Descartar y revisar en el directorio" }),
  );
  await screen.findByText(/sigue sin confirmarse y podría reflejarse más tarde/);
  const invite = screen.getByRole("button", { name: "Invitar cuenta de soporte" });
  expect((invite as HTMLButtonElement).disabled).toBe(false);
  await userEvent.click(invite);
  expect(screen.queryByText(/sigue sin confirmarse/)).toBeNull();
});
