import { useCallback, useEffect, useRef, useState } from "react";
import { type IdentityApi, IdentityApiError } from "../../api/identity-api";
import type { Area, AuthorizedArea, Identity, Membership } from "../../api/identity-response";
import { areas } from "./context-navigation";

type State = {
  phase: "loading" | "choosing" | "ready" | "area-loading" | "unavailable";
  identity: Identity | null;
  membership: Membership | null;
  selectedId: string | null;
  area: AuthorizedArea | null;
  notice: string | null;
};
const initial: State = {
  phase: "loading",
  identity: null,
  membership: null,
  selectedId: null,
  area: null,
  notice: null,
};

export function useMembershipContext(api: IdentityApi) {
  const [state, setState] = useState<State>(initial);
  const owner = useRef<AbortController | null>(null);
  const activeArea = useRef<AuthorizedArea | null>(null);
  const begin = useCallback(() => {
    activeArea.current = null;
    owner.current?.abort();
    const request = new AbortController();
    owner.current = request;
    return request;
  }, []);
  const current = useCallback((request: AbortController) => {
    return owner.current === request && !request.signal.aborted;
  }, []);
  const failure = useCallback(
    (error: unknown, request: AbortController) => {
      if (!current(request)) return;
      setState({
        ...initial,
        phase: "unavailable",
        notice:
          error instanceof IdentityApiError
            ? error.message
            : "No se pudo verificar el acceso. Actualiza los perfiles antes de continuar.",
      });
    },
    [current],
  );

  const refresh = useCallback(async () => {
    const request = begin();
    setState(initial);
    try {
      const identity = await api.identity(request.signal);
      if (!current(request)) return;
      if (identity.memberships.length === 1) {
        const membership = await api.context(identity, identity.memberships[0].id, request.signal);
        if (current(request)) setState({ ...initial, phase: "ready", identity, membership });
      } else setState({ ...initial, phase: "choosing", identity });
    } catch (error) {
      failure(error, request);
    }
  }, [api, begin, current, failure]);

  useEffect(() => {
    void refresh();
    return () => {
      activeArea.current = null;
      owner.current?.abort();
      owner.current = null;
    };
  }, [refresh]);

  async function select(id: string) {
    const identity = state.identity;
    if (!identity?.memberships.some((membership) => membership.id === id)) return;
    const request = begin();
    setState({ ...initial, identity, selectedId: id });
    try {
      const membership = await api.context(identity, id, request.signal);
      if (current(request)) setState({ ...initial, phase: "ready", identity, membership });
    } catch (error) {
      failure(error, request);
    }
  }

  async function open(area: Area) {
    const membership = state.membership;
    if (
      state.phase !== "ready" ||
      !membership ||
      !areas.some((item) => item.id === area && membership.capabilities.includes(item.capability))
    )
      return;
    const request = begin();
    setState({ ...state, phase: "area-loading", area: null, notice: null });
    try {
      const projection = await api.area(membership, area, request.signal);
      if (current(request)) {
        activeArea.current = projection;
        setState({ ...state, phase: "ready", area: projection });
      }
    } catch (error) {
      failure(error, request);
    }
  }

  const retire = useCallback(
    (projection: AuthorizedArea, error: unknown) => {
      // An older child cannot invalidate a later selection or authorization.
      if (activeArea.current !== projection) return;
      const request = begin();
      failure(error, request);
    },
    [begin, failure],
  );
  return { state, refresh, select, open, retire };
}
