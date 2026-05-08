import { Empty } from 'antd';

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
  visualPresentation: ReportVisualPresentation;
  selectedReportLabel: string;
  generatedAtLabel: string;
  rowsLength: number;
}

function formatWholeNumber(value: number) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return new Intl.NumberFormat().format(Math.round(value));
}

function ReportBarLineChart({
  data,
  primaryLabel,
  secondaryLabel
}: {
  data: ChartDatum[];
  primaryLabel: string;
  secondaryLabel?: string;
}) {
  if (!data.length) {
    return <Empty description="No chart data available." />;
  }

  const maxValue = Math.max(...data.map((item) => item.value), 1);
  const hasSecondary = data.some((item) => typeof item.secondaryValue === 'number');
  const maxSecondary = hasSecondary ? Math.max(...data.map((item) => item.secondaryValue ?? 0), 1) : 1;

  const linePoints = data
    .map((item, index) => {
      const x = 40 + index * 82 + 28;
      const normalized = (item.secondaryValue ?? 0) / maxSecondary;
      const y = 172 - normalized * 118;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <div className="reports-chart-card">
      <div className="reports-chart-header">
        <div>
          <p className="reports-section-kicker">{primaryLabel}</p>
          <h4>Performance Trend</h4>
        </div>
        <div className="reports-chart-legend">
          <span className="reports-legend-chip reports-legend-primary">{primaryLabel}</span>
          {secondaryLabel ? <span className="reports-legend-chip reports-legend-secondary">{secondaryLabel}</span> : null}
        </div>
      </div>
      <svg viewBox="0 0 560 240" className="reports-chart-svg" role="img" aria-label="Report trend chart">
        <defs>
          <linearGradient id="reportsBarGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1ab393" />
            <stop offset="100%" stopColor="#0f6f62" />
          </linearGradient>
        </defs>
        <line x1="40" y1="172" x2="520" y2="172" className="reports-axis-line" />
        <line x1="40" y1="24" x2="40" y2="172" className="reports-axis-line" />
        {data.map((item, index) => {
          const x = 40 + index * 82 + 8;
          const height = (item.value / maxValue) * 118;
          const y = 172 - height;
          return (
            <g key={item.label}>
              <rect x={x} y={y} width="40" height={height} rx="8" className="reports-bar-rect" />
              <text x={x + 20} y={y - 8} textAnchor="middle" className="reports-bar-value">
                {Math.round(item.value)}
              </text>
              <text x={x + 20} y="198" textAnchor="middle" className="reports-axis-label">
                {item.label}
              </text>
              {item.meta ? (
                <text x={x + 20} y="214" textAnchor="middle" className="reports-axis-subtext">
                  {item.meta}
                </text>
              ) : null}
            </g>
          );
        })}
        {hasSecondary ? (
          <>
            <polyline points={linePoints} fill="none" className="reports-line-path" />
            {data.map((item, index) => {
              const x = 40 + index * 82 + 28;
              const normalized = (item.secondaryValue ?? 0) / maxSecondary;
              const y = 172 - normalized * 118;
              return (
                <g key={`${item.label}-secondary`}>
                  <circle cx={x} cy={y} r="5" className="reports-line-dot" />
                  <text x={x} y={y - 10} textAnchor="middle" className="reports-line-label">
                    {Math.round(item.secondaryValue ?? 0)}
                  </text>
                </g>
              );
            })}
          </>
        ) : null}
      </svg>
    </div>
  );
}

function ReportDonutChart({ title, data, totalLabel }: { title: string; data: MixDatum[]; totalLabel: string }) {
  if (!data.length) {
    return (
      <div className="reports-chart-card">
        <div className="reports-chart-header">
          <div>
            <p className="reports-section-kicker">Distribution</p>
            <h4>{title}</h4>
          </div>
        </div>
        <Empty description="No mix data available." />
      </div>
    );
  }

  const palette = ['#0f8b75', '#114b5f', '#2f6bff', '#d08c00', '#8a5cff', '#ef6c57'];
  const total = data.reduce((sum, item) => sum + item.value, 0);
  const circumference = 2 * Math.PI * 46;
  let offset = 0;

  return (
    <div className="reports-chart-card">
      <div className="reports-chart-header">
        <div>
          <p className="reports-section-kicker">Contribution</p>
          <h4>{title}</h4>
        </div>
      </div>
      <div className="reports-donut-layout">
        <svg viewBox="0 0 140 140" className="reports-donut-svg" role="img" aria-label={title}>
          <circle cx="70" cy="70" r="46" className="reports-donut-base" />
          {data.map((item, index) => {
            const segment = (item.value / total) * circumference;
            const currentOffset = offset;
            offset += segment;
            return (
              <circle
                key={item.label}
                cx="70"
                cy="70"
                r="46"
                fill="none"
                stroke={palette[index % palette.length]}
                strokeWidth="18"
                strokeDasharray={`${segment} ${circumference - segment}`}
                strokeDashoffset={-currentOffset}
                className="reports-donut-segment"
              />
            );
          })}
          <text x="70" y="66" textAnchor="middle" className="reports-donut-total-value">
            {formatWholeNumber(total)}
          </text>
          <text x="70" y="84" textAnchor="middle" className="reports-donut-total-label">
            {totalLabel}
          </text>
        </svg>
        <div className="reports-donut-legend">
          {data.map((item, index) => (
            <div key={item.label} className="reports-donut-legend-row">
              <span className="reports-donut-swatch" style={{ backgroundColor: palette[index % palette.length] }} />
              <strong>{item.label}</strong>
              <span>{formatWholeNumber(item.value)}</span>
              {item.helper ? <small>{item.helper}</small> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ReportsVisualContent({ visualPresentation, selectedReportLabel, generatedAtLabel, rowsLength }: Props) {
  return (
    <div className="reports-visual-shell">
      <div className="reports-hero-panel">
        <div className="reports-hero-brand">
          <p className="reports-hero-eyebrow">{visualPresentation.eyebrow}</p>
          <h2>{visualPresentation.title}</h2>
          <p>{visualPresentation.subtitle}</p>
        </div>
        <div className="reports-hero-meta">
          <div className="reports-meta-card">
            <span>Report</span>
            <strong>{selectedReportLabel}</strong>
          </div>
          <div className="reports-meta-card">
            <span>Generated</span>
            <strong>{generatedAtLabel}</strong>
          </div>
          <div className="reports-meta-card">
            <span>Rows</span>
            <strong>{formatWholeNumber(rowsLength)}</strong>
          </div>
        </div>
      </div>

      <div className="reports-overview-grid">
        {visualPresentation.metrics.map((metric) => (
          <div key={metric.label} className={`reports-metric-card reports-tone-${metric.tone ?? 'emerald'}`}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
            {metric.helper ? <p>{metric.helper}</p> : null}
          </div>
        ))}
      </div>

      {visualPresentation.barChart || visualPresentation.donutChart ? (
        <div className="reports-chart-grid">
          {visualPresentation.barChart ? (
            <ReportBarLineChart
              data={visualPresentation.barChart.data}
              primaryLabel={visualPresentation.barChart.primaryLabel}
              secondaryLabel={visualPresentation.barChart.secondaryLabel}
            />
          ) : null}
          {visualPresentation.donutChart ? (
            <ReportDonutChart
              title={visualPresentation.donutChart.title}
              data={visualPresentation.donutChart.data}
              totalLabel={visualPresentation.donutChart.totalLabel}
            />
          ) : null}
        </div>
      ) : null}

      {visualPresentation.tables.length ? (
        <div className="reports-table-grid">
          {visualPresentation.tables.map((table) => (
            <div key={table.title} className="reports-data-card">
              <div className="reports-data-card-header">
                <p className="reports-section-kicker">Breakdown</p>
                <h4>{table.title}</h4>
              </div>
              <div className="reports-table-wrapper">
                <table className="reports-data-table">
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
              {table.note ? <p className="reports-table-note">{table.note}</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
