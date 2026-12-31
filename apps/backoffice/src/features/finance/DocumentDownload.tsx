import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { saveFile } from "../../lib/save-file";
import { ApiRequestError } from "../../lib/server-errors";

const copy = es.finance.invoices;

/** Saves a generated PDF or CSV file. The server records every download or export. */
export function DocumentDownload({
  kind,
  number,
  filename,
  label = copy.download,
  pendingLabel = copy.downloading,
  hint,
  resetKey,
  validate,
  request,
}: {
  kind?: "factura" | "nota-de-credito" | "recibo";
  number?: string;
  filename?: string;
  label?: string;
  pendingLabel?: string;
  hint?: string;
  resetKey?: string;
  validate?: () => string | null;
  request: (body: { operation_id: string }) => Promise<Blob>;
}) {
  // Kept after a failure so that retrying is not recorded as another download.
  const operationId = useRef<string | null>(null);
  const [validationError, setValidationError] = useState("");
  const hintId = useId();
  const resolvedFilename =
    filename ?? (kind && number ? `${kind}-${number.replaceAll("/", "-")}.pdf` : "archivo");

  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey intentionally clears pending operation id and error when parameters change
  useEffect(() => {
    operationId.current = null;
    setValidationError("");
  }, [resetKey]);

  const download = useMutation({
    mutationFn: async () => {
      operationId.current ??= crypto.randomUUID();
      const file = await request({ operation_id: operationId.current });
      operationId.current = null;
      saveFile(file, resolvedFilename);
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status === 409) operationId.current = null;
    },
  });

  const errorMessage = validationError || (download.isError ? download.error.message : "");

  return (
    <>
      <Button
        pending={download.isPending}
        pendingLabel={pendingLabel}
        aria-describedby={hint ? hintId : undefined}
        onClick={() => {
          const message = validate?.() ?? null;
          if (message) {
            setValidationError(message);
            return;
          }
          setValidationError("");
          download.mutate();
        }}
      >
        <Download aria-hidden="true" />
        {label}
      </Button>
      {hint && (
        <p id={hintId} className="help">
          {hint}
        </p>
      )}
      {errorMessage && (
        <p className="field-error" role="alert">
          {errorMessage}
        </p>
      )}
    </>
  );
}
