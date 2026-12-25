import { cn } from '../../lib/cn.js';
import { EmptyState } from './EmptyState.jsx';

/**
 * Responsive Table: renders a semantic table on >=640px (sm) and stacked cards below 640px.
 * Minimum table font size is 14px (text-sm) per design rules.
 */
export function Table({
  columns = [],
  rows = [],
  rowKey = (row, idx) => row.id || row._id || idx,
  emptyTitle = 'No records found',
  emptyDescription = 'There is nothing to display here yet.',
  caption,
  className,
}) {
  if (!rows.length) {
    return (
      <div className={cn('rounded-card border border-border bg-surface p-6', className)}>
        <EmptyState title={emptyTitle} description={emptyDescription} />
      </div>
    );
  }

  return (
    <div className={cn('w-full', className)}>
      {/* Desktop / tablet table (>=640px) */}
      <div className="hidden overflow-x-auto rounded-card border border-border bg-surface sm:block ln-card-shadow">
        <table className="w-full border-collapse text-left text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-border bg-bg/70 text-muted">
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cn(
                    'px-4 py-3 font-semibold whitespace-nowrap',
                    col.align === 'right' && 'text-right',
                    col.className
                  )}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, idx) => (
              <tr
                key={rowKey(row, idx)}
                className="transition-colors hover:bg-bg/50"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'px-4 py-3 text-text align-middle',
                      col.align === 'right' && 'text-right',
                      col.cellClassName
                    )}
                  >
                    {col.render ? col.render(row) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card list (<640px) */}
      <ul className="space-y-3 sm:hidden">
        {rows.map((row, idx) => (
          <li
            key={rowKey(row, idx)}
            className="rounded-card border border-border bg-surface p-4 space-y-2.5 ln-card-shadow"
          >
            {columns.map((col) => (
              <div
                key={col.key}
                className="flex items-start justify-between gap-3 text-sm"
              >
                <span className="shrink-0 font-medium text-muted">
                  {col.label}
                </span>
                <span className="text-right text-text">
                  {col.render ? col.render(row) : row[col.key]}
                </span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
