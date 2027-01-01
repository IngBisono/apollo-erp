import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { es } from "../i18n/es";
import { Button } from "./Button";
import { StatePanel } from "./StatePanel";

export type DataTableColumn<T> = {
  key: string;
  header: string;
  align?: "left" | "right";
  className?: string;
  isRowHeader?: boolean;
  render: (row: T) => ReactNode;
};

export type DataTablePagination = {
  page: number;
  pageSize?: number;
  total?: number;
  hasMore?: boolean;
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
  disabled?: boolean;
};

type Props<T> = {
  title: string;
  icon?: ReactNode;
  toolbarActions?: ReactNode;
  caption: string;
  scrollLabel?: string;
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowKey: (row: T) => string;
  status: "loading" | "ready" | "error";
  loadingTitle?: string;
  emptyTitle: string;
  emptyDescription?: string;
  errorTitle?: string;
  errorDescription?: string;
  onRetry?: () => void;
  pagination?: DataTablePagination;
  footer?: ReactNode;
  ariaLabel?: string;
};

export function DataTable<T>({
  title,
  icon,
  toolbarActions,
  caption,
  scrollLabel = es.patterns.table.scrollRegionDefault,
  columns,
  rows,
  getRowKey,
  status,
  loadingTitle = es.patterns.table.defaultLoading,
  emptyTitle,
  emptyDescription,
  errorTitle = es.patterns.table.defaultError,
  errorDescription,
  onRetry,
  pagination,
  footer,
  ariaLabel,
}: Props<T>) {
  const isLoading = status === "loading";
  const isError = status === "error";
  const isReady = status === "ready";
  const hasNext = (() => {
    if (!pagination || !isReady) return false;
    if (typeof pagination.hasMore === "boolean") return pagination.hasMore;
    if (typeof pagination.total === "number" && typeof pagination.pageSize === "number") {
      return pagination.page * pagination.pageSize < pagination.total;
    }
    return false;
  })();

  const totalText =
    isReady && pagination && typeof pagination.total === "number" && pagination.itemLabel
      ? `${es.patterns.table.totalLabel(pagination.total, pagination.itemLabel)} · `
      : "";

  return (
    <section className="list-panel" aria-label={ariaLabel ?? title}>
      <div className="list-toolbar">
        <span>
          {icon}
          {title}
        </span>
        {toolbarActions && <div className="actions">{toolbarActions}</div>}
      </div>

      {isLoading ? (
        <StatePanel kind="loading" title={loadingTitle} />
      ) : isError ? (
        <StatePanel
          kind="error"
          title={errorTitle}
          description={errorDescription}
          onRetry={onRetry}
        />
      ) : rows.length === 0 ? (
        <StatePanel kind="empty" title={emptyTitle} description={emptyDescription} />
      ) : (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable data tables require a keyboard stop when overflowing horizontally.
        <section className="table-scroll" tabIndex={0} aria-label={scrollLabel}>
          <table className="dense-table data-table-responsive">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={column.align === "right" ? "align-right" : undefined}
                  >
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={getRowKey(row)}>
                  {columns.map((column) => {
                    const isActions = column.key === "actions";
                    const cellClass = [
                      column.className,
                      column.align === "right" ? "align-right" : undefined,
                      isActions ? "data-cell-actions" : undefined,
                    ]
                      .filter(Boolean)
                      .join(" ");
                    if (column.isRowHeader) {
                      return (
                        <th
                          key={column.key}
                          scope="row"
                          data-label={column.header}
                          className={cellClass || undefined}
                        >
                          {column.render(row)}
                        </th>
                      );
                    }
                    return (
                      <td
                        key={column.key}
                        data-label={isActions ? undefined : column.header}
                        className={cellClass || undefined}
                      >
                        {column.render(row)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {footer && <tfoot>{footer}</tfoot>}
          </table>
        </section>
      )}

      {pagination && (
        <div className="pagination">
          <span>
            {totalText}
            {es.patterns.table.pageLabel(pagination.page)}
          </span>
          <div className="actions">
            <Button
              aria-label={es.patterns.table.previousPage}
              disabled={pagination.disabled || isLoading || pagination.page <= 1}
              onClick={() => pagination.onPageChange(pagination.page - 1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              aria-label={es.patterns.table.nextPage}
              disabled={pagination.disabled || isLoading || !hasNext}
              onClick={() => pagination.onPageChange(pagination.page + 1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
