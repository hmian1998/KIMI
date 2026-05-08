import { Card, Empty, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import type { CustomReportSectionKey } from '../../utils/custom-report-generator';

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

interface ChartDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  meta?: string;
}

interface MixDatum {
  label: string;
  value: number;
  helper?: string;
}

interface ReportVisualMetric {
  label: string;
  value: string;
  helper?: string;
  tone?: 'emerald' | 'ink' | 'blue' | 'gold';
}

interface ReportVisualTable {
  title: string;
  columns: string[];
  rows: string[][];
  note?: string;
}

interface ReportVisualPresentation {
  eyebrow: string;
  title: string;
  subtitle: string;
  metrics: ReportVisualMetric[];
  barChart?: {
    primaryLabel: string;
    secondaryLabel?: string;
    data: ChartDatum[];
  };
  donutChart?: {
    title: string;
    totalLabel: string;
    data: MixDatum[];
  };
  tables: ReportVisualTable[];
}

interface Props {
  title: string;
  sectionKeys: CustomReportSectionKey[];
  summaryItems: SummaryItem[];
  activeFilters: ActiveFilter[];
  classicFooterValues: Record<string, string>;
  visualPresentation: ReportVisualPresentation | null;
  getClassicColumnLabel: (key: string) => string;
}

function renderSectionBody(key: CustomReportSectionKey, props: Props): ReactNode | null {
  switch (key) {
    case 'overview': {
      const metrics = props.visualPresentation?.metrics?.length
        ? props.visualPresentation.metrics.slice(0, 6).map((item) => ({
            key: item.label,
            label: item.label,
            value: item.value,
            helper: item.helper
          }))
        : props.summaryItems.slice(0, 6).map((item) => ({
            key: item.key,
            label: item.label,
            value: String(item.value),
            helper: undefined
          }));
      if (!metrics.length) {
        return null;
      }
      return (
        <div className="reports-custom-sections__metric-grid">
          {metrics.map((item) => (
            <div key={item.key} className="reports-custom-sections__metric-card">
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              {item.helper ? <small>{item.helper}</small> : null}
            </div>
          ))}
        </div>
      );
    }
    case 'filters': {
      if (!props.activeFilters.length) {
        return null;
      }
      return (
        <Space wrap>
          {props.activeFilters.map((filter) => (
            <Tag key={filter.label} color="blue">
              {filter.label}: {filter.value}
            </Tag>
          ))}
        </Space>
      );
    }
    case 'trend': {
      const data = props.visualPresentation?.barChart?.data ?? [];
      if (!data.length) {
        return null;
      }
      return (
        <div className="reports-custom-sections__list">
          {data.slice(0, 6).map((item) => (
            <div key={item.label} className="reports-custom-sections__list-row">
              <span>{item.label}</span>
              <strong>{item.value.toLocaleString('en-PK')}</strong>
              {typeof item.secondaryValue === 'number' ? <small>{item.secondaryValue.toLocaleString('en-PK')}</small> : null}
            </div>
          ))}
        </div>
      );
    }
    case 'distribution': {
      const data = props.visualPresentation?.donutChart?.data ?? [];
      if (!data.length) {
        return null;
      }
      return (
        <div className="reports-custom-sections__list">
          {data.slice(0, 6).map((item) => (
            <div key={item.label} className="reports-custom-sections__list-row">
              <span>{item.label}</span>
              <strong>{item.value.toLocaleString('en-PK')}</strong>
              {item.helper ? <small>{item.helper}</small> : null}
            </div>
          ))}
        </div>
      );
    }
    case 'insightTables': {
      const tables = props.visualPresentation?.tables ?? [];
      if (!tables.length) {
        return null;
      }
      return (
        <div className="reports-custom-sections__table-stack">
          {tables.slice(0, 3).map((table) => (
            <div key={table.title} className="reports-custom-sections__table-card">
              <strong>{table.title}</strong>
              <div className="reports-custom-sections__table-wrap">
                <table className="reports-classic-table">
                  <thead>
                    <tr>
                      {table.columns.map((column) => (
                        <th key={column}>{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, rowIndex) => (
                      <tr key={`${table.title}-${rowIndex}`}>
                        {row.map((cell, cellIndex) => (
                          <td key={`${table.title}-${rowIndex}-${cellIndex}`}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {table.note ? <Typography.Text type="secondary">{table.note}</Typography.Text> : null}
            </div>
          ))}
        </div>
      );
    }
    case 'grandTotals': {
      const entries = Object.entries(props.classicFooterValues);
      if (!entries.length) {
        return null;
      }
      return (
        <div className="reports-custom-sections__metric-grid">
          {entries.map(([keyName, value]) => (
            <div key={keyName} className="reports-custom-sections__metric-card">
              <span>{props.getClassicColumnLabel(keyName)}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

const SECTION_TITLE: Record<CustomReportSectionKey, string> = {
  overview: 'Overview',
  filters: 'Saved Filters',
  trend: 'Trend Snapshot',
  distribution: 'Distribution Snapshot',
  insightTables: 'Insight Tables',
  grandTotals: 'Grand Totals'
};

export default function CustomReportSectionsCard(props: Props) {
  const visibleSections = props.sectionKeys
    .map((key) => ({ key, body: renderSectionBody(key, props) }))
    .filter((entry) => entry.body);

  return (
    <Card title={`${props.title} Summary`} style={{ marginTop: 12 }}>
      {visibleSections.length ? (
        <div className="reports-custom-sections__stack">
          {visibleSections.map((section) => (
            <section key={section.key} className="reports-custom-sections__section">
              <div className="reports-custom-sections__section-head">
                <strong>{SECTION_TITLE[section.key]}</strong>
              </div>
              {section.body}
            </section>
          ))}
        </div>
      ) : (
        <Empty description="No saved section blocks produced data for this report." />
      )}
    </Card>
  );
}
