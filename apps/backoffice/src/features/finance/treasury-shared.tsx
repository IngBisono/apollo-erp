import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { FinanceApi, FinanceBoxId, FinanceTreasuryBox } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { FilterBar } from "../../components/FilterBar";
import { es } from "../../i18n/es";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { FinanceDateRange, FinancePageFrame } from "./finance-shared";

const copy = es.finance.treasury;
const names = es.finance.receipts;
export const NO_FILTERS = { status: "all", from: "", to: "", journal: "", page: 1 } as const;

type ListView = "deposits" | "closings" | "reconciliations";

const sections = [
  { id: "boxes", to: "/app/finanzas/caja" },
  { id: "deposits", to: "/app/finanzas/caja/depositos" },
  { id: "closings", to: "/app/finanzas/caja/cierres" },
  { id: "reconciliations", to: "/app/finanzas/caja/conciliaciones" },
] as const;

export function boxName({ type, currency, branch_id }: FinanceBoxId): string {
  return names.boxes[type](names.currencyNames[currency], branch_id);
}

const boxKey = ({ branch_id, currency }: FinanceBoxId) => `${branch_id}|${currency}`;

export function useTreasuryBoxes(financeApi: FinanceApi, membership: Membership) {
  return useQuery({
    queryKey: scopedQueryKey(membership, "finance", "boxes"),
    queryFn: ({ signal }) => financeApi.listTreasuryBoxes(membership, signal),
    // Another person may close a day or register something meanwhile.
    staleTime: 0,
  });
}

/** The cash boxes or the banks as options of a form. The branch goes first, so that a narrow field never cuts it. */
export function boxOptions(boxes: readonly FinanceTreasuryBox[], type: FinanceBoxId["type"]) {
  return boxes
    .filter((box) => box.type === type)
    .map((box) => ({
      value: boxKey(box),
      label: copy.boxOption(box.branch_id, names.currencyNames[box.currency]),
      box,
    }));
}

/** The frame of finance with the sections of this part. */
export function TreasuryFrame({
  section,
  membership,
  children,
  ...frame
}: Omit<ComponentProps<typeof FinancePageFrame>, "current" | "writeCapabilities"> & {
  section: (typeof sections)[number]["id"];
  children: ReactNode;
}) {
  return (
    <FinancePageFrame {...frame} current="treasury" membership={membership}>
      <nav className="catalog-subnav" aria-label={copy.sectionsLabel}>
        {sections.map(({ id, to }) => (
          <Link
            key={id}
            to={to}
            activeOptions={{ exact: true }}
            aria-current={section === id ? "page" : undefined}
            className="catalog-subnav-link"
          >
            {copy.sections[id]}
          </Link>
        ))}
      </nav>
      {!hasCapability(membership, "finance.treasury") && (
        <p className="status lab-notice">{es.finance.readOnlyNotice}</p>
      )}
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      {children}
    </FinancePageFrame>
  );
}

/** Status, branch, currency and dates of the lists of this part. */
export function TreasuryFilters<TView extends ListView>({
  membership,
  boxes = [],
  statuses,
  search,
  onSearchChange,
}: {
  membership: Membership;
  boxes: readonly FinanceTreasuryBox[] | undefined;
  statuses: readonly { value: FinanceUrlSearch<TView>["status"]; label: string }[];
  search: FinanceUrlSearch<TView>;
  onSearchChange: (next: FinanceUrlSearch<TView>) => void;
}) {
  const change = (patch: Partial<FinanceUrlSearch<TView>>) =>
    onSearchChange({ ...search, ...patch, page: 1 });
  // The chosen one stays even when they could not be read.
  const branches = [
    ...new Set([...(search.branch ? [search.branch] : []), ...boxes.map((box) => box.branch_id)]),
  ];
  const currencies = es.finance.billing.currencies;
  return (
    <FilterBar
      hideSearch
      values={{ q: "", status: search.status, page: search.page }}
      statusOptions={statuses}
      extraSelects={[
        // Whoever has a single branch only ever sees its own.
        ...(membership.scope.branch_id === null
          ? [
              {
                key: "branch",
                label: copy.branch,
                value: search.branch ?? "all",
                options: [
                  { value: "all", label: copy.allBranches },
                  ...branches.map((value) => ({ value, label: value })),
                ],
                onChange: (value: string) =>
                  change({ branch: value === "all" ? undefined : value } as Partial<typeof search>),
              },
            ]
          : []),
        {
          key: "currency",
          label: es.finance.billing.filters.currency,
          value: search.currency ?? "all",
          options: [
            { value: "all", label: es.finance.billing.situations.all },
            { value: "DOP", label: currencies.DOP },
            { value: "USD", label: currencies.USD },
          ],
          onChange: (value) =>
            change({ currency: value === "all" ? undefined : value } as Partial<typeof search>),
        },
      ]}
      extraActiveCount={Number(Boolean(search.from)) + Number(Boolean(search.to))}
      extraFields={
        <FinanceDateRange
          from={search.from}
          to={search.to}
          onChange={(range) => change(range as Partial<typeof search>)}
        />
      }
      activeSummary={es.finance.filters.summary}
      onChange={(next) =>
        onSearchChange({
          ...search,
          status: next.status as typeof search.status,
          page: next.page,
        })
      }
      onClearAll={() => onSearchChange({ ...NO_FILTERS } as FinanceUrlSearch<TView>)}
    />
  );
}

/** Asking another person for something from a detail: its dialog, what happened and where the focus goes. */
export function useDetailAction<TAction extends string>(
  membership: Membership,
  headingRef?: RefObject<HTMLHeadingElement | null>,
) {
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [asking, setAsking] = useState<TAction | null>(null);
  const [notice, setNotice] = useState("");
  // The button that asked for it is gone, so the focus goes to what happened.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  return {
    asking,
    refresh,
    open(action: TAction, trigger: HTMLElement) {
      triggerRef.current = trigger;
      setNotice("");
      setAsking(action);
    },
    done(message: string) {
      setAsking(null);
      setNotice(message);
      refresh();
    },
    close() {
      setAsking(null);
      window.setTimeout(() => {
        const trigger = triggerRef.current;
        (trigger?.isConnected ? trigger : headingRef?.current)?.focus();
      }, 0);
    },
    notice: notice && (
      <p ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
        {notice}
      </p>
    ),
  };
}

/** The filters of the address as the server names them, without the status, which each list has its own. */
export function treasuryQuery<TView extends ListView>(search: FinanceUrlSearch<TView>) {
  return {
    from: search.from,
    to: search.to,
    branch_id: search.branch,
    currency: search.currency,
  };
}
