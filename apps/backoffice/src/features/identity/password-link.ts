import type { PasswordResetInput } from "../../api/password-response";

export type PasswordRecoveryLink = Pick<PasswordResetInput, "email" | "token">;

/** Only the trusted mail fragment is accepted; cleanup precedes any rendering or API call. */
export function consumePasswordRecoveryLink(
  location: Pick<Location, "pathname" | "search" | "hash">,
  history: Pick<History, "replaceState">,
): () => PasswordRecoveryLink | null {
  if (location.pathname !== "/recuperar-acceso") return () => null;
  const fragment = location.hash;
  const search = location.search;
  history.replaceState(null, "", "/recuperar-acceso");
  let link: PasswordRecoveryLink | null = null;
  if (!search && fragment.length <= 4096) {
    const params = new URLSearchParams(fragment.slice(1));
    const keys = [...params.keys()];
    const token = params.get("token");
    const email = params.get("email");
    if (
      keys.length === 2 &&
      keys.includes("token") &&
      keys.includes("email") &&
      token?.length === 64 &&
      /^[a-f0-9]{64}$/.test(token) &&
      email &&
      [...email].length <= 254
    ) {
      link = { token, email };
    }
  }
  return () => {
    const result = link;
    link = null;
    return result;
  };
}
