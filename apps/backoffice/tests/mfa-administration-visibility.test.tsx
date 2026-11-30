// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { MfaAdministrationApi } from "../src/api/mfa-administration-api";
import { MfaRecoveryAdministration } from "../src/features/identity/MfaRecoveryAdministration";
import { administrator } from "./administration-editor-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("irreversibly hides a code when visibility is lost between its commit and passive subscription", async () => {
  const token = "b".repeat(64);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  let deliver!: (value: Awaited<ReturnType<MfaAdministrationApi["authorize"]>>) => void;
  const pending = new Promise<Awaited<ReturnType<MfaAdministrationApi["authorize"]>>>((resolve) => {
    deliver = resolve;
  });
  const api: MfaAdministrationApi = {
    status: vi.fn().mockResolvedValue({ user_id: 2, revision: 3, pending: false }),
    authorize: vi.fn().mockReturnValue(pending),
  };
  const target = { user_id: 2, name: "Synthetic target", email: "target@example.invalid" };
  let lostVisibility = false;
  function Probe({ revision }: { revision: number }) {
    useLayoutEffect(() => {
      if (revision === 0 || lostVisibility || !document.body.textContent?.includes(token)) return;
      lostVisibility = true;
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    }, [revision]);
    return (
      <MfaRecoveryAdministration
        api={api}
        actor={administrator}
        actorUserId={1}
        target={target}
        csrf="csrf"
        onClose={vi.fn()}
        onFailure={vi.fn()}
        verifyAccess={vi.fn()}
      />
    );
  }
  const view = render(<Probe revision={0} />);
  fireEvent.change(await screen.findByLabelText("Motivo de la recuperación MFA"), {
    target: { value: "Verificación personal sintética" },
  });
  fireEvent.change(screen.getByLabelText("Referencia de la constancia"), {
    target: { value: "SYNTHETIC-VISIBILITY" },
  });
  await userEvent.click(screen.getByLabelText(/Verifiqué personalmente/));
  await userEvent.click(screen.getByRole("button", { name: "Revisar autorización MFA" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar autorización MFA" }));
  await act(async () => {
    deliver({
      user_id: 2,
      revision: 4,
      authorization_token: token,
      replayed: false,
      expires_at: new Date(Date.now() + 600000).toISOString().replace("Z", "000Z"),
    });
    await Promise.resolve();
    view.rerender(<Probe revision={1} />);
  });
  expect(lostVisibility).toBe(true);
  visibility.mockReturnValue("visible");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(api.authorize).toHaveBeenCalledTimes(1);
});
