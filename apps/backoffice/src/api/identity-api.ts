import {
  type Area,
  areaResponse,
  contextResponse,
  type Identity,
  identityResponse,
  isMembershipId,
  type Membership,
} from "./identity-response";
import { createPlatformClient } from "./platform-client";
import { type ErrorCode, isApiError } from "./platform-response";

export class IdentityApiError extends Error {
  constructor(
    public readonly kind: "input" | "api" | "protocol" | "unavailable",
    public readonly status?: number,
    public readonly code?: ErrorCode,
  ) {
    super(
      kind === "api" && [401, 403, 409].includes(status ?? 0)
        ? "El acceso ya no está disponible. Actualiza los perfiles o vuelve a iniciar sesión."
        : "No se pudo verificar el acceso. Actualiza los perfiles antes de continuar.",
    );
    this.name = "IdentityApiError";
  }
}

type Result = { response: Response; data?: unknown; error?: unknown };

export async function readIdentityProjection<T>(
  operation: (signal: AbortSignal) => Promise<Result>,
  validate: (value: unknown) => T | null,
  signal?: AbortSignal,
): Promise<T> {
  try {
    signal?.throwIfAborted();
    const bounded = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000);
    const { response, data, error } = await operation(bounded);
    if (!/^application\/json\s*(?:;|$)/i.test(response.headers.get("Content-Type") ?? ""))
      throw new IdentityApiError("protocol", response.status);
    if (!response.ok) {
      if (response.status < 400 || !isApiError(error))
        throw new IdentityApiError("protocol", response.status);
      throw new IdentityApiError("api", response.status, error.error.code);
    }
    const projection = response.status === 200 ? validate(data) : null;
    if (!projection) throw new IdentityApiError("protocol", response.status);
    return projection;
  } catch (error) {
    if (error instanceof IdentityApiError) throw error;
    // No server bodies, transport details, abort reasons or retries.
    throw new IdentityApiError("unavailable");
  }
}

export function createIdentityApi(
  origin = window.location.origin,
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  function membershipHeader(id: string) {
    if (!isMembershipId(id)) throw new IdentityApiError("input");
    return { "X-Apollo-Membership": id };
  }
  return {
    identity: (signal?: AbortSignal) =>
      readIdentityProjection(
        (bounded) => client.GET("/api/apollo/v1/identity", { signal: bounded }),
        identityResponse,
        signal,
      ),
    context: (identity: Identity, id: string, signal?: AbortSignal) => {
      const header = membershipHeader(id);
      if (!identity.memberships.some((membership) => membership.id === id))
        throw new IdentityApiError("input");
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/context", { params: { header }, signal: bounded }),
        (value) => contextResponse(value, identity, id),
        signal,
      );
    },
    area: (membership: Membership, area: Area, signal?: AbortSignal) => {
      const header = membershipHeader(membership.id);
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/areas/{area}", {
            params: { header, path: { area } },
            signal: bounded,
          }),
        (value) => areaResponse(value, membership, area),
        signal,
      );
    },
  };
}

export type IdentityApi = ReturnType<typeof createIdentityApi>;
