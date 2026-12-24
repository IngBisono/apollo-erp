import { useEffect, useRef } from "react";

/** After each rejected attempt, takes focus to the first invalid control or to the error summary. */
export function useErrorFocus<T extends HTMLElement>(attempt: number) {
  const containerRef = useRef<T>(null);
  useEffect(() => {
    if (attempt === 0) return;
    const container = containerRef.current;
    const target =
      container?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-invalid="true"] input:not(:disabled)',
      ) ?? container?.querySelector<HTMLElement>(".form-error-summary");
    target?.focus();
  }, [attempt]);
  return containerRef;
}
