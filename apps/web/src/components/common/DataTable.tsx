import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { paginateItems } from '../../lib/uiHelpers.js';

export interface DataTableColumn<T> {
  key: string;
  header: React.ReactNode;
  render: (row: T) => React.ReactNode;
  align?: 'left' | 'right' | 'center';
  headerClassName?: string;
  cellClassName?: string;
}

export interface DataTableProps<T> {
  columns: readonly DataTableColumn<T>[];
  data: readonly T[];
  getRowKey: (row: T) => string;
  emptyState?: React.ReactNode;
  defaultPageSize?: number;
  pageSizeOptions?: readonly number[];
  showPagination?: boolean;
  minTableWidthClass?: string;
  className?: string;
  testId?: string;
}

export function DataTable<T>({
  columns,
  data,
  getRowKey,
  emptyState,
  defaultPageSize = 10,
  pageSizeOptions = [10, 25, 50],
  showPagination = true,
  minTableWidthClass = 'min-w-[600px]',
  className,
  testId,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const paged = useMemo(
    () => (showPagination ? paginateItems(data, page, pageSize) : {
      items: data,
      page: 1,
      pageSize: data.length || defaultPageSize,
      totalItems: data.length,
      totalPages: 1,
      startItem: data.length ? 1 : 0,
      endItem: data.length,
    }),
    [data, page, pageSize, showPagination, defaultPageSize]
  );

  useEffect(() => {
    if (page > paged.totalPages) {
      setPage(paged.totalPages);
    }
  }, [page, paged.totalPages]);

  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div
      data-testid={testId}
      className={cn(
        'rounded-[var(--imac-card-radius,18px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-card shadow-imac overflow-hidden',
        className
      )}
    >
      <div className="w-full overflow-x-auto">
        <table className={cn('w-full border-collapse text-left text-sm', minTableWidthClass)}>
          <thead>
            <tr className="border-b border-imac-border bg-muted/40 text-muted-foreground">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    'px-4 py-3 text-xs font-extrabold tracking-wide whitespace-nowrap',
                    col.align === 'right' && 'text-right',
                    col.align === 'center' && 'text-center',
                    col.headerClassName
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-imac-border bg-card">
            {paged.items.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                >
                  {t('ui.table.noRows', { defaultValue: 'No items to display.' })}
                </td>
              </tr>
            ) : (
              paged.items.map((row) => (
                <tr
                  key={getRowKey(row)}
                  className="transition-colors hover:bg-accent/35"
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        'px-4 py-3 align-middle text-foreground',
                        col.align === 'right' && 'text-right',
                        col.align === 'center' && 'text-center',
                        col.cellClassName
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showPagination && data.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-imac-border bg-card px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <label htmlFor={`${testId ?? 'datatable'}-rows`} className="font-semibold">
              {t('ui.table.rowsPerPage', { defaultValue: 'Rows per page' })}
            </label>
            <select
              id={`${testId ?? 'datatable'}-rows`}
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="h-8 rounded-full border border-imac-border bg-card px-2.5 text-xs font-bold text-foreground"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className="font-semibold">
              {t('ui.table.showingRange', {
                start: paged.startItem,
                end: paged.endItem,
                total: paged.totalItems,
                defaultValue: `Showing ${paged.startItem}–${paged.endItem} of ${paged.totalItems}`,
              })}
            </span>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={paged.page <= 1}
                aria-label={t('ui.table.prevPage', { defaultValue: 'Previous page' })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-imac-border bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[4.5rem] text-center font-bold text-foreground">
                {t('ui.table.pageOf', {
                  page: paged.page,
                  totalPages: paged.totalPages,
                  defaultValue: `${paged.page} / ${paged.totalPages}`,
                })}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(paged.totalPages, p + 1))}
                disabled={paged.page >= paged.totalPages}
                aria-label={t('ui.table.nextPage', { defaultValue: 'Next page' })}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-imac-border bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
