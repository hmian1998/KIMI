import { Button, Card, Dropdown, Empty, Input, Pagination, Space, Typography } from 'antd';
import type { MenuProps } from 'antd';
import type { ReactNode } from 'react';

interface Props {
  rowsLength: number;
  totalRows: number;
  filteredRows: Array<Record<string, unknown>>;
  columnKeys: string[];
  reportSearch: string;
  onReportSearchChange: (value: string) => void;
  selectedReportRowLabel: string | null;
  selectedReportRowKey: string | null;
  onSelectReportRow: (value: string | null) => void;
  reportPrintMenuItems: MenuProps['items'];
  onReportPrintMenuClick: NonNullable<MenuProps['onClick']>;
  reportExportMenuItems: MenuProps['items'];
  onReportExportMenuClick: NonNullable<MenuProps['onClick']>;
  getClassicColumnLabel: (key: string) => string;
  isNumericColumnKey: (key: string) => boolean;
  getClassicCellValue: (value: unknown, key: string) => ReactNode;
  getClassicCellClassName?: (row: Record<string, unknown>, key: string) => string;
  getReportRowKey: (row: Record<string, unknown>, index: number) => string;
  classicFooterValues: Record<string, string>;
  paginated: boolean;
  currentPage: number;
  currentPageSize: number;
  onPageChange: (page: number, pageSize: number) => void;
}

export default function ReportsDetailedDataCard({
  rowsLength,
  totalRows,
  filteredRows,
  columnKeys,
  reportSearch,
  onReportSearchChange,
  selectedReportRowLabel,
  selectedReportRowKey,
  onSelectReportRow,
  reportPrintMenuItems,
  onReportPrintMenuClick,
  reportExportMenuItems,
  onReportExportMenuClick,
  getClassicColumnLabel,
  isNumericColumnKey,
  getClassicCellValue,
  getClassicCellClassName,
  getReportRowKey,
  classicFooterValues,
  paginated,
  currentPage,
  currentPageSize,
  onPageChange
}: Props) {
  return (
    <Card
      title="Detailed Report Data"
      style={{ marginTop: 12 }}
      extra={
        <Space wrap>
          <Input.Search
            allowClear
            placeholder="Search within report data..."
            value={reportSearch}
            onChange={(event) => onReportSearchChange(event.target.value)}
            style={{ width: 320 }}
          />
          <Typography.Text type="secondary">
            {filteredRows.length}/{rowsLength} rows on page{paginated ? ` • ${totalRows} total` : ''}
          </Typography.Text>
          <Typography.Text type={selectedReportRowKey ? undefined : 'secondary'}>
            {selectedReportRowLabel ? `Selected: ${selectedReportRowLabel}` : 'Click a row to select an entry'}
          </Typography.Text>
          {paginated ? (
            <Pagination
              simple
              current={currentPage}
              pageSize={currentPageSize}
              total={totalRows}
              onChange={onPageChange}
            />
          ) : null}
          <Dropdown menu={{ items: reportExportMenuItems, onClick: onReportExportMenuClick }}>
            <Button>Export</Button>
          </Dropdown>
          <Dropdown menu={{ items: reportPrintMenuItems, onClick: onReportPrintMenuClick }}>
            <Button>Print</Button>
          </Dropdown>
        </Space>
      }
    >
      {filteredRows.length ? (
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
              {filteredRows.map((row, index) => {
                const rowKey = getReportRowKey(row, index);
                return (
                  <tr
                    key={rowKey}
                    className={`reports-row-selectable${selectedReportRowKey === rowKey ? ' reports-row-selected' : ''}`}
                    onClick={() => onSelectReportRow(rowKey)}
                  >
                    {columnKeys.map((key) => {
                      const cellClassName = getClassicCellClassName?.(row, key) ?? '';
                      const classes = [isNumericColumnKey(key) ? 'num' : '', cellClassName].filter(Boolean).join(' ');
                      return (
                        <td key={`${index}-${key}`} className={classes}>
                          {getClassicCellValue(row[key], key)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
            {Object.keys(classicFooterValues).length ? (
              <tfoot>
                <tr>
                  {columnKeys.map((key, index) => (
                    <td key={`detail-footer-${key}`} className={isNumericColumnKey(key) ? 'num' : ''}>
                      {index === 0 ? 'G Total' : classicFooterValues[key] ?? ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      ) : (
        <Empty description={rowsLength ? 'No rows match the current search.' : 'No rows returned for this report.'} />
      )}
      {paginated ? (
        <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
          <Pagination
            current={currentPage}
            pageSize={currentPageSize}
            total={totalRows}
            showSizeChanger
            pageSizeOptions={['50', '100', '150', '200']}
            onChange={onPageChange}
          />
        </div>
      ) : null}
    </Card>
  );
}
