import { Empty } from 'antd';
import type { ReactNode } from 'react';

interface SummaryItem {
  key: string;
  label: string;
  value: string | number;
  numeric?: boolean;
}

interface ActiveFilter {
  label: string;
  value: string;
}

interface Props {
  rowsLength: number;
  filteredRowsLength: number;
  selectedReportLabel: string;
  fromLabel: string;
  toLabel: string;
  selectedShopLabel: string;
  generatedAtLabel: string;
  classicSummaryItems: SummaryItem[];
  activeFilters: ActiveFilter[];
  columnKeys: string[];
  classicPreviewRows: Array<Record<string, unknown>>;
  classicFooterValues: Record<string, string>;
  getClassicColumnLabel: (key: string) => string;
  isNumericColumnKey: (key: string) => boolean;
  getClassicCellValue: (value: unknown, key: string) => ReactNode;
  getClassicCellClassName?: (row: Record<string, unknown>, key: string) => string;
}

function formatClassicNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export default function ReportsClassicContent({
  rowsLength,
  filteredRowsLength,
  selectedReportLabel,
  fromLabel,
  toLabel,
  selectedShopLabel,
  generatedAtLabel,
  classicSummaryItems,
  activeFilters,
  columnKeys,
  classicPreviewRows,
  classicFooterValues,
  getClassicColumnLabel,
  isNumericColumnKey,
  getClassicCellValue,
  getClassicCellClassName
}: Props) {
  if (!rowsLength) {
    return (
      <div className="reports-empty-shell">
        <Empty description="Run a report to view the report preview." />
      </div>
    );
  }

  return (
    <div className="reports-classic-shell">
      <div className="reports-classic-header">
        <h2>{selectedReportLabel}</h2>
        <p>
          {fromLabel} to {toLabel}
        </p>
        <div className="reports-classic-subline">
          <span>{selectedShopLabel}</span>
          <span>Generated: {generatedAtLabel}</span>
          <span>
            Rows: {filteredRowsLength}/{rowsLength}
          </span>
        </div>
      </div>

      {classicSummaryItems.length ? (
        <div className="reports-classic-summary-grid">
          {classicSummaryItems.map((item) => (
            <div key={item.key} className="reports-classic-summary-card">
              <span>{item.label}</span>
              <strong>{item.numeric ? formatClassicNumber(Number(item.value)) : String(item.value)}</strong>
            </div>
          ))}
        </div>
      ) : null}

      {activeFilters.length ? (
        <div className="reports-classic-filter-line">
          {activeFilters.map((filter) => (
            <span key={filter.label}>
              <strong>{filter.label}:</strong> {filter.value}
            </span>
          ))}
        </div>
      ) : null}

      <div className="reports-classic-table-wrap">
        <table className="reports-classic-table">
          <thead>
            <tr>
              {columnKeys.map((key) => (
                <th key={key} className={isNumericColumnKey(key) ? 'num' : ''}>
                  {getClassicColumnLabel(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {classicPreviewRows.length ? (
              classicPreviewRows.map((row, rowIndex) => (
                <tr key={`classic-preview-${rowIndex}`}>
                  {columnKeys.map((key) => {
                    const cellClassName = getClassicCellClassName?.(row, key) ?? '';
                    const classes = [isNumericColumnKey(key) ? 'num' : '', cellClassName].filter(Boolean).join(' ');
                    return (
                      <td key={`${rowIndex}-${key}`} className={classes}>
                        {getClassicCellValue(row[key], key)}
                      </td>
                    );
                  })}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={Math.max(columnKeys.length, 1)} className="empty">
                  No rows returned for this report.
                </td>
              </tr>
            )}
          </tbody>
          {Object.keys(classicFooterValues).length ? (
            <tfoot>
              <tr>
                {columnKeys.map((key, index) => (
                  <td key={`footer-${key}`} className={isNumericColumnKey(key) ? 'num' : ''}>
                    {index === 0 ? 'G Total' : classicFooterValues[key] ?? ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      {filteredRowsLength > classicPreviewRows.length ? (
        <p className="reports-classic-note">
          Showing {classicPreviewRows.length} rows in preview. Full report data remains below and print includes the filtered
          rows.
        </p>
      ) : null}
    </div>
  );
}
