import createClient from "openapi-fetch";
import type { paths } from "./platform-v1.generated";

/** Origin is trusted deployment configuration, never a URL supplied by a user. */
export function createPlatformClient(
  origin = window.location.origin,
  transport: typeof fetch = fetch,
) {
  const base = new URL(origin);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    (base.protocol === "http:" && !loopback) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  ) {
    throw new Error("El API requiere un origen seguro, sin credenciales ni rutas.");
  }
  return createClient<paths>({
    baseUrl: base.origin,
    headers: { Accept: "application/json" },
    fetch: async (input) => {
      const request = new Request(input);
      if (new URL(request.url).origin !== base.origin) {
        throw new Error("No se permite enviar datos de sesión a otro origen.");
      }
      // Do not follow a redirect carrying CSRF or invitation/reset credentials.
      return transport(
        new Request(request, { credentials: "same-origin", redirect: "error", cache: "no-store" }),
      );
    },
  });
}
