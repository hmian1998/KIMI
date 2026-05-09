import { MoreOutlined, SearchOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Dropdown,
  Input,
  Popover,
  Row,
  Segmented,
  Select,
  Space,
  Typography
} from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { ReactNode } from 'react';

interface AssistantDaySummary {
  dayKey: string;
  title: string;
  subtitle: string;
  groupLabel: 'TODAY' | 'YESTERDAY' | 'OLDER';
  reportSessionId?: string;
  operationsSessionId?: string;
  isPinned: boolean;
  isArchived: boolean;
  reportMessages: number;
  operationsMessages: number;
  reportReplies: number;
  operationsReplies: number;
  lastUpdatedAt?: string;
  latestAssistantReplyAt?: string;
  preview: string;
}

interface AssistantDayGroup {
  key: string;
  label: string;
  unreadCount: number;
  items: AssistantDaySummary[];
}

interface AssistantDayMeta {
  title: string;
  subtitle: string;
  helper: string;
  isArchived: boolean;
  statusLabel: string;
  isPinned: boolean;
  lastUpdatedLabel: string;
  totalReplies: string;
  assistantsUsed: string;
  totalMessages: string;
}

interface AiModelOptionLite {
  id: string;
  name: string;
  provider: string;
}

interface AiTemplateOption {
  value: string;
  label: string;
}

interface AiTemplateSummary {
  label: string;
  description: string;
}

interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface SelectOptionLite {
  value: string;
  label: string;
}

interface ReportsAiWorkspaceSectionProps {
  assistantListMode: 'active' | 'archived';
  onAssistantListModeChange: (value: 'active' | 'archived') => void;
  onOpenToday: () => void;
  assistantDayKey: string;
  onAssistantDayKeyChange: (value: string) => void;
  assistantSearch: string;
  onAssistantSearchChange: (value: string) => void;
  assistantPinnedOnly: boolean;
  onAssistantPinnedOnlyToggle: () => void;
  assistantSessionsLoading: boolean;
  assistantSearchLoading: boolean;
  groupedAssistantDaySummaries: AssistantDayGroup[];
  assistantViewedAtMap: Record<string, string>;
  selectedAssistantDayMeta: AssistantDayMeta;
  selectedAssistantDaySummary: AssistantDaySummary | null;
  onToggleAssistantDayPinned: (summary: AssistantDaySummary) => void | Promise<void>;
  onRestoreAssistantDay: (summary: AssistantDaySummary) => void | Promise<void>;
  onArchiveAssistantDay: (summary: AssistantDaySummary) => void | Promise<void>;
  onDeleteAssistantDay: (summary: AssistantDaySummary) => void | Promise<void>;
  onJumpToReportContext: () => void;
  reportAiPanelOpen: boolean;
  onToggleReportAiPanel: () => void;
  aiModels: AiModelOptionLite[];
  aiModelId: string;
  onAiModelIdChange: (value: string) => void;
  onClearReportAssistant: () => void | Promise<void>;
  onPrintReportAssistant: (autoPrint: boolean) => void;
  canPrintReportAssistant: boolean;
  aiLoading: boolean;
  aiMessages: AiMessage[];
  assistantDayLabel: string;
  reportAiTemplateKey: string;
  onReportAiTemplateKeyChange: (value: string) => void;
  roleTemplateOptions: AiTemplateOption[];
  selectedReportAiTemplate: AiTemplateSummary;
  reportAiPresets: readonly string[];
  onAskReportAi: (prompt?: string) => void | Promise<void>;
  aiPrompt: string;
  onAiPromptChange: (value: string) => void;
  selectedReportLabel: string;
  selectedShopLabel: string;
  operationsAiPanelOpen: boolean;
  onToggleOperationsAiPanel: () => void;
  onClearOperationsAssistant: () => void | Promise<void>;
  onPrintOperationsAssistant: (autoPrint: boolean) => void;
  canPrintOperationsAssistant: boolean;
  operationsLoading: boolean;
  operationsMessages: AiMessage[];
  operationsAiTemplateKey: string;
  onOperationsAiTemplateKeyChange: (value: string) => void;
  selectedOperationsAiTemplate: AiTemplateSummary;
  operationsAiPresets: readonly string[];
  isSystemAdmin: boolean;
  operationsShopIds: string[];
  onOperationsShopIdsChange: (value: string[]) => void;
  shopFilterOptions: SelectOptionLite[];
  operationsFrom: Dayjs | null;
  onOperationsFromChange: (value: Dayjs | null) => void;
  operationsTo: Dayjs | null;
  onOperationsToChange: (value: Dayjs | null) => void;
  onAskOperationsAi: (prompt?: string) => void | Promise<void>;
  operationsPrompt: string;
  onOperationsPromptChange: (value: string) => void;
  operationsScopeLabel: string;
}

