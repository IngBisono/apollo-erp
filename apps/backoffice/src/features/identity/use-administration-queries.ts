import { useCallback, useEffect, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { DirectoryPage, HistoryPage, SecurityPage } from "../../api/administration-response";
import type { Membership } from "../../api/identity-response";

export type AdministrationQuery =
  | { kind: "directory"; page: number }
  | { kind: "history"; page: number; target: string }
  | { kind: "security"; page: number };
type Result =
  | { kind: "directory"; value: DirectoryPage }
  | { kind: "history"; value: HistoryPage }
  | { kind: "security"; value: SecurityPage };
type State = {
  query: AdministrationQuery;
  phase: "loading" | "ready" | "unavailable";
  result: Result | null;
  api: AdministrationQueriesApi;
  actor: Membership;
};

export function useAdministrationQueries(
  api: AdministrationQueriesApi,
  actor: Membership,
  onFailure: (error: unknown, signal: AbortSignal) => void,
) {
  const [state, setState] = useState<State>({
    query: { kind: "directory", page: 1 },
    phase: "loading",
    result: null,
    api,
    actor,
  });
  const owner = useRef<AbortController | null>(null);
  const load = useCallback(
    async (query: AdministrationQuery) => {
      owner.current?.abort();
      const request = new AbortController();
      owner.current = request;
      setState({ query, phase: "loading", result: null, api, actor });
      try {
        let result: Result;
        if (query.kind === "directory")
          result = {
            kind: query.kind,
            value: await api.directory(actor, query.page, request.signal),
          };
        else if (query.kind === "history")
          result = {
            kind: query.kind,
            value: await api.history(actor, query.target, query.page, request.signal),
          };
        else
          result = {
            kind: query.kind,
            value: await api.security(actor, query.page, request.signal),
          };
        if (owner.current === request && !request.signal.aborted)
          setState({ query, phase: "ready", result, api, actor });
      } catch (error) {
        if (owner.current !== request || request.signal.aborted) return;
        setState({ query, phase: "unavailable", result: null, api, actor });
        onFailure(error, request.signal);
      }
    },
    [api, actor, onFailure],
  );
  useEffect(() => {
    void load({ kind: "directory", page: 1 });
    return () => {
      owner.current?.abort();
      owner.current = null;
    };
  }, [load]);
  // Replacement props must hide the former projection before passive cleanup runs.
  const visible =
    state.api === api && state.actor === actor
      ? state
      : {
          query: { kind: "directory", page: 1 } as AdministrationQuery,
          phase: "loading" as const,
          result: null,
        };
  return { ...visible, load };
}
