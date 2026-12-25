import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useRef } from "react";
import type { FinanceApi, FinanceInvoice } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { saveFile } from "../../lib/save-file";
import { ApiRequestError } from "../../lib/server-errors";

const copy = es.finance.invoices;

/** Saves the PDF of an issued invoice. The server records every download. */
export function InvoiceDownload({
  financeApi,
  membership,
  csrfToken,
  invoice,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  invoice: FinanceInvoice;
}) {
  // Kept after a failure so that retrying is not recorded as another download.
  const operationId = useRef<string | null>(null);
  const download = useMutation({
    mutationFn: async () => {
      operationId.current ??= crypto.randomUUID();
      const file = await financeApi.downloadInvoice(membership, csrfToken, invoice.id, {
        operation_id: operationId.current,
      });
      operationId.current = null;
      saveFile(file, `factura-${invoice.number.replaceAll("/", "-")}.pdf`);
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status === 409) operationId.current = null;
    },
  });

  return (
    <>
      <Button
        pending={download.isPending}
        pendingLabel={copy.downloading}
        onClick={() => download.mutate()}
      >
        <Download aria-hidden="true" />
        {copy.download}
      </Button>
      {download.isError && (
        <p className="field-error" role="alert">
          {download.error.message}
        </p>
      )}
    </>
  );
}