function renderHighlightedReportsAssistantText(text: string, query: string): ReactNode {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return text;
  }

  const normalizedText = text.toLowerCase();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const matchIndex = normalizedText.indexOf(normalizedQuery, cursor);
    if (matchIndex === -1) {
      parts.push(text.slice(cursor));
      break;
    }

    if (matchIndex > cursor) {
      parts.push(text.slice(cursor, matchIndex));
    }

    parts.push(
      <mark key={`${matchIndex}-${trimmedQuery}`} className="reports-ai-highlight">
        {text.slice(matchIndex, matchIndex + trimmedQuery.length)}
      </mark>
    );
    cursor = matchIndex + trimmedQuery.length;
  }

  return parts;
}

export default function ReportsAiWorkspaceSection({
  assistantListMode,
  onAssistantListModeChange,
  onOpenToday,
  assistantDayKey,
  onAssistantDayKeyChange,
  assistantSearch,
  onAssistantSearchChange,
  assistantPinnedOnly,
  onAssistantPinnedOnlyToggle,
  assistantSessionsLoading,
  assistantSearchLoading,
  groupedAssistantDaySummaries,
  assistantViewedAtMap,
  selectedAssistantDayMeta,
  selectedAssistantDaySummary,
  onToggleAssistantDayPinned,
  onRestoreAssistantDay,
  onArchiveAssistantDay,
  onDeleteAssistantDay,
  onJumpToReportContext,
  reportAiPanelOpen,
  onToggleReportAiPanel,
  aiModels,
  aiModelId,
  onAiModelIdChange,
  onClearReportAssistant,
  onPrintReportAssistant,
  canPrintReportAssistant,
  aiLoading,
  aiMessages,
  assistantDayLabel,
  reportAiTemplateKey,
  onReportAiTemplateKeyChange,
  roleTemplateOptions,
  selectedReportAiTemplate,
  reportAiPresets,
  onAskReportAi,
  aiPrompt,
  onAiPromptChange,
  selectedReportLabel,
  selectedShopLabel,
  operationsAiPanelOpen,
  onToggleOperationsAiPanel,
  onClearOperationsAssistant,
  onPrintOperationsAssistant,
  canPrintOperationsAssistant,
  operationsLoading,
  operationsMessages,
  operationsAiTemplateKey,
  onOperationsAiTemplateKeyChange,
  selectedOperationsAiTemplate,
  operationsAiPresets,
  isSystemAdmin,
  operationsShopIds,
  onOperationsShopIdsChange,
  shopFilterOptions,
  operationsFrom,
  onOperationsFromChange,
  operationsTo,
  onOperationsToChange,
  onAskOperationsAi,
  operationsPrompt,
  onOperationsPromptChange,
  operationsScopeLabel
}: ReportsAiWorkspaceSectionProps) {
  return (
    <div className="reports-ai-shell">
      <Card
        className="reports-ai-sidebar-card"
        title="Daily Chats"
        extra={
          <Button size="small" onClick={onOpenToday}>
            Open Today
          </Button>
        }
      >
        <Typography.Text type="secondary" className="reports-ai-sidebar-note">
          Today opens fresh. Older days stay saved here until you open them on purpose.
        </Typography.Text>
        <Segmented<'active' | 'archived'>
          block
          value={assistantListMode}
          onChange={(value) => onAssistantListModeChange(value)}
          options={[
            { label: 'Active Chats', value: 'active' },
            { label: 'Archived Chats', value: 'archived' }
          ]}
        />
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Search chat dates and messages"
          value={assistantSearch}
          onChange={(event) => onAssistantSearchChange(event.target.value)}
          className="reports-ai-search"
        />
        <div className="reports-ai-toolbar">
          <Button size="small" type={assistantPinnedOnly ? 'primary' : 'default'} onClick={onAssistantPinnedOnlyToggle}>
            Pinned only
          </Button>
          {assistantPinnedOnly ? (
            <Typography.Text type="secondary" className="reports-ai-toolbar__hint">
              Showing only pinned day chats
            </Typography.Text>
          ) : null}
        </div>
        <div className="reports-ai-day-list">
          {assistantSessionsLoading ? (
            <Typography.Text type="secondary">Loading saved day chats...</Typography.Text>
          ) : groupedAssistantDaySummaries.length ? (
            groupedAssistantDaySummaries.map((group) => (
              <div key={group.key} className="reports-ai-day-group">
                <div className="reports-ai-day-group__label">
                  <span>{group.label}</span>
                  <span className="reports-ai-day-group__badges">
                    {group.unreadCount > 0 ? (
                      <span className="reports-ai-day-group__badge reports-ai-day-group__badge--new">{group.unreadCount} NEW</span>
                    ) : null}
                    <span className="reports-ai-day-group__badge">{group.items.length}</span>
                  </span>
                </div>
                <div className="reports-ai-day-group__items">
                  {group.items.map((summary) => {
                    const isActive = summary.dayKey === assistantDayKey;
                    const viewedAt = assistantViewedAtMap[summary.dayKey];
                    const hasFreshAssistantReply = Boolean(
                      !summary.isArchived &&
                        summary.latestAssistantReplyAt &&
                        (!viewedAt || dayjs(summary.latestAssistantReplyAt).isAfter(dayjs(viewedAt)))
                    );
                    const isSearchMatch = Boolean(assistantSearch.trim());
                    const actionItems: MenuProps['items'] = summary.isArchived
                      ? [
                          {
                            key: 'restore',
                            label: 'Restore Day Chat',
                            onClick: () => void onRestoreAssistantDay(summary)
                          },
                          {
                            key: 'delete',
                            label: 'Delete Day Chat',
                            danger: true,
                            onClick: () => void onDeleteAssistantDay(summary)
                          }
                        ]
                      : [
                          {
                            key: 'pin',
                            label: summary.isPinned ? 'Unpin Day Chat' : 'Pin Day Chat',
                            onClick: () => void onToggleAssistantDayPinned(summary),
                            disabled: !summary.reportSessionId && !summary.operationsSessionId
                          },
                          {
                            key: 'archive',
                            label: 'Archive Day Chat',
                            onClick: () => void onArchiveAssistantDay(summary),
                            disabled: !summary.reportSessionId && !summary.operationsSessionId
                          },
                          {
                            key: 'delete',
                            label: 'Delete Day Chat',
                            danger: true,
                            onClick: () => void onDeleteAssistantDay(summary),
                            disabled: !summary.reportSessionId && !summary.operationsSessionId
                          }
                        ];
                    const openDaySummary = () => {
                      onAssistantListModeChange(summary.isArchived ? 'archived' : 'active');
                      onAssistantDayKeyChange(summary.dayKey);
                    };
                    const hoverPreview = (
                      <div className="reports-ai-hover-preview">
                        <div className="reports-ai-hover-preview__title">{summary.title}</div>
                        <div className="reports-ai-hover-preview__meta">
                          {summary.lastUpdatedAt
                            ? `${summary.isArchived ? 'Archived' : 'Updated'} ${dayjs(summary.lastUpdatedAt).format('DD MMM YYYY, hh:mm A')}`
                            : 'No saved replies yet'}
                        </div>
                        <div className="reports-ai-hover-preview__counts">
                          <span>Report replies {summary.reportReplies}</span>
                          <span>Operations replies {summary.operationsReplies}</span>
                        </div>
                        <div className="reports-ai-hover-preview__body">
                          {summary.preview || 'Open this day to continue or review saved assistant replies.'}
                        </div>
                      </div>
                    );

                    return (
                      <Popover key={summary.dayKey} content={hoverPreview} trigger="hover" placement="rightTop">
                        <div
                          role="button"
                          tabIndex={0}
                          className={`reports-ai-day-card${isActive ? ' reports-ai-day-card--active' : ''}${
                            isSearchMatch ? ' reports-ai-day-card--matched' : ''
                          }`}
                          onClick={openDaySummary}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openDaySummary();
                            }
                          }}
                        >
                          <div className="reports-ai-day-card__head">
                            <div>
                              <div className="reports-ai-day-card__title">
                                {renderHighlightedReportsAssistantText(summary.title, assistantSearch)}
                              </div>
                              <div className="reports-ai-day-card__subtitle">
                                {renderHighlightedReportsAssistantText(summary.subtitle, assistantSearch)}
                              </div>
                            </div>
                            <div className="reports-ai-day-card__head-actions">
                              {hasFreshAssistantReply ? (
                                <span className="reports-ai-day-card__badge reports-ai-day-card__badge--new">NEW</span>
                              ) : null}
                              {isSearchMatch ? (
                                <span className="reports-ai-day-card__badge reports-ai-day-card__badge--matched">MATCH</span>
                              ) : null}
                              {summary.isPinned ? <span className="reports-ai-day-card__badge">PINNED</span> : null}
                              {isActive ? <span className="reports-ai-day-card__badge">OPEN</span> : null}
                              {summary.reportSessionId || summary.operationsSessionId ? (
                                <Dropdown trigger={['click']} menu={{ items: actionItems }}>
                                  <Button
                                    size="small"
                                    type="text"
                                    icon={<MoreOutlined />}
                                    onClick={(event) => event.stopPropagation()}
                                  />
                                </Dropdown>
                              ) : null}
                            </div>
                          </div>
                          <div className="reports-ai-day-card__meta">
                            {summary.lastUpdatedAt
                              ? `${summary.isArchived ? 'Archived' : 'Updated'} ${dayjs(summary.lastUpdatedAt).format('DD MMM, hh:mm A')}`
                              : 'No saved replies yet'}
                          </div>
                          <div className="reports-ai-day-card__counts">
                            <span>Report {summary.reportReplies}</span>
                            <span>Operations {summary.operationsReplies}</span>
                          </div>
                          <div className="reports-ai-day-card__preview">
                            {renderHighlightedReportsAssistantText(
                              summary.preview || 'Open this day to continue or review saved assistant replies.',
                              assistantSearch
                            )}
                          </div>
                        </div>
                      </Popover>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <Typography.Text type="secondary">
              {assistantSearch.trim()
                ? assistantSearchLoading
                  ? 'Searching saved day chats...'
                  : assistantPinnedOnly
                    ? 'No pinned day chats matched this search.'
                    : 'No saved day chats matched this search.'
                : assistantPinnedOnly
                  ? 'No pinned day chats in this lane yet.'
                  : assistantListMode === 'archived'
                    ? 'No archived day chats yet.'
                    : 'No saved day chats yet. Ask either assistant to start today.'}
            </Typography.Text>
          )}
        </div>
      </Card>

      <div className="reports-ai-main">
        <div className="reports-ai-day-strip">
          <div className="reports-ai-day-strip__copy">
            <span className="reports-ai-day-strip__eyebrow">Open Day</span>
            <strong>{selectedAssistantDayMeta.title}</strong>
            <span>{selectedAssistantDayMeta.helper}</span>
          </div>
          <div className="reports-ai-day-strip__badges">
            <span
              className={`reports-ai-day-strip__badge ${
                selectedAssistantDayMeta.isArchived ? 'reports-ai-day-strip__badge--archived' : 'reports-ai-day-strip__badge--active'
              }`}
            >
              {selectedAssistantDayMeta.statusLabel}
            </span>
            {selectedAssistantDayMeta.isPinned ? (
              <span className="reports-ai-day-strip__badge reports-ai-day-strip__badge--pinned">PINNED</span>
            ) : null}
            <span className="reports-ai-day-strip__badge">{selectedAssistantDayMeta.subtitle}</span>
          </div>
          <div className="reports-ai-day-strip__metrics">
            <div className="reports-ai-day-strip__metric">
              <span>Last Updated</span>
              <strong>{selectedAssistantDayMeta.lastUpdatedLabel}</strong>
            </div>
            <div className="reports-ai-day-strip__metric">
              <span>Replies</span>
              <strong>{selectedAssistantDayMeta.totalReplies}</strong>
            </div>
            <div className="reports-ai-day-strip__metric">
              <span>Used</span>
              <strong>{selectedAssistantDayMeta.assistantsUsed}</strong>
            </div>
            <div className="reports-ai-day-strip__metric">
              <span>Messages</span>
              <strong>{selectedAssistantDayMeta.totalMessages}</strong>
            </div>
          </div>
          <div className="reports-ai-day-strip__actions">
            <Button size="small" onClick={onJumpToReportContext}>
              Jump to Report Context
            </Button>
            {selectedAssistantDaySummary ? (
              <>
                {!selectedAssistantDaySummary.isArchived ? (
                  <Button size="small" onClick={() => void onToggleAssistantDayPinned(selectedAssistantDaySummary)}>
                    {selectedAssistantDaySummary.isPinned ? 'Unpin Day' : 'Pin Day'}
                  </Button>
                ) : null}
                {selectedAssistantDaySummary.isArchived ? (
                  <Button size="small" onClick={() => void onRestoreAssistantDay(selectedAssistantDaySummary)}>
                    Restore Day
                  </Button>
                ) : (
                  <Button size="small" onClick={() => void onArchiveAssistantDay(selectedAssistantDaySummary)}>
                    Archive Day
                  </Button>
                )}
                <Button danger size="small" onClick={() => void onDeleteAssistantDay(selectedAssistantDaySummary)}>
                  Delete Day
                </Button>
              </>
            ) : (
              <>
                <Button size="small" disabled>
                  Pin Day
                </Button>
                <Button size="small" disabled>
                  Archive Day
                </Button>
                <Button danger size="small" disabled>
                  Delete Day
                </Button>
              </>
            )}
          </div>
        </div>
        <Card
          style={{ marginTop: 12 }}
          title="AI Report Assistant"
          extra={
            <Space wrap>
              <Button onClick={onToggleReportAiPanel}>{reportAiPanelOpen ? 'Hide Assistant' : 'Open Assistant'}</Button>
              {reportAiPanelOpen ? (
                <>
                  <Select
                    placeholder="Select AI model"
                    style={{ width: 280 }}
                    showSearch
                    optionFilterProp="label"
                    value={aiModelId}
                    onChange={onAiModelIdChange}
                    options={aiModels.map((row) => ({
                      value: row.id,
                      label: `${row.name} · ${row.provider}`
                    }))}
                  />
                  <Button onClick={() => void onClearReportAssistant()} disabled={aiLoading || aiMessages.length === 0}>
                    Clear Chat
                  </Button>
                  <Button onClick={() => onPrintReportAssistant(true)} disabled={!canPrintReportAssistant}>
                    Print A4
                  </Button>
                  <Button onClick={() => onPrintReportAssistant(false)} disabled={!canPrintReportAssistant}>
                    Open A4 / PDF
                  </Button>
                </>
              ) : null}
            </Space>
          }
        >
          {!reportAiPanelOpen ? (
            <Typography.Text type="secondary">Keep this tucked away until you want help reading the current report.</Typography.Text>
          ) : !aiModels.length ? (
            <Alert
              type="warning"
              showIcon
              message="No active AI model configured"
              description="Open Settings -> AI Models, add a profile, and mark it active before using the report assistant."
            />
          ) : (
            <>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                Ask about the current report only. The assistant uses the report you last ran, the active filters, summary values, and a sample of the visible rows on this page. You can ask for custom views like percentages, ratios, contribution split, rankings, or comparison format.
              </Typography.Paragraph>
              <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                Daily log: {assistantDayLabel}. A new day starts a fresh chat automatically, and today&apos;s report thread saves as you work.
              </Typography.Text>
              <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
                <Col xs={24} lg={10}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                    Report Template
                  </Typography.Text>
                  <Select
                    style={{ width: '100%' }}
                    showSearch
                    optionFilterProp="label"
                    value={reportAiTemplateKey}
                    onChange={onReportAiTemplateKeyChange}
                    options={roleTemplateOptions}
                  />
                </Col>
                <Col xs={24} lg={14}>
                  <Alert
                    type="info"
                    showIcon
                    message={`${selectedReportAiTemplate.label} template is active`}
                    description={selectedReportAiTemplate.description}
                  />
                </Col>
              </Row>
              <Space wrap style={{ marginBottom: 12 }}>
                {reportAiPresets.map((preset) => (
                  <Button key={preset} size="small" onClick={() => void onAskReportAi(preset)} disabled={aiLoading}>
                    {preset}
                  </Button>
                ))}
              </Space>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12, maxHeight: 320, overflowY: 'auto' }}>
                {aiMessages.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Good prompts to start with"
                    description="Summarize this report for management. • What needs attention first? • Which rows look unusual? • Show the percentage split or contribution view. • Give me 3 operational actions from this report."
                  />
                ) : aiMessages.map((entry, index) => (
                  <div
                    key={`${entry.role}-${index}`}
                    style={{
                      alignSelf: entry.role === 'user' ? 'flex-end' : 'stretch',
                      background: entry.role === 'user' ? '#e6f4ff' : '#fafafa',
                      border: '1px solid #d9d9d9',
                      borderRadius: 12,
                      padding: '10px 12px',
                      maxWidth: entry.role === 'user' ? '78%' : '100%'
                    }}
                  >
                    <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
                      {entry.role === 'user' ? 'You' : 'Assistant'}
                    </Typography.Text>
                    <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                      {entry.content}
                    </Typography.Paragraph>
                  </div>
                ))}
              </div>
              <Input.TextArea
                rows={4}
                placeholder="Ask about totals, trends, anomalies, risky rows, percentages, ratios, comparisons, or what management should do next."
                value={aiPrompt}
                onChange={(event) => onAiPromptChange(event.target.value)}
              />
              <Space style={{ marginTop: 12 }}>
                <Button type="primary" onClick={() => void onAskReportAi()} loading={aiLoading}>
                  Ask Assistant
                </Button>
                <Typography.Text type="secondary">
                  Current report: {selectedReportLabel} · Scope: {selectedShopLabel}
                </Typography.Text>
              </Space>
            </>
          )}
        </Card>

        <Card
          style={{ marginTop: 12 }}
          title="AI Operations Assistant"
          extra={
            <Space wrap>
              <Button onClick={onToggleOperationsAiPanel}>{operationsAiPanelOpen ? 'Hide Assistant' : 'Open Assistant'}</Button>
              {operationsAiPanelOpen ? (
                <>
                  <Button
                    onClick={() => void onClearOperationsAssistant()}
                    disabled={operationsLoading || operationsMessages.length === 0}
                  >
                    Clear Chat
                  </Button>
                  <Button onClick={() => onPrintOperationsAssistant(true)} disabled={!canPrintOperationsAssistant}>
                    Print A4
                  </Button>
                  <Button onClick={() => onPrintOperationsAssistant(false)} disabled={!canPrintOperationsAssistant}>
                    Open A4 / PDF
                  </Button>
                </>
              ) : null}
            </Space>
          }
        >
          {!operationsAiPanelOpen ? (
            <Typography.Text type="secondary">Open this only when you want a broader operations read.</Typography.Text>
          ) : !aiModels.length ? (
            <Alert
              type="warning"
              showIcon
              message="No active AI model configured"
              description="Open Settings -> AI Models, add a profile, and mark it active before using the operations assistant."
            />
          ) : (
            <>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                This assistant is broader than the report assistant. It looks across sales, services, purchases, stock, receivables, payables, and transfers for the selected shops and date range.
              </Typography.Paragraph>
              <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                Daily log: {assistantDayLabel}. A new day starts a fresh chat automatically, and today&apos;s operations thread saves as you work.
              </Typography.Text>
              <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
                <Col xs={24} lg={10}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                    Operations Template
                  </Typography.Text>
                  <Select
                    style={{ width: '100%' }}
                    showSearch
                    optionFilterProp="label"
                    value={operationsAiTemplateKey}
                    onChange={onOperationsAiTemplateKeyChange}
                    options={roleTemplateOptions}
                  />
                </Col>
                <Col xs={24} lg={14}>
                  <Alert
                    type="info"
                    showIcon
                    message={`${selectedOperationsAiTemplate.label} template is active`}
                    description={selectedOperationsAiTemplate.description}
                  />
                </Col>
              </Row>
              <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
                <Col xs={24} lg={12}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                    Shop Scope
                  </Typography.Text>
                  <Select
                    mode={isSystemAdmin ? 'multiple' : undefined}
                    style={{ width: '100%' }}
                    showSearch
                    optionFilterProp="label"
                    value={isSystemAdmin ? operationsShopIds : operationsShopIds[0]}
                    onChange={(value) => onOperationsShopIdsChange(Array.isArray(value) ? value : value ? [value] : [])}
                    options={shopFilterOptions}
                    disabled={!isSystemAdmin}
                    placeholder="Select shops"
                  />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                    From
                  </Typography.Text>
                  <DatePicker value={operationsFrom} onChange={onOperationsFromChange} style={{ width: '100%' }} />
                </Col>
                <Col xs={24} sm={12} lg={6}>
                  <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                    To
                  </Typography.Text>
                  <DatePicker value={operationsTo} onChange={onOperationsToChange} style={{ width: '100%' }} />
                </Col>
              </Row>
              <Space wrap style={{ marginBottom: 12 }}>
                {operationsAiPresets.map((preset) => (
                  <Button key={preset} size="small" onClick={() => void onAskOperationsAi(preset)} disabled={operationsLoading}>
                    {preset}
                  </Button>
                ))}
              </Space>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12, maxHeight: 320, overflowY: 'auto' }}>
                {operationsMessages.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Good prompts to start with"
                    description="Daily operations summary. • Biggest risks today. • What should I purchase next? • Show shop-wise percentage contribution. • Explain service, stock, and cash pressure simply."
                  />
                ) : operationsMessages.map((entry, index) => (
                  <div
                    key={`${entry.role}-${index}`}
                    style={{
                      alignSelf: entry.role === 'user' ? 'flex-end' : 'stretch',
                      background: entry.role === 'user' ? '#eef9f3' : '#fafafa',
                      border: '1px solid #d9d9d9',
                      borderRadius: 12,
                      padding: '10px 12px',
                      maxWidth: entry.role === 'user' ? '78%' : '100%'
                    }}
                  >
                    <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
                      {entry.role === 'user' ? 'You' : 'Assistant'}
                    </Typography.Text>
                    <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                      {entry.content}
                    </Typography.Paragraph>
                  </div>
                ))}
              </div>
              <Input.TextArea
                rows={4}
                placeholder="Ask about cross-module operations for the chosen shops and dates, including percentages, ratios, contribution split, rankings, or comparisons."
                value={operationsPrompt}
                onChange={(event) => onOperationsPromptChange(event.target.value)}
              />
              <Space style={{ marginTop: 12 }}>
                <Button type="primary" onClick={() => void onAskOperationsAi()} loading={operationsLoading}>
                  Ask Operations Assistant
                </Button>
                <Typography.Text type="secondary">Scope: {operationsScopeLabel}</Typography.Text>
              </Space>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
