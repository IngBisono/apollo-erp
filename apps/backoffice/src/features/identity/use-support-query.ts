import { useCallback, useEffect, useRef, useState } from "react";
import { IdentityApiError } from "../../api/identity-api";

export function useSupportQuery<T>(
  read: (signal: AbortSignal) => Promise<T>,
  onFailure: (error: unknown) => void,
  retireOnForbidden = false,
  denialIsEmpty = false,
) {
  const [data, setData] = useState<T | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const owner = useRef<AbortController | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const reload = useCallback(() => {
    owner.current?.abort();
    const request = new AbortController();
    owner.current = request;
    setData(null);
    setNotice(null);
    setDenied(false);
    setLoading(true);
    void read(request.signal).then(
      (result) => {
        if (request.signal.aborted) return;
        setData(result);
        setLoading(false);
      },
      (error) => {
        if (request.signal.aborted) return;
        setLoading(false);
        // The identity route answers a user without a current grant with access_denied.
        if (
          denialIsEmpty &&
          error instanceof IdentityApiError &&
          error.status === 403 &&
          error.code === "access_denied"
        ) {
          setDenied(true);
          return;
        }
        setNotice("No se pudo verificar esta consulta de soporte. Actualiza antes de continuar.");
        if (
          error instanceof IdentityApiError &&
          [401, 419, ...(retireOnForbidden ? [403] : [])].includes(error.status ?? 0)
        )
          onFailure(error);
      },
    );
  }, [read, onFailure, retireOnForbidden, denialIsEmpty]);
  useEffect(() => {
    reload();
    return () => owner.current?.abort();
  }, [reload]);
  const retire = useCallback((message: string) => {
    owner.current?.abort();
    setData(null);
    setDenied(false);
    setLoading(false);
    setNotice(message);
  }, []);
  useEffect(() => {
    if (notice) status.current?.focus();
  }, [notice]);
  return {
    data,
    denied,
    notice,
    loading,
    status,
    reload,
    retire,
  };
}
