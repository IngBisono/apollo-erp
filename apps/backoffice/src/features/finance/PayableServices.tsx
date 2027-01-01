import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import type { FinanceApi, FinancePayableService } from "../../api/finance-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { formatAmount } from "./finance-helpers";
import { useFinanceBlocker } from "./finance-shared";
import { pageProps, type SupplierProps, serviceCell, serviceName } from "./supplier-shared";
import { type AgreedService, useSupplierDraft } from "./useSupplierDraft";

const copy = es.finance.suppliers;

function agreed(service: FinancePayableService): service is AgreedService {
  return (
    service.reason === null &&
    service.committed_amount !== null &&
    service.currency !== null &&
    service.cost_revision !== null &&
    Boolean(service.supplier.name)
  );
}

export function PayableServices({
  filters,
  invalid,
  onPageChange,
  ...props
}: SupplierProps & {
  filters: Parameters<FinanceApi["listPayableServices"]>[1];
  invalid: boolean;
  onPageChange: (page: number) => void;
}) {
  const { financeApi, membership } = props;
  const canRegister = hasCapability(membership, "finance.payable");
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "payable-services", filters),
    queryFn: ({ signal }) => financeApi.listPayableServices(membership, filters, signal),
    enabled: !invalid,
  });
  const blocker = useFinanceBlocker();
  const editor = useRef<HTMLHeadingElement>(null);
  const draft = useSupplierDraft(props, editor);
  const first = draft.chosen[0];
  const columns: DataTableColumn<FinancePayableService>[] = [
    { key: "service", header: copy.service, isRowHeader: true, render: serviceCell },
    { key: "supplier", header: copy.supplier, render: (s) => s.supplier.name ?? copy.unknown },
    {
      key: "cost",
      header: copy.committed,
      render: (s) =>
        s.reason === "cost_none" ? (
          <div className="place-name-cell" style={{ overflowWrap: "anywhere" }}>
            <span>{copy.missing.cost_none}</span>
            <span className="help">{s.unrated_reason ?? es.operations.dialogs.noReason}</span>
          </div>
        ) : s.reason ? (
          copy.missing[s.reason]
        ) : agreed(s) ? (
          formatAmount(s.committed_amount, s.currency)
        ) : (
          copy.unknown
        ),
    },
  ];
  if (canRegister)
    columns.push({
      key: "choose",
      header: es.finance.billing.list.choose,
      render: (s) => {
        if (!agreed(s)) return "—";
        const selected = draft.chosen.some((item) => item.service_id === s.service_id);
        if (
          !selected &&
          first &&
          (first.supplier.id !== s.supplier.id || first.currency !== s.currency)
        )
          return copy.same;
        if (!selected && draft.chosen.length >= 1000) return copy.limit;
        return (
          <span className="catalog-checkbox">
            <input
              type="checkbox"
              aria-label={`${es.finance.billing.list.choose} ${serviceName(s)}`}
              checked={selected}
              disabled={draft.locked}
              onChange={() => draft.toggle(s)}
            />
          </span>
        );
      },
    });
  return (
    <>
      {draft.notice}
      {canRegister ? (
        <div className="actions">
          {first ? (
            <>
              <span role="status">
                {copy.selection(draft.chosen.length)} · {first.supplier.name} · {first.currency}
              </span>
              <Button onClick={() => editor.current?.focus()}>{copy.review}</Button>
            </>
          ) : (
            <p className="help">{copy.add}</p>
          )}
        </div>
      ) : (
        <p className="help">{copy.readOnly}</p>
      )}
      {filters.execution_status === "no_show" && (
        <p className="status lab-notice">{copy.noShowHelp}</p>
      )}
      {!invalid && (
        <DataTable
          {...pageProps(query, onPageChange)}
          columns={columns}
          title={filters.execution_status === "no_show" ? copy.no_show : copy.sections.suppliers}
          caption={copy.sections.suppliers}
          emptyTitle={copy.empty}
          getRowKey={(s) => s.service_id}
        />
      )}
      {canRegister && draft.editor}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </>
  );
}
