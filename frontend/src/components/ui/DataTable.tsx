import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { PaginationMeta } from '../../types/api';
import { Button } from './Button';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  render: (row: T) => React.ReactNode;
}

interface DataTableProps<T> {
  columns: ColumnDef<T>[];
  data: T[];
  rowKey: (row: T) => string;
  isLoading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyMessage?: string;
  search?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  onSortChange?: (key: string) => void;
  pagination?: PaginationMeta;
  onPageChange?: (page: number) => void;
  onRowClick?: (row: T) => void;
  /** For a table that already lies on a sheet, so it needs no border of its own. */
  bare?: boolean;
}

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Search
        className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        strokeWidth={1.75}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-10 pl-9 pr-3 rounded-md border border-line-strong bg-surface text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-[3px] focus:ring-brand/25 focus:border-brand"
      />
    </div>
  );
}

/** The name in the first column, for a row that opens in a panel and has no page of its own to link to. */
export function OpenRow({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="font-semibold text-brand text-left hover:underline">
      {children}
    </button>
  );
}

/** The buttons at the end of a row. Their column has no heading. */
export function RowActions({ children }: { children: React.ReactNode }) {
  return <div className="flex justify-end gap-1 sm:-my-1.5">{children}</div>;
}

/** The list of the app, with search, sorting and pages. On a phone each row becomes a card. */
export function DataTable<T>({
  columns,
  data,
  rowKey,
  isLoading = false,
  error = null,
  emptyTitle = 'Nothing here yet',
  emptyMessage = 'If you were looking for something, try another search or filter.',
  search,
  onSearchChange,
  searchPlaceholder = 'Search',
  filters,
  sortBy,
  sortOrder,
  onSortChange,
  pagination,
  onPageChange,
  onRowClick,
  bare = false,
}: DataTableProps<T>) {
  return (
    <div>
      {(onSearchChange || filters) && (
        <div className={`${bare ? 'p-3' : 'pb-3'} flex flex-wrap items-center justify-between gap-3`}>
          {onSearchChange && (
            <SearchBox value={search ?? ''} onChange={onSearchChange} placeholder={searchPlaceholder} />
          )}
          {filters && <div className="max-sm:w-full flex items-center gap-2 flex-wrap">{filters}</div>}
        </div>
      )}

      <div className={bare ? '' : 'bg-surface border border-line border-t-2 border-t-brand rounded-b-lg shadow-card overflow-hidden'}>
        {error ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-status-errorText">{error}</p>
          </div>
        ) : (
          <div className="lf-table-room overflow-x-auto">
            <table className="lf-table w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line-strong bg-surface-subtle text-brand">
                  {columns.map((col) => {
                    const alignClass =
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    return (
                      <th
                        key={col.key}
                        className={`px-4 py-2.5 text-sm font-semibold whitespace-nowrap ${alignClass}`}
                      >
                        {col.sortable && onSortChange ? (
                          <button
                            type="button"
                            onClick={() => onSortChange(col.key)}
                            className="inline-flex items-center gap-1 hover:underline underline-offset-4"
                          >
                            <span>{col.header}</span>
                            {sortBy === col.key ? (
                              sortOrder === 'asc' ? (
                                <ArrowUp className="h-3.5 w-3.5" />
                              ) : (
                                <ArrowDown className="h-3.5 w-3.5" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3.5 w-3.5 opacity-60" />
                            )}
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              {/* The new key lets the rows fade in once, when they replace the placeholders. */}
              <tbody key={isLoading ? 'waiting' : 'rows'} className="divide-y divide-line lf-fade-in">
                {isLoading ? (
                  Array.from({ length: 5 }).map((_, idx) => (
                    <tr key={idx}>
                      {columns.map((col) => (
                        <td key={col.key} className="px-4 py-3">
                          <div className="h-4 w-3/4 lf-skeleton" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : data.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="px-4 py-12 text-center">
                      <p className="font-display text-lg font-bold text-ink">{emptyTitle}</p>
                      <p className="text-sm text-ink-secondary mt-1 whitespace-normal max-w-md mx-auto">{emptyMessage}</p>
                    </td>
                  </tr>
                ) : (
                  data.map((row) => (
                    <tr
                      key={rowKey(row)}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={`transition-colors hover:bg-surface-subtle ${onRowClick ? 'cursor-pointer' : ''}`}
                    >
                      {columns.map((col) => {
                        const alignClass =
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                              ? 'text-center'
                              : 'text-left';
                        return (
                          <td
                            key={col.key}
                            data-label={col.header || undefined}
                            className={`px-4 py-3.5 text-sm text-ink whitespace-nowrap ${alignClass}`}
                          >
                            {col.render(row)}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {pagination && pagination.totalPages > 1 && onPageChange && (
          <div className="px-4 py-3 border-t border-line flex items-center justify-between text-sm text-ink-secondary">
            <span>
              Page {pagination.page} of {pagination.totalPages}, {pagination.total} in all
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                disabled={pagination.page <= 1}
                onClick={() => onPageChange(pagination.page - 1)}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => onPageChange(pagination.page + 1)}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
