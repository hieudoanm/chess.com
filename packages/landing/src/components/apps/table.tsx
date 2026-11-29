'use client';

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export interface SortState {
  key: string;
  dir: 1 | -1;
}

export interface Column<T> {
  key: string;
  label: ReactNode;
  render: (row: T, index: number) => ReactNode;
  value?: (row: T) => string | number;
  className?: string;
}

interface SortableTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  initialSort: SortState;
  rowKey?: (row: T, index: number) => string;
}

const TH_CLASS =
  'text-base-content/60 px-3 py-2 text-left text-xs font-semibold tracking-wider uppercase whitespace-nowrap';
const TD_CLASS = 'px-3 py-2 align-middle whitespace-nowrap';

export function sortedRows<T>(
  rows: T[],
  sort: SortState,
  value: (row: T, key: string) => string | number
): T[] {
  if (!sort.key) return rows;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    const cmp =
      typeof x === 'string' && typeof y === 'string'
        ? x.localeCompare(y)
        : Number(x) - Number(y);
    return cmp * sort.dir;
  });
}

export function SortableTable<T>({
  columns,
  rows,
  initialSort,
  rowKey,
}: SortableTableProps<T>): ReactNode {
  const [sort, setSort] = useState<SortState>(initialSort);

  const valueOf = (row: T, key: string): string | number => {
    const col = columns.find((c) => c.key === key);
    return col?.value ? col.value(row) : '';
  };

  const sorted = useMemo(
    () => sortedRows(rows, sort, valueOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, sort, columns]
  );

  const toggle = (key: string, sample: T | undefined) => {
    setSort((prev) => {
      if (prev.key === key) return { key, dir: prev.dir === 1 ? -1 : 1 };
      const col = columns.find((c) => c.key === key);
      const v = col?.value && sample !== undefined ? col.value(sample) : 0;
      return { key, dir: typeof v === 'string' ? 1 : -1 };
    });
  };

  return (
    <div className="border-base-300 max-h-[30rem] overflow-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="bg-base-200/60 sticky top-0">
          <tr className="border-base-300 border-b">
            {columns.map((col) => {
              const active = sort.key === col.key;
              const arrow = active ? (sort.dir > 0 ? ' ▲' : ' ▼') : '';
              const inner = (
                <>
                  {col.label}
                  {arrow}
                </>
              );
              return (
                <th key={col.key} className={TH_CLASS}>
                  {col.value ? (
                    <button
                      type="button"
                      onClick={() => toggle(col.key, rows[0])}
                      className="hover:text-base-content cursor-pointer select-none">
                      {inner}
                    </button>
                  ) : (
                    inner
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-base-300 divide-y">
          {sorted.map((row, i) => (
            <tr key={rowKey ? rowKey(row, i) : i}>
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`${TD_CLASS} ${col.className ?? ''}`}>
                  {col.render(row, i)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
