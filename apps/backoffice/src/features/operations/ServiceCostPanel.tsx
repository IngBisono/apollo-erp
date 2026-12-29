import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HandCoins, History } from "lucide-react";
import { useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService } from "../../api/operations-api";
import type { ServiceCost, ServiceCostPage, ServiceCostsApi } from "../../api/service-costs-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCatalogInstant } from "../catalog/catalog-format";
import { formatAmount } from "../finance/finance-helpers";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { formatOperationDateHeading } from "./operations-helpers";
import { ServiceCostChoiceDialog } from "./ServiceCostChoiceDialog";
import {
  canHaveSupplierRate,
  describeCostSituation,
  supplierRatesSearch,
} from "./service-costs-helpers";

const copy = es.operations.costs;

type Line = ServiceCost["lines"][number];

const amountOf = (cost: ServiceCost) =>
  cost.amount && cost.currency ? formatAmount(cost.amount, cost.currency) : copy.noAmount;

function CostSource({ cost }: { cost: ServiceCost }) {
  return (
    <div className="place-name-cell">
      <span>
        {cost.chosen ? copy.sourceChosen(cost.actor_name ?? copy.someone) : copy.sourceFound}
      </span>
      {cost.rate_revision !== null && (
        <span className="help">{copy.rateRevision(cost.rate_revision)}</span>
      )}
    </div>
  );
}

function basisOf(basis: NonNullable<ServiceCost["basis"]>): string {
  return [
    formatOperationDateHeading(basis.date),
    ...("kind" in basis
      ? [es.reservations.routes.kinds[basis.kind], es.catalog.rates.modes[basis.mode]]
      : []),
    formatPassengersCompact(basis.adults, basis.children, basis.infants),
    ...("units" in basis && basis.units ? [copy.units(basis.units.count, basis.units.name)] : []),
  ].join(" · ");
}

const historyColumns: readonly DataTableColumn<ServiceCost>[] = [
  {
    key: "when",
    header: copy.history.when,
    isRowHeader: true,
    render: (cost) => formatCatalogInstant(cost.committed_at),
  },
  {
    key: "what",
    header: copy.history.what,
    render: (cost) => (
      <div className="place-name-cell">
        <span>{copy.statuses[cost.status]}</span>
        {cost.supplier_name && <span className="help">{cost.supplier_name}</span>}
        {cost.rate_id && <CostSource cost={cost} />}
      </div>
    ),
  },
  { key: "amount", header: copy.fields.amount, align: "right", render: amountOf },
  {
    key: "who",
    header: copy.history.who,
    render: (cost) => cost.actor_name ?? copy.automatic,
  },
  {
    key: "reason",
    header: copy.fields.reason,
    render: (cost) => cost.reason ?? copy.history.noReason,
  },
];

function CostBreakdown({ cost }: { cost: ServiceCost }) {
  const money = (amount: string | null) =>
    amount === null || !cost.currency ? copy.lines.notAgreed : formatAmount(amount, cost.currency);
  const columns: readonly DataTableColumn<Line>[] = [
    {
      key: "concept",
      header: copy.lines.concept,
      isRowHeader: true,
      render: (line) => copy.lines.concepts[line.concept],
    },
    { key: "quantity", header: copy.lines.quantity, align: "right", render: (l) => l.quantity },
    {
      key: "unit",
      header: copy.lines.unitAmount,
      align: "right",
      render: (line) => money(line.unit_amount),
    },
    {
      key: "subtotal",
      header: copy.lines.subtotal,
      align: "right",
      render: (line) => money(line.subtotal),
    },
  ];
  return (
    <DataTable
      title={copy.lines.title}
      caption={copy.lines.caption}
      scrollLabel={copy.lines.caption}
      columns={columns}
      rows={cost.lines}
      getRowKey={(line) => line.concept}
      status="ready"
      emptyTitle={copy.lines.empty}
    />
  );
}

