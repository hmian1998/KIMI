import { Button, Card, Col, Empty, Row, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';

interface ManagementPackPill {
  key: string;
  label: string;
  reportCount: number;
  isActive: boolean;
}

interface ManagementPackQuickReport {
  value: string;
  label: string;
  isActive: boolean;
}

interface ServiceSuiteAction {
  key: 'reports' | 'sms' | 'expenses' | 'claim' | 'parts-stock';
  label: string;
  isActive: boolean;
  onClick: () => void;
}

interface FilterControlItem {
  key: string;
  label: string;
  control: ReactNode;
}

interface ReportsWorkspaceSetupSectionProps {
  showManagementPacks: boolean;
  managementPackPills: ManagementPackPill[];
  activeManagementPackKey: string | null;
  activeManagementPackLabel?: string;
  activeManagementPackHelper?: string;
  activeManagementPackDefaultLabel?: string;
  activeManagementPackQuickReports: ManagementPackQuickReport[];
  onShowAllReports: () => void;
  onSelectManagementPack: (key: string) => void;
  onRunManagementPackDefault: () => void;
  onOpenManagementPackReport: (value: string) => void;
  showSuperAdminServiceSuite: boolean;
  serviceSuiteActions: ServiceSuiteAction[];
  customStripNode: ReactNode;
  hasScopeNotes: boolean;
  scopeTagLabel?: string;
  showHiddenFiltersTag: boolean;
  scopeNote: string;
  configCaption: string;
  reportSelectorRow: ReactNode;
  filterControls: FilterControlItem[];
  noReportAccessDescription?: string;
}

export default function ReportsWorkspaceSetupSection({
  showManagementPacks,
  managementPackPills,
  activeManagementPackKey,
  activeManagementPackLabel,
  activeManagementPackHelper,
  activeManagementPackDefaultLabel,
  activeManagementPackQuickReports,
  onShowAllReports,
  onSelectManagementPack,
  onRunManagementPackDefault,
  onOpenManagementPackReport,
  showSuperAdminServiceSuite,
  serviceSuiteActions,
  customStripNode,
  hasScopeNotes,
  scopeTagLabel,
  showHiddenFiltersTag,
  scopeNote,
  configCaption,
  reportSelectorRow,
  filterControls,
  noReportAccessDescription
}: ReportsWorkspaceSetupSectionProps) {
  return (
    <Card>
      {showManagementPacks ? (
        <div className="reports-management-pack-shell">
          <div className="reports-management-pack-head">
            <div>
              <Typography.Text strong>Management Packs</Typography.Text>
              <Typography.Paragraph type="secondary" style={{ margin: '4px 0 0' }}>
                Pick a lane first.
              </Typography.Paragraph>
            </div>
            <Button onClick={onShowAllReports} type={activeManagementPackKey === 'all' ? 'primary' : 'default'}>
              Show All Reports
            </Button>
          </div>
          <div className="reports-management-pack-pills">
            {managementPackPills.map((pack) => (
              <button
                type="button"
                key={pack.key}
                className={`reports-management-pack-pill${pack.isActive ? ' reports-management-pack-pill--active' : ''}`}
                onClick={() => onSelectManagementPack(pack.key)}
              >
                <span className="reports-management-pack-pill__label">{pack.label}</span>
                <small>{pack.reportCount} report{pack.reportCount === 1 ? '' : 's'}</small>
              </button>
            ))}
          </div>
          {activeManagementPackKey && activeManagementPackKey !== 'all' ? (
            <div className="reports-management-pack-strip">
              <div className="reports-management-pack-strip__copy">
                <strong>{activeManagementPackLabel} is active</strong>
                <span>
                  {activeManagementPackHelper}
                  {' · '}
                  Default: {activeManagementPackDefaultLabel}
                </span>
              </div>
              <Space wrap>
                {activeManagementPackQuickReports.map((option) => (
                  <Button
                    key={option.value}
                    size="small"
                    type={option.isActive ? 'primary' : 'default'}
                    onClick={() => onOpenManagementPackReport(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
                <Button size="small" onClick={onRunManagementPackDefault}>
                  Run Default
                </Button>
              </Space>
            </div>
          ) : (
            <div className="reports-management-pack-strip reports-management-pack-strip--muted">
              <div className="reports-management-pack-strip__copy">
                <strong>All reports are visible</strong>
                <span>Use a pack when you want a cleaner lane.</span>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {showSuperAdminServiceSuite ? (
        <div className="reports-admin-suite">
          <div className="reports-admin-suite-copy">
            <strong>Super Admin Service Menu</strong>
            <span>Quick buckets for service reporting. SMS opens Communications, while the others filter the report selector below.</span>
          </div>
          <Space wrap className="reports-admin-suite-buttons">
            {serviceSuiteActions.map((action) => (
              <Button key={action.key} type={action.isActive ? 'primary' : 'default'} onClick={action.onClick}>
                {action.label}
              </Button>
            ))}
          </Space>
        </div>
      ) : null}

      {customStripNode}

      {hasScopeNotes ? (
        <div className="reports-scope-strip">
          <Space wrap>
            {scopeTagLabel ? <Tag color="blue">{scopeTagLabel}</Tag> : null}
            {showHiddenFiltersTag ? <Tag color="gold">Shop-specific filters hidden</Tag> : null}
          </Space>
          <Typography.Text type="secondary">{scopeNote}</Typography.Text>
        </div>
      ) : null}

      <div className="reports-config-block">
        <Typography.Text type="secondary" className="reports-config-caption">
          {configCaption}
        </Typography.Text>
        {reportSelectorRow}
      </div>

      {filterControls.length > 0 ? (
        <div className="reports-filter-block">
          <Typography.Text type="secondary" className="reports-config-caption">
            Filters
          </Typography.Text>
          <Row gutter={[12, 12]} style={{ marginTop: 6 }}>
            {filterControls.map((item) => (
              <Col xs={24} sm={12} xl={6} key={item.key}>
                <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                  {item.label}
                </Typography.Text>
                {item.control}
              </Col>
            ))}
          </Row>
        </div>
      ) : null}

      {noReportAccessDescription ? <Empty style={{ marginTop: 16 }} description={noReportAccessDescription} /> : null}
    </Card>
  );
}
