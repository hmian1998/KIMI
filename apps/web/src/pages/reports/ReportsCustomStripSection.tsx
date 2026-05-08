import { Button, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import {
  getCustomReportBaseLabel,
  type CustomReportDefinition,
  type CustomReportDelivery
} from '../../utils/custom-report-generator';

interface ReportsCustomStripSectionProps {
  customReportDeliveries: CustomReportDelivery[];
  visibleCustomReportDefinitions: CustomReportDefinition[];
  activeCustomReportDelivery: CustomReportDelivery | null;
  activeCustomReportDefinition: CustomReportDefinition | null;
  activeCustomReportSnapshotMeta: Record<string, unknown> | null;
  activeHighlightRuleKeys: string[];
  activeCustomReportArtifacts: NonNullable<CustomReportDelivery['artifacts']>;
  activeCustomReportDispatches: NonNullable<CustomReportDelivery['dispatches']>;
  effectiveReportExportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  clearCustomReportSelection: () => void;
  applyCustomReportDelivery: (delivery: CustomReportDelivery) => Promise<void> | void;
  applyCustomReportDefinition: (definition: CustomReportDefinition) => void;
  downloadStoredCustomReportArtifact: (artifact: NonNullable<CustomReportDelivery['artifacts']>[number]) => Promise<void> | void;
  formatFileSizeLabel: (value: number) => string;
  formatCustomDeliveryDispatchLabel: (value: 'IN_APP' | 'EMAIL' | 'WHATSAPP') => string;
  getCustomDeliveryDispatchColor: (value: 'DELIVERED' | 'FAILED' | 'SKIPPED' | 'PENDING_CONFIG') => string;
  humanizeKey: (value: string) => string;
}

export default function ReportsCustomStripSection({
  customReportDeliveries,
  visibleCustomReportDefinitions,
  activeCustomReportDelivery,
  activeCustomReportDefinition,
  activeCustomReportSnapshotMeta,
  activeHighlightRuleKeys,
  activeCustomReportArtifacts,
  activeCustomReportDispatches,
  effectiveReportExportFormats,
  clearCustomReportSelection,
  applyCustomReportDelivery,
  applyCustomReportDefinition,
  downloadStoredCustomReportArtifact,
  formatFileSizeLabel,
  formatCustomDeliveryDispatchLabel,
  getCustomDeliveryDispatchColor,
  humanizeKey
}: ReportsCustomStripSectionProps) {
  if (!customReportDeliveries.length && !visibleCustomReportDefinitions.length) {
    return null;
  }

  return (
    <>
      {customReportDeliveries.length ? (
        <div className="reports-custom-strip reports-custom-strip--delivery">
          <div className="reports-custom-strip__head">
            <div className="reports-custom-strip__copy">
              <strong>Scheduled Report Deliveries</strong>
              <span>Open a scheduled report run with its saved report layout, resolved date window, and allowed export formats.</span>
            </div>
            {activeCustomReportDelivery ? (
              <Button size="small" onClick={clearCustomReportSelection}>
                Back to standard reports
              </Button>
            ) : null}
          </div>
          <div className="reports-custom-strip__pills">
            {customReportDeliveries.slice(0, 8).map((delivery) => {
              const isActive = activeCustomReportDelivery?.id === delivery.id;
              return (
                <button
                  key={delivery.id}
                  type="button"
                  className={`reports-custom-pill${isActive ? ' reports-custom-pill--active' : ''}`}
                  onClick={() => void applyCustomReportDelivery(delivery)}
                >
                  <span className="reports-custom-pill__title">
                    {delivery.reportName}
                    {!delivery.viewedAt ? <Tag color="gold" style={{ marginInlineStart: 8 }}>NEW</Tag> : null}
                  </span>
                  <span className="reports-custom-pill__meta">{delivery.deliveryLabel}</span>
                </button>
              );
            })}
          </div>
          {activeCustomReportDelivery ? (
            <div className="reports-custom-strip__summary">
              <div className="reports-custom-strip__summary-copy">
                <strong>{activeCustomReportDelivery.reportName}</strong>
                <span>
                  Scheduled delivery · {getCustomReportBaseLabel(activeCustomReportDelivery.baseReportKey)}
                  {activeCustomReportDelivery.description ? ` · ${activeCustomReportDelivery.description}` : ''}
                </span>
                <span>
                  Delivered {dayjs(activeCustomReportDelivery.deliveredAt).format('DD MMM YYYY, hh:mm A')}
                  {activeCustomReportSnapshotMeta?.rowCount
                    ? ` · ${Number(activeCustomReportSnapshotMeta.rowCount).toLocaleString('en-PK')} rows`
                    : ''}
                  {activeCustomReportSnapshotMeta?.generatedAt
                    ? ` · Snapshot ${dayjs(String(activeCustomReportSnapshotMeta.generatedAt)).format('DD MMM, hh:mm A')}`
                    : ''}
                </span>
                {typeof activeCustomReportSnapshotMeta?.error === 'string' ? (
                  <span className="reports-custom-strip__summary-error">{activeCustomReportSnapshotMeta.error}</span>
                ) : null}
              </div>
              <Space wrap className="reports-custom-strip__summary-tags">
                {effectiveReportExportFormats.map((format) => (
                  <Tag key={format} color="green">
                    {format.toUpperCase()}
                  </Tag>
                ))}
              </Space>
              {activeHighlightRuleKeys.length ? (
                <div className="reports-custom-strip__summary-block">
                  <Typography.Text type="secondary">Highlights</Typography.Text>
                  <Space wrap>
                    {activeHighlightRuleKeys.map((ruleKey) => (
                      <Tag key={ruleKey} color="purple">
                        {humanizeKey(ruleKey.replace(/^rule:/, ''))}
                      </Tag>
                    ))}
                  </Space>
                </div>
              ) : null}
              {activeCustomReportArtifacts.length ? (
                <div className="reports-custom-strip__summary-block">
                  <Typography.Text type="secondary">Stored Files</Typography.Text>
                  <Space wrap>
                    {activeCustomReportArtifacts.map((artifact) => (
                      <Button key={artifact.id} size="small" onClick={() => void downloadStoredCustomReportArtifact(artifact)}>
                        {artifact.format.replace(/^SNAPSHOT_/, '').toUpperCase()}
                        {artifact.fileSizeBytes ? ` · ${formatFileSizeLabel(artifact.fileSizeBytes)}` : ''}
                      </Button>
                    ))}
                  </Space>
                </div>
              ) : null}
              {activeCustomReportDispatches.length ? (
                <div className="reports-custom-strip__summary-block">
                  <Typography.Text type="secondary">Delivery Status</Typography.Text>
                  <Space wrap>
                    {activeCustomReportDispatches.map((dispatch) => (
                      <Tag key={`${dispatch.channel}-${dispatch.createdAt}`} color={getCustomDeliveryDispatchColor(dispatch.status)}>
                        {formatCustomDeliveryDispatchLabel(dispatch.channel)} · {humanizeKey(dispatch.status)}
                        {dispatch.target ? ` · ${dispatch.target}` : ''}
                      </Tag>
                    ))}
                  </Space>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {visibleCustomReportDefinitions.length ? (
        <div className="reports-custom-strip">
          <div className="reports-custom-strip__head">
            <div className="reports-custom-strip__copy">
              <strong>Saved Report Generator Outputs</strong>
              <span>Open a saved admin-built report, keep its preferred columns, and export only in the allowed formats.</span>
            </div>
            {activeCustomReportDefinition && !activeCustomReportDelivery ? (
              <Button size="small" onClick={clearCustomReportSelection}>
                Back to standard reports
              </Button>
            ) : null}
          </div>
          <div className="reports-custom-strip__pills">
            {visibleCustomReportDefinitions.map((definition) => {
              const isActive = activeCustomReportDefinition?.id === definition.id;
              return (
                <button
                  key={definition.id}
                  type="button"
                  className={`reports-custom-pill${isActive ? ' reports-custom-pill--active' : ''}`}
                  onClick={() => applyCustomReportDefinition(definition)}
                >
                  <span className="reports-custom-pill__title">{definition.name}</span>
                  <span className="reports-custom-pill__meta">
                    {getCustomReportBaseLabel(definition.baseReportKey)} · {definition.columnKeys.length} column{definition.columnKeys.length === 1 ? '' : 's'}
                  </span>
                </button>
              );
            })}
          </div>
          {activeCustomReportDefinition ? (
            <div className="reports-custom-strip__summary">
              <div className="reports-custom-strip__summary-copy">
                <strong>{activeCustomReportDefinition.name}</strong>
                <span>
                  Base report: {getCustomReportBaseLabel(activeCustomReportDefinition.baseReportKey)}
                  {activeCustomReportDefinition.description ? ` · ${activeCustomReportDefinition.description}` : ''}
                </span>
              </div>
              <Space wrap>
                {effectiveReportExportFormats.map((format) => (
                  <Tag key={format} color="blue">
                    {format.toUpperCase()}
                  </Tag>
                ))}
              </Space>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