/** What the supplier charges for the service. It has its own queries, so the detail works without it. */
export function ServiceCostPanel({
  costsApi,
  membership,
  csrfToken,
  service,
}: {
  costsApi: ServiceCostsApi;
  membership: Membership;
  csrfToken: string;
  service: OperationService;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [choosing, setChoosing] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const keyOf = (number: number) =>
    scopedQueryKey(membership, "operations", "costs", service.id, number);
  // The current cost is the first entry of page 1, whatever page of the history is open.
  const first = useQuery({
    queryKey: keyOf(1),
    queryFn: ({ signal }) => costsApi.history(membership, service.id, 1, signal),
  });
  const history = useQuery({
    queryKey: keyOf(page),
    queryFn: ({ signal }) => costsApi.history(membership, service.id, page, signal),
  });

  const hasSupplier = service.assignment?.kind === "supplier";
  const current = first.data?.data[0] ?? null;
  // The assignment and its costs refresh separately. Never present another supplier's amount as current.
  const mismatch = hasSupplier && current && current.supplier_id !== service.assignment.supplier_id;
  const cost = hasSupplier || current?.status === "released" ? current : null;
  const situation = describeCostSituation(service, cost);
  const canChoose =
    hasSupplier && !mismatch && !service.closed && canHaveSupplierRate(service, cost);
  const saved =
    !first.isError && !mismatch && cost?.revision === savedRevision
      ? cost.amount
        ? copy.saved(amountOf(cost))
        : copy.savedWithoutAmount
      : "";

  async function reload() {
    const result = await first.refetch();
    if (result.isError) throw result.error;
  }

  return (
    <section className="editor home-card story-stack" aria-labelledby="op-cost-heading">
      <h2 id="op-cost-heading" ref={headingRef} tabIndex={-1}>
        <HandCoins aria-hidden="true" />
        {copy.heading}
      </h2>
      <p className="help">{copy.notice}</p>
      <p className={saved ? "status lab-notice" : "sr-only"} role="status">
        {saved}
      </p>

      {!hasSupplier && (
        <p>{service.assignment ? copy.notApplicable.own : copy.notApplicable.unassigned}</p>
      )}

      {first.isPending || (mismatch && first.isFetching) ? (
        <StatePanel kind="loading" title={copy.loadingTitle} />
      ) : first.isError ? (
        <StatePanel
          kind="error"
          title={copy.errorTitle}
          description={copy.errorDescription}
          onRetry={() => void first.refetch()}
        />
      ) : mismatch ? (
        <StatePanel
          kind="error"
          title={copy.supplierChanged}
          description={copy.refreshService}
          onRetry={() =>
            void queryClient.invalidateQueries({
              queryKey: scopedQueryKey(membership, "operations"),
            })
          }
        />
      ) : (
        <>
          {(hasSupplier || cost) && (
            <>
              {situation.explanation && (
                <div className="status lab-notice">
                  <p className="state-title">{situation.title}</p>
                  <p>{situation.explanation}</p>
                  {situation.todo && !service.closed && <p>{situation.todo}</p>}
                </div>
              )}
              {hasSupplier && service.closed && <p>{copy.notApplicable.withdrawn}</p>}
              {cost && hasSupplier && (
                <dl className="context-details">
                  <dt>{copy.fields.amount}</dt>
                  <dd>
                    <strong>{amountOf(cost)}</strong>
                  </dd>
                  <dt>{copy.fields.supplier}</dt>
                  <dd>{cost.supplier_name ?? es.reservations.unavailableLabel}</dd>
                  {cost.rate_id && (
                    <>
                      <dt>{copy.fields.source}</dt>
                      <dd>
                        <CostSource cost={cost} />
                      </dd>
                    </>
                  )}
                  {cost.basis && (
                    <>
                      <dt>{copy.fields.basis}</dt>
                      <dd>{basisOf(cost.basis)}</dd>
                    </>
                  )}
                  {cost.quantity_source && (
                    <>
                      <dt>{copy.fields.quantity}</dt>
                      <dd>{copy.quantitySources[cost.quantity_source]}</dd>
                    </>
                  )}
                  <dt>{copy.fields.committedAt}</dt>
                  <dd>{formatCatalogInstant(cost.committed_at)}</dd>
                  {cost.reason && (
                    <>
                      <dt>{copy.fields.reason}</dt>
                      <dd>{cost.reason}</dd>
                    </>
                  )}
                </dl>
              )}
              {cost && cost.lines.length > 0 && <CostBreakdown cost={cost} />}
              {canChoose && (
                <div className="actions">
                  <Button
                    ref={chooseRef}
                    variant={cost?.status === "ambiguous" ? "primary" : "default"}
                    onClick={() => {
                      setSavedRevision(null);
                      setChoosing(true);
                    }}
                  >
                    {cost?.status === "agreed" ? copy.actions.change : copy.actions.choose}
                  </Button>
                  <Link
                    to="/app/catalogo"
                    search={supplierRatesSearch(service, cost) as never}
                    className="button-link"
                  >
                    {cost?.status === "rule_pending"
                      ? copy.actions.complete
                      : cost === null || cost.status === "none"
                        ? copy.actions.create
                        : copy.actions.openRates}
                  </Link>
                </div>
              )}
            </>
          )}
          {current && (
            <DataTable
              title={copy.history.title}
              icon={<History aria-hidden="true" />}
              caption={copy.history.caption}
              scrollLabel={copy.history.caption}
              columns={historyColumns}
              rows={history.data?.data ?? []}
              getRowKey={(entry) => String(entry.revision)}
              status={history.data ? "ready" : history.isError ? "error" : "loading"}
              emptyTitle={copy.history.empty}
              errorTitle={copy.history.errorTitle}
              onRetry={() => void history.refetch()}
              pagination={
                page > 1 || first.data?.has_more
                  ? {
                      page,
                      hasMore: history.data?.has_more ?? false,
                      onPageChange: setPage,
                      disabled: history.isFetching,
                    }
                  : undefined
              }
            />
          )}
        </>
      )}

      {choosing && canChoose && (
        <ServiceCostChoiceDialog
          costsApi={costsApi}
          membership={membership}
          csrfToken={csrfToken}
          service={service}
          current={cost}
          reloadCurrent={reload}
          onSaved={(entry) => {
            setChoosing(false);
            setPage(1);
            setSavedRevision(entry.revision);
            // Shown at once; the refetch below brings the rest of the history.
            queryClient.setQueryData<ServiceCostPage>(keyOf(1), (known) =>
              known && (!known.data[0] || known.data[0].revision < entry.revision)
                ? { ...known, data: [entry, ...known.data] }
                : known,
            );
            void queryClient.invalidateQueries({
              queryKey: scopedQueryKey(membership, "operations"),
            });
          }}
          onClose={() => setChoosing(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (chooseRef.current ?? headingRef.current)?.focus();
          }}
        />
      )}
    </section>
  );
}
