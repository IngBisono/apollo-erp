import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { saveFile } from "../../lib/save-file";
import { ApiRequestError } from "../../lib/server-errors";

const copy = es.finance.invoices;

/** Saves the PDF of an invoice, a credit note or a receipt. The server records every download. */
export function DocumentDownload({
  kind,
  number,
  label = copy.download,
  pendingLabel = copy.downloading,
  request,
}: {
  kind: "factura" | "nota-de-credito" | "recibo";
  number: string;
  label?: string;
  pendingLabel?: string;
  request: (body: { operation_id: string }) => Promise<Blob>;
}) {
  // Kept after a failure so that retrying is not recorded as another download.
  const operationId = useRef<string | null>(null);
  const download = useMutation({
    mutationFn: async () => {
      operationId.current ??= crypto.randomUUID();
      const file = await request({ operation_id: operationId.current });
      operationId.current = null;
      saveFile(file, `${kind}-${number.replaceAll("/", "-")}.pdf`);
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status === 409) operationId.current = null;
    },
  });

  return (
    <>
      <Button
        pending={download.isPending}
        pendingLabel={pendingLabel}
        onClick={() => download.mutate()}
      >
        <Download aria-hidden="true" />
        {label}
      </Button>
      {download.isError && (
        <p className="field-error" role="alert">
          {download.error.message}
        </p>
      )}
    </>
  );
}
