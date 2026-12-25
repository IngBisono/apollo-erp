import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useRef } from "react";
import type { Membership } from "../../api/identity-response";
import type { ReservationsApi, ReservationVoucher } from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";

const copy = es.reservations.voucher;

/** Issues the previewed revision and saves its PDF. Only an active reservation has one. */
export function ReservationVoucherDownload({
  reservationsApi,
  membership,
  csrfToken,
  reservationId,
  voucher,
}: {
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  reservationId: string;
  voucher: ReservationVoucher;
}) {
  const queryClient = useQueryClient();
  // Kept after a failure so that retrying cannot issue the same voucher twice.
  const pending = useRef<{ revision: number; operationId: string } | null>(null);
  const download = useMutation({
    mutationFn: async () => {
      if (pending.current?.revision !== voucher.revision)
        pending.current = { revision: voucher.revision, operationId: crypto.randomUUID() };
      const issue = await reservationsApi.issueReservationVoucher(
        membership,
        csrfToken,
        reservationId,
        { operation_id: pending.current.operationId, expected_revision: voucher.revision },
      );
      saveFile(
        await reservationsApi.downloadReservationVoucher(membership, reservationId, issue.id),
        `voucher-${voucher.code}.pdf`,
      );
      pending.current = null;
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status === 409) {
        pending.current = null;
        for (const resource of ["detail", "voucher"])
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "reservations", resource, reservationId),
          });
      }
    },
  });

  if (voucher.status !== "active") return null;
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

function saveFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers read the address after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
