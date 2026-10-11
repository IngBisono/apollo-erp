import { describe, expect, it, vi } from "vitest";
import { consumePasswordRecoveryLink } from "../src/features/identity/password-link";

const token = "a".repeat(64);
const email = '"quoted local"@example.invalid';
const fragment = new URLSearchParams({ token, email }).toString();

describe("one-use recovery fragment", () => {
  it("clears the browser URL and state before exposing a strictly parsed link once", () => {
    const history = { replaceState: vi.fn() };
    const take = consumePasswordRecoveryLink(
      new URL(`https://apollo.invalid/recuperar-acceso#${fragment}`),
      history,
    );
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/recuperar-acceso");
    expect(take()).toEqual({ token, email });
    expect(take()).toBeNull();
  });
  it.each([
    "",
    "#",
    `#${fragment}&token=${token}`,
    `#${fragment}&extra=1`,
    `#token=${token}`,
    `#token=${token}&email=`,
    `#token=${token}%0A&email=user@intranet`,
    `#token=${"A".repeat(64)}&email=user@intranet`,
    `#token=${token}&email=${"x".repeat(255)}`,
    `#token=${token}&email=${"%F0%9F%98%80".repeat(400)}`,
  ])("cleans invalid fragments without accepting their contents: %#", (hash) => {
    const history = { replaceState: vi.fn() };
    const take = consumePasswordRecoveryLink(
      new URL(`https://apollo.invalid/recuperar-acceso${hash}`),
      history,
    );
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/recuperar-acceso");
    expect(take()).toBeNull();
  });
  it("never accepts query credentials or reads a link before successful cleanup", () => {
    const take = consumePasswordRecoveryLink(
      new URL(`https://apollo.invalid/recuperar-acceso?${fragment}#${fragment}`),
      { replaceState: vi.fn() },
    );
    expect(take()).toBeNull();
    expect(() =>
      consumePasswordRecoveryLink(new URL(`https://apollo.invalid/recuperar-acceso#${fragment}`), {
        replaceState: () => {
          throw new Error("synthetic history failure");
        },
      }),
    ).toThrow();
  });
  it("does not touch another page's location or accept its fragment", () => {
    const history = { replaceState: vi.fn() };
    const take = consumePasswordRecoveryLink(
      new URL(`https://apollo.invalid/access#${fragment}`),
      history,
    );
    expect(take()).toBeNull();
    expect(history.replaceState).not.toHaveBeenCalled();
  });
});
