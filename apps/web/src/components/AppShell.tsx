import {
  ApartmentOutlined,
  AppstoreOutlined,
  AudioOutlined,
  BarChartOutlined,
  BellOutlined,
  CarOutlined,
  ClockCircleOutlined,
  DownOutlined,
  DollarOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HomeOutlined,
  LoadingOutlined,
  LogoutOutlined,
  MenuOutlined,
  MessageOutlined,
  MoreOutlined,
  SearchOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  ShopOutlined,
  SafetyCertificateOutlined,
  SolutionOutlined,
  StopOutlined,
  TeamOutlined,
  ToolOutlined,
  UserOutlined
} from '@ant-design/icons';
import { Alert, Badge, Button, Card, Checkbox, DatePicker, Divider, Drawer, Dropdown, Empty, Form, Grid, Input, Layout, Menu, Modal, Segmented, Select, Space, Tag, Typography, message } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { memo, type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isWarrantyManagerDesignation } from '../constants/hr';
import { useAuth } from '../context/AuthContext';
import { useApiHealthMonitor } from '../hooks/useApiHealthMonitor';
import type { AuthUser, Shop } from '../types';
import { canAccessModule, type ModulePath } from '../utils/module-access';
import { openPrintHtmlDocument } from '../utils/print';
import './AppShell.css';

const { Header, Content } = Layout;
const { useBreakpoint } = Grid;
const APP_HEADER_HEIGHT = 60;
const APP_SHELL_TRANSFER_POLL_INTERVAL_MS = 90 * 1000;
const APP_SHELL_APPROVAL_POLL_INTERVAL_MS = 90 * 1000;
const APP_SHELL_REMINDER_POLL_INTERVAL_MS = 2 * 60 * 1000;

const RoutedShellOutlet = memo(function RoutedShellOutlet() {
  return <Outlet />;
});

type NotificationTone = 'approval' | 'transfer' | 'reminder';

let sharedAudioContext: AudioContext | null = null;

function getNotificationAudioContext() {
  if (typeof window === 'undefined') {
    return null;
  }

  const AudioContextCtor = window.AudioContext || (window as Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) {
    return null;
  }

  if (!sharedAudioContext) {
    sharedAudioContext = new AudioContextCtor();
  }

  return sharedAudioContext;
}

function playNotificationTone(tone: NotificationTone) {
  const audioContext = getNotificationAudioContext();
  if (!audioContext) {
    return;
  }

  const startPlayback = () => {
    const now = audioContext.currentTime + 0.02;
    const masterGain = audioContext.createGain();
    masterGain.connect(audioContext.destination);
    masterGain.gain.setValueAtTime(0.0001, now);

    const scheduleNote = (frequency: number, startOffset: number, duration: number, volume: number, type: OscillatorType) => {
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, now + startOffset);
      oscillator.connect(gainNode);
      gainNode.connect(masterGain);
      gainNode.gain.setValueAtTime(0.0001, now + startOffset);
      gainNode.gain.exponentialRampToValueAtTime(volume, now + startOffset + 0.025);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      oscillator.start(now + startOffset);
      oscillator.stop(now + startOffset + duration + 0.03);
    };

    if (tone === 'approval') {
      scheduleNote(659.25, 0, 0.24, 0.04, 'sine');
      scheduleNote(880, 0.13, 0.32, 0.035, 'sine');
    } else if (tone === 'reminder') {
      scheduleNote(523.25, 0, 0.22, 0.03, 'sine');
      scheduleNote(659.25, 0.14, 0.28, 0.026, 'triangle');
    } else {
      scheduleNote(440, 0, 0.2, 0.03, 'triangle');
      scheduleNote(523.25, 0.16, 0.26, 0.028, 'triangle');
    }

    masterGain.gain.exponentialRampToValueAtTime(0.018, now + 0.04);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
  };

  if (audioContext.state === 'suspended') {
    void audioContext.resume().then(startPlayback).catch(() => {});
    return;
  }

  startPlayback();
}

interface HeaderTransferRequest {
  id: string;
  toShopId: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'DISPATCHED' | 'RETURN_PENDING' | 'RECEIVED' | 'CANCELLED';
  requestDate: string;
}

interface HeaderApprovalsResponse {
  summary: {
    total: number;
    priorities: {
      high: number;
      medium: number;
      low: number;
    };
  };
}

type DashboardReminderWorkflowStatus = 'OPEN' | 'SNOOZED' | 'DISMISSED';
type DashboardReminderKind =
  | 'ATTENDANCE_SUBMISSION'
  | 'EMPLOYEE_DOCUMENTS'
  | 'CUSTOMER_RETENTION'
  | 'OVERDUE_APPROVALS'
  | 'LOW_STOCK_URGENCY'
  | 'REORDER_LEVEL_SETUP'
  | 'PURCHASE_RECEIPT_DELAY';

type GlobalSearchResultKind =
  | 'CUSTOMER'
  | 'SALE'
  | 'SERVICE_JOB'
  | 'EMPLOYEE'
  | 'PART'
  | 'PURCHASE_ORDER'
  | 'TRANSFER'
  | 'WARRANTY_CLAIM';

type GlobalSearchKindFilter = 'ALL' | GlobalSearchResultKind;
type GlobalSearchScopeFilter = 'accessible' | 'current-shop';
type TrialFeedbackType = 'GLITCH' | 'RECOMMENDATION' | 'TRAINING' | 'DATA_CORRECTION' | 'OTHER';
type TrialFeedbackSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'BLOCKER';

interface DashboardReminderItem {
  id: string;
  kind: DashboardReminderKind;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  priorityRank: number;
  title: string;
  subtitle: string;
  shopId?: string | null;
  shopCode?: string | null;
  shopName?: string | null;
  ageLabel?: string | null;
  metricLabel?: string | null;
  actionLabel: string;
  openRoute: string;
  workflowStatus: DashboardReminderWorkflowStatus;
  snoozedUntil?: string | null;
  dismissalNote?: string | null;
}

interface DashboardRemindersResponse {
  generatedAt: string;
  summary: {
    total: number;
    priorities: {
      high: number;
      medium: number;
      low: number;
    };
    states: Record<DashboardReminderWorkflowStatus, number>;
    kinds: Array<{
      kind: DashboardReminderKind;
      count: number;
    }>;
  };
  items: DashboardReminderItem[];
  snoozedItems: DashboardReminderItem[];
  dismissedItems: DashboardReminderItem[];
}

interface GlobalSearchResultItem {
  id: string;
  kind: GlobalSearchResultKind;
  title: string;
  subtitle: string;
  reference: string;
  shopId?: string | null;
  shopCode?: string | null;
  shopName?: string | null;
  openRoute: string;
}

interface GlobalSearchResponse {
  query: string;
  items: GlobalSearchResultItem[];
}

const TRIAL_FEEDBACK_TYPE_OPTIONS: Array<{ value: TrialFeedbackType; label: string }> = [
  { value: 'GLITCH', label: 'Glitch / Bug' },
  { value: 'RECOMMENDATION', label: 'Recommendation' },
  { value: 'TRAINING', label: 'Training Need' },
  { value: 'DATA_CORRECTION', label: 'Data Correction' },
  { value: 'OTHER', label: 'Other' }
];

const TRIAL_FEEDBACK_SEVERITY_OPTIONS: Array<{ value: TrialFeedbackSeverity; label: string }> = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'BLOCKER', label: 'Blocker' }
];

interface SavedGlobalSearchFilter {
  id: string;
  query: string;
  kind: GlobalSearchKindFilter;
  scope: GlobalSearchScopeFilter;
  createdAt: string;
}

interface AiModelOption {
  id: string;
  name: string;
  provider: string;
  isDefault?: boolean;
}

interface AiChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

interface AiAssistantSessionSummary {
  id: string;
  name: string;
  kind: 'operations';
  isPinned: boolean;
  archivedAt?: string | null;
  modelConfigId?: string | null;
  model?: AiModelOption | null;
  scope: {
    shopIds: string[];
    from?: string | null;
    to?: string | null;
  };
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessageRole?: 'user' | 'assistant' | null;
  lastMessagePreview?: string | null;
}

interface AiAssistantSessionDetail extends AiAssistantSessionSummary {
  messages: Array<
    AiChatMessage & {
      id: string;
      createdAt: string;
    }
  >;
}

interface AiTranscriptionResponse {
  text: string;
  provider: string;
  model: string;
}

type AiPrintableSectionBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] };

interface AiPrintableSection {
  title: string;
  blocks: AiPrintableSectionBlock[];
}

const APP_SHELL_AI_SECTION_KEYWORDS = [
  'summary',
  'overview',
  'finding',
  'findings',
  'issue',
  'issues',
  'anomaly',
  'anomalies',
  'action',
  'actions',
  'priority',
  'priorities',
  'risk',
  'risks',
  'watch',
  'recommendation',
  'recommendations',
  'limit',
  'limits',
  'next step',
  'next steps',
  'context',
  'snapshot'
] as const;

function escapeAiPrintHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatAiPrintInlineHtml(value: string): string {
  return escapeAiPrintHtml(value)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio blob.'));
    reader.readAsDataURL(blob);
  });
}

function pickSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }

  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/ogg;codecs=opus'
  ];

  return candidates.find((value) => MediaRecorder.isTypeSupported(value)) ?? '';
}

function isLikelyNumericPrintValue(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  return /^-?(?:PKR\s*)?[\d,.]+%?$/.test(trimmed);
}

function reminderKindLabel(kind: DashboardReminderKind) {
  switch (kind) {
    case 'ATTENDANCE_SUBMISSION':
      return 'Attendance';
    case 'EMPLOYEE_DOCUMENTS':
      return 'Employee Documents';
    case 'CUSTOMER_RETENTION':
      return 'Customer Retention';
    case 'OVERDUE_APPROVALS':
      return 'Overdue Approvals';
    case 'LOW_STOCK_URGENCY':
      return 'Low Stock';
    case 'REORDER_LEVEL_SETUP':
      return 'Reorder Levels';
    case 'PURCHASE_RECEIPT_DELAY':
      return 'Vendor Receipts';
    default:
      return kind;
  }
}

function reminderPriorityColor(priority: DashboardReminderItem['priority']) {
  switch (priority) {
    case 'HIGH':
      return 'red';
    case 'MEDIUM':
      return 'gold';
    default:
      return 'blue';
  }
}

function globalSearchKindLabel(kind: GlobalSearchResultKind) {
  switch (kind) {
    case 'CUSTOMER':
      return 'Customers';
    case 'SALE':
      return 'Sales';
    case 'SERVICE_JOB':
      return 'Service Jobs';
    case 'EMPLOYEE':
      return 'Employees';
    case 'PART':
      return 'Parts';
    case 'PURCHASE_ORDER':
      return 'Purchases';
    case 'TRANSFER':
      return 'Transfers';
    case 'WARRANTY_CLAIM':
      return 'Warranty';
    default:
      return kind;
  }
}

function globalSearchFilterLabel(filter: SavedGlobalSearchFilter) {
  const queryLabel = filter.query.length > 24 ? `${filter.query.slice(0, 24).trim()}...` : filter.query;
  const kindLabel = filter.kind === 'ALL' ? 'All' : globalSearchKindLabel(filter.kind);
  const scopeLabel = filter.scope === 'current-shop' ? 'Current Shop' : 'All Shops';
  return `${queryLabel} · ${kindLabel} · ${scopeLabel}`;
}

function isPotentialAiMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes('|') && trimmed.split('|').length >= 3;
}

function parseAiMarkdownTableCells(line: string): string[] {
  const rawCells = line.trim().split('|').map((cell) => cell.trim());
  const withoutLeading = rawCells[0] === '' ? rawCells.slice(1) : rawCells;
  const withoutTrailing = withoutLeading.at(-1) === '' ? withoutLeading.slice(0, -1) : withoutLeading;
  return withoutTrailing;
}

function isAiMarkdownTableDividerCell(cell: string): boolean {
  return /^:?-{3,}:?$/.test(cell.trim());
}

function parseAiMarkdownTable(lines: string[]): { headers: string[]; rows: string[][] } | null {
  if (lines.length < 2) {
    return null;
  }

  const parsedRows = lines.map(parseAiMarkdownTableCells);
  if (parsedRows.some((row) => row.length < 2)) {
    return null;
  }

  const dividerRow = parsedRows[1];
  if (!dividerRow || !dividerRow.every(isAiMarkdownTableDividerCell)) {
    return null;
  }

  const headers = parsedRows[0].map((cell) => cell || ' ');
  const rows = parsedRows
    .slice(2)
    .filter((row) => row.some((cell) => cell.trim()))
    .map((row) => headers.map((_, index) => row[index] ?? ''));

  if (!rows.length) {
    return null;
  }

  return { headers, rows };
}

function isLikelyAppShellAiSectionLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  return APP_SHELL_AI_SECTION_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function normalizeAppShellAiSectionTitle(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ').replace(/:$/, '');
  if (!normalized) {
    return 'AI Analysis';
  }
  return normalized
    .split(' ')
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(' ');
}

function extractAppShellAiSectionHeading(line: string): { title: string; remainder?: string } | null {
  const markdownHeading = line.match(/^#{1,6}\s+(.+)$/);
  if (markdownHeading) {
    return { title: normalizeAppShellAiSectionTitle(markdownHeading[1]) };
  }

  const boldHeading = line.match(/^\*\*(.+?)\*\*:?\s*$/);
  if (boldHeading) {
    return { title: normalizeAppShellAiSectionTitle(boldHeading[1]) };
  }

  const inlineSection = line.match(/^([A-Za-z][A-Za-z0-9 /&(),%-]{2,60}):\s+(.+)$/);
  if (inlineSection && isLikelyAppShellAiSectionLabel(inlineSection[1])) {
    return {
      title: normalizeAppShellAiSectionTitle(inlineSection[1]),
      remainder: inlineSection[2].trim()
    };
  }

  const trailingColon = line.match(/^([A-Za-z][A-Za-z0-9 /&(),%-]{2,60}):$/);
  if (trailingColon && isLikelyAppShellAiSectionLabel(trailingColon[1])) {
    return { title: normalizeAppShellAiSectionTitle(trailingColon[1]) };
  }

  return null;
}

function parseAppShellAiPrintableSections(content: string): AiPrintableSection[] {
  const lines = content.replaceAll('\r', '').split('\n');
  const sections: AiPrintableSection[] = [];
  let currentTitle = 'AI Analysis';
  let currentBlocks: AiPrintableSectionBlock[] = [];
  let paragraphLines: string[] = [];
  let listItems: string[] = [];
  let tableLines: string[] = [];

  const flushParagraph = () => {
    const text = paragraphLines.join(' ').trim();
    if (text) {
      currentBlocks.push({ kind: 'paragraph', text });
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (listItems.length) {
      currentBlocks.push({ kind: 'list', items: [...listItems] });
    }
    listItems = [];
  };

  const flushTable = () => {
    if (!tableLines.length) {
      return;
    }

    const parsedTable = parseAiMarkdownTable(tableLines);
    if (parsedTable) {
      currentBlocks.push({
        kind: 'table',
        headers: parsedTable.headers,
        rows: parsedTable.rows
      });
    } else {
      paragraphLines.push(...tableLines);
      flushParagraph();
    }
    tableLines = [];
  };

  const flushSection = () => {
    flushParagraph();
    flushList();
    flushTable();
    if (currentBlocks.length) {
      sections.push({ title: currentTitle, blocks: currentBlocks });
    }
    currentBlocks = [];
  };

  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      flushTable();
      return;
    }

    const heading = extractAppShellAiSectionHeading(line);
    if (heading) {
      flushSection();
      currentTitle = heading.title;
      if (heading.remainder) {
        paragraphLines.push(heading.remainder);
      }
      return;
    }

    const bulletMatch = line.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      flushTable();
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
      return;
    }

    if (isPotentialAiMarkdownTableLine(line)) {
      flushParagraph();
      flushList();
      tableLines.push(line);
      return;
    }

    flushTable();
    paragraphLines.push(line);
  });

  flushSection();

  if (!sections.length) {
    const fallback = content.trim();
    return fallback ? [{ title: 'AI Analysis', blocks: [{ kind: 'paragraph', text: fallback }] }] : [];
  }

  return sections;
}

function shouldPrintAppShellAiSection(section: AiPrintableSection, includeDetailedSections = false): boolean {
  const title = section.title.toLowerCase();
  if (!includeDetailedSections) {
    return !/(limit|context|scope|data management|method|methodology|prompt|snapshot|discussion trail|supporting detail)/.test(title);
  }

  if (!title.includes('limit')) {
    return true;
  }
  const sectionText = section.blocks
    .map((block) => {
      if (block.kind === 'paragraph') {
        return block.text;
      }
      if (block.kind === 'list') {
        return block.items.join(' ');
      }
      return [block.headers.join(' '), ...block.rows.map((row) => row.join(' '))].join(' ');
    })
    .join(' ')
    .toLowerCase();
  return /(access|permission|control|visible|scope|authorized|role-based|role based)/.test(sectionText);
}

function buildDefaultAiSessionName(base = 'DAILY OPERATIONS', date = dayjs()): string {
  return `${base} · ${date.format('ddd, DD MMM YYYY').toUpperCase()}`;
}

function getTodayAiSessionDayKey(date = dayjs()) {
  return date.format('YYYY-MM-DD');
}

function getAiAssistantStorageKey(userId: string) {
  return `bmp-ai-assistant:${userId}`;
}

function getAiAssistantViewedKey(userId: string) {
  return `bmp-ai-assistant-viewed:${userId}`;
}

function getGlobalSearchFiltersStorageKey(userId: string) {
  return `bmp-global-search-filters:${userId}`;
}

function readStoredAiAssistantSelection(userId?: string | null): { sessionId?: string; listMode?: 'active' | 'archived' } | null {
  if (!userId || typeof window === 'undefined') {
    return null;
  }
  try {
    const rawValue = window.localStorage.getItem(getAiAssistantStorageKey(userId));
    if (!rawValue) {
      return null;
    }
    const parsed = JSON.parse(rawValue) as { sessionId?: string; listMode?: 'active' | 'archived' };
    return {
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId.trim() ? parsed.sessionId : undefined,
      listMode: parsed.listMode === 'archived' ? 'archived' : parsed.listMode === 'active' ? 'active' : undefined
    };
  } catch {
    return null;
  }
}

function writeStoredAiAssistantSelection(userId: string, value: { sessionId?: string; listMode?: 'active' | 'archived' }) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(
      getAiAssistantStorageKey(userId),
      JSON.stringify({
        sessionId: value.sessionId ?? null,
        listMode: value.listMode ?? 'active'
      })
    );
  } catch {
    // Ignore storage errors and keep the assistant usable.
  }
}

function readStoredAiAssistantViewed(userId?: string | null): Record<string, string> {
  if (!userId || typeof window === 'undefined') {
    return {};
  }
  try {
    const rawValue = window.localStorage.getItem(getAiAssistantViewedKey(userId));
    if (!rawValue) {
      return {};
    }
    const parsed = JSON.parse(rawValue) as Record<string, string>;
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string'
      )
    );
  } catch {
    return {};
  }
}

function writeStoredAiAssistantViewed(userId: string, value: Record<string, string>) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(getAiAssistantViewedKey(userId), JSON.stringify(value));
  } catch {
    // Ignore storage errors and keep the assistant usable.
  }
}

function isStoredGlobalSearchKindFilter(value: unknown): value is GlobalSearchKindFilter {
  return (
    value === 'ALL' ||
    value === 'CUSTOMER' ||
    value === 'SALE' ||
    value === 'SERVICE_JOB' ||
    value === 'EMPLOYEE' ||
    value === 'PART' ||
    value === 'PURCHASE_ORDER' ||
    value === 'TRANSFER' ||
    value === 'WARRANTY_CLAIM'
  );
}

function readStoredGlobalSearchFilters(userId?: string | null): SavedGlobalSearchFilter[] {
  if (!userId || typeof window === 'undefined') {
    return [];
  }
  try {
    const rawValue = window.localStorage.getItem(getGlobalSearchFiltersStorageKey(userId));
    if (!rawValue) {
      return [];
    }
    const parsed = JSON.parse(rawValue) as SavedGlobalSearchFilter[];
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (entry): entry is SavedGlobalSearchFilter =>
        Boolean(
          entry &&
            typeof entry.id === 'string' &&
            typeof entry.query === 'string' &&
            typeof entry.createdAt === 'string' &&
            isStoredGlobalSearchKindFilter(entry.kind) &&
            (entry.scope === 'accessible' || entry.scope === 'current-shop')
        )
    );
  } catch {
    return [];
  }
}

function writeStoredGlobalSearchFilters(userId: string, value: SavedGlobalSearchFilter[]) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(getGlobalSearchFiltersStorageKey(userId), JSON.stringify(value));
  } catch {
    // Ignore storage errors and keep the search usable.
  }
}

function getAiSessionDayKey(session: Pick<AiAssistantSessionSummary, 'createdAt'>) {
  return dayjs(session.createdAt).format('YYYY-MM-DD');
}

function sameStringArrayValues(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function formatAiSessionDayTitle(dayKey: string) {
  return dayjs(dayKey).format('ddd, DD MMM').toUpperCase();
}

function formatAiSessionDaySubtitle(dayKey: string) {
  return dayjs(dayKey).format('DD MMM YYYY');
}

function getAiDayGroupLabel(dayKey: string) {
  const date = dayjs(dayKey);
  if (date.isSame(dayjs(), 'day')) {
    return 'TODAY';
  }
  if (date.isSame(dayjs().subtract(1, 'day'), 'day')) {
    return 'YESTERDAY';
  }
  return 'OLDER';
}

function buildAiReportTitle(content: string, index: number) {
  const lines = content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const firstLine = lines[0]?.replace(/^#{1,6}\s+/, '').replace(/^\*\*(.+?)\*\*:?$/, '$1').trim();
  if (firstLine && isLikelyAppShellAiSectionLabel(firstLine)) {
    return normalizeAppShellAiSectionTitle(firstLine);
  }

  const firstSentence = firstLine?.split(/[.!?]/)[0]?.trim();
  if (firstSentence) {
    const cleaned = firstSentence.replace(/\s+/g, ' ');
    return cleaned.length > 58 ? `${cleaned.slice(0, 58).trim()}...` : cleaned;
  }

  return `AI Report ${index + 1}`;
}

function dedupeAiSessionsByDay(
  sessions: AiAssistantSessionSummary[],
  mode: 'active' | 'archived'
) {
  const sorted = sortAiSessions(sessions, mode);
  const seenDays = new Set<string>();
  return sorted.filter((session) => {
    const dayKey = getAiSessionDayKey(session);
    if (seenDays.has(dayKey)) {
      return false;
    }
    seenDays.add(dayKey);
    return true;
  });
}

function sortAiSessions(
  sessions: AiAssistantSessionSummary[],
  mode: 'active' | 'archived'
) {
  return [...sessions].sort((left, right) => {
    if (mode === 'archived') {
      const rightArchivedAt = dayjs(right.archivedAt ?? right.updatedAt).valueOf();
      const leftArchivedAt = dayjs(left.archivedAt ?? left.updatedAt).valueOf();
      return rightArchivedAt - leftArchivedAt || dayjs(right.updatedAt).valueOf() - dayjs(left.updatedAt).valueOf();
    }

    return (
      Number(right.isPinned) - Number(left.isPinned) ||
      dayjs(right.updatedAt).valueOf() - dayjs(left.updatedAt).valueOf()
    );
  });
}

function renderHighlightedAiText(text: string, query: string): ReactNode {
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
      <mark key={`${matchIndex}-${trimmedQuery}`} className="app-shell-ai-highlight">
        {text.slice(matchIndex, matchIndex + trimmedQuery.length)}
      </mark>
    );
    cursor = matchIndex + trimmedQuery.length;
  }

  return parts;
}

interface AppShellNavItem {
  key: string;
  modulePath: ModulePath;
  text: string;
  icon: ReactNode;
}

const standardNavItems: AppShellNavItem[] = [
  { key: '/dashboard', modulePath: '/dashboard', text: 'Dashboard', icon: <HomeOutlined /> },
  { key: '/shops-admin', modulePath: '/shops-admin', text: 'Shops', icon: <ShopOutlined /> },
  { key: '/customers', modulePath: '/customers', text: 'Customers', icon: <UserOutlined /> },
  { key: '/sales', modulePath: '/sales', text: 'Sales', icon: <ShoppingCartOutlined /> },
  { key: '/showroom?screen=pos', modulePath: '/showroom', text: '3S Showroom', icon: <ShopOutlined /> },
  { key: '/services', modulePath: '/services', text: 'Service', icon: <ToolOutlined /> },
  { key: '/inventory', modulePath: '/inventory', text: 'Inventory', icon: <AppstoreOutlined /> },
  { key: '/transfers', modulePath: '/transfers', text: 'Inter-Shop Transfer', icon: <ApartmentOutlined /> },
  { key: '/purchases', modulePath: '/purchases', text: 'Purchase', icon: <ShopOutlined /> },
  { key: '/warranty', modulePath: '/warranty', text: 'Warranty', icon: <SolutionOutlined /> },
  { key: '/finance', modulePath: '/finance', text: 'Accounts', icon: <DollarOutlined /> },
  { key: '/hr', modulePath: '/hr', text: 'HR & Payroll', icon: <TeamOutlined /> },
  { key: '/communications', modulePath: '/communications', text: 'Complaints & Comms', icon: <MessageOutlined /> },
  { key: '/online', modulePath: '/online', text: 'Online Selling', icon: <ShoppingCartOutlined /> },
  { key: '/reports', modulePath: '/reports', text: 'Reports', icon: <BarChartOutlined /> },
  { key: '/users', modulePath: '/users', text: 'Control Suite', icon: <TeamOutlined /> },
  { key: '/settings', modulePath: '/settings', text: 'Settings', icon: <SettingOutlined /> }
];

const showroomNavItems: AppShellNavItem[] = [
  { key: '/dashboard', modulePath: '/dashboard', text: 'Dashboard', icon: <HomeOutlined /> },
  { key: '/showroom?screen=pos', modulePath: '/showroom', text: 'POS Sales', icon: <DollarOutlined /> },
  { key: '/showroom?screen=bookings', modulePath: '/showroom', text: 'Bookings', icon: <FileDoneOutlined /> },
  { key: '/showroom?screen=customers', modulePath: '/showroom', text: 'Customers', icon: <TeamOutlined /> },
  { key: '/showroom?screen=inventory', modulePath: '/showroom', text: 'Inventory', icon: <CarOutlined /> },
  { key: '/showroom?screen=purchases', modulePath: '/showroom', text: 'Purchases', icon: <ShopOutlined /> },
  { key: '/showroom?screen=quotations', modulePath: '/showroom', text: 'Quotations', icon: <FileTextOutlined /> },
  { key: '/showroom?screen=corporate', modulePath: '/showroom', text: 'Corporate Sales', icon: <ApartmentOutlined /> },
  { key: '/showroom?screen=installments', modulePath: '/showroom', text: 'Installments', icon: <SafetyCertificateOutlined /> },
  { key: '/showroom?screen=stc', modulePath: '/showroom', text: 'STC', icon: <DollarOutlined /> },
  { key: '/showroom?screen=dvrs', modulePath: '/showroom', text: 'DVRS', icon: <FileTextOutlined /> },
  { key: '/showroom?screen=payments', modulePath: '/showroom', text: 'Payments & Receivables', icon: <DollarOutlined /> },
  { key: '/showroom?screen=expenses', modulePath: '/showroom', text: 'Expenses', icon: <FileTextOutlined /> },
  { key: '/showroom?screen=daily', modulePath: '/showroom', text: 'Daily Report', icon: <FileTextOutlined /> },
  { key: '/showroom?screen=reports', modulePath: '/showroom', text: 'Reports', icon: <BarChartOutlined /> },
  { key: '/showroom?screen=designer', modulePath: '/showroom', text: 'Print Designer', icon: <FileTextOutlined /> },
  { key: '/showroom?screen=settings', modulePath: '/showroom', text: 'Settings', icon: <SettingOutlined /> },
  { key: '/users', modulePath: '/users', text: 'Control Suite', icon: <TeamOutlined /> }
];

const HEADER_SHOP_CODE_ORDER = ['GHC', 'GHS', 'MAIN', 'MH', '3S'];

function getHeaderShopCode(shop: Shop) {
  return shop.code.trim().toUpperCase();
}

function showroomScreenFromNavKey(key: string) {
  if (key === '/dashboard') return 'dashboard';
  if (key === '/users') return 'users';
  return new URLSearchParams(key.split('?')[1] ?? '').get('screen') ?? '';
}

function canSeeShowroomNavItem(item: AppShellNavItem, user: AuthUser | null) {
  if (!user) return false;
  const screen = showroomScreenFromNavKey(item.key);
  const roleText = user.roles.join(' ').toLowerCase();
  const username = user.username.trim().toLowerCase();
  const isAdmin = user.roles.includes('System Admin') || roleText.includes('admin');
  if (isAdmin) return true;
  if (screen === 'dashboard') return true;
  if (screen === 'users' || screen === 'designer') return false;

  const allowed = new Set<string>();
  const add = (keys: string[]) => keys.forEach((key) => allowed.add(key));
  const hasShowroomPermission = user.permissions.includes('showroom.manage');
  const isInstallments = roleText.includes('installment');
  const isCorporate = roleText.includes('corporate');
  const isAccounts = roleText.includes('account');
  const isStore = roleText.includes('inventory') || roleText.includes('store');
  const isOperations = roleText.includes('operation') || roleText.includes('purchase') || roleText.includes('sales manager');
  const isGeneralShowroomUser = hasShowroomPermission && !isInstallments && !isCorporate && !isAccounts && !isStore;

  if (isInstallments) add(['customers', 'installments', 'payments', 'expenses', 'daily', 'reports']);
  if (isCorporate) add(['quotations', 'corporate', 'expenses', 'daily', 'reports']);
  if (isAccounts) add(['quotations', 'payments', 'expenses', 'daily', 'reports']);
  if (isStore) add(['inventory', 'purchases', 'daily', 'reports']);
  if (isOperations || isGeneralShowroomUser) {
    add(['pos', 'bookings', 'customers', 'inventory', 'purchases', 'quotations', 'dvrs', 'payments', 'expenses', 'daily', 'reports']);
  }
  if (roleText.includes('stc')) add(['stc']);
  if (username === 'shaban') add(['settings']);

  return allowed.has(screen);
}

function isDedicatedShowroomShop(shop?: Shop | null) {
  return Boolean(shop?.supportsShowroom) && !shop?.supportsSales && !shop?.supportsPurchasing && !shop?.supportsServices;
}

function shopSupportsModulePath(shop: Shop, modulePath: ModulePath) {
  switch (modulePath) {
    case '/sales':
      return shop.supportsSales;
    case '/showroom':
      return shop.supportsShowroom;
    case '/services':
      return shop.supportsServices;
    case '/purchases':
      return shop.supportsPurchasing;
    case '/inventory':
    case '/transfers':
    case '/warranty':
      return !isDedicatedShowroomShop(shop);
    default:
      return true;
  }
}

function findAccessibleShopForModulePath(shops: Shop[], modulePath: ModulePath, user: AuthUser | null) {
  return shops.find((shop) => shopSupportsModulePath(shop, modulePath) && canAccessModule(modulePath, user, shop)) ?? null;
}

function canAccessNavItemInMenu(item: AppShellNavItem, user: AuthUser | null, selectedShop: Shop | null, shops: Shop[]) {
  if (canAccessModule(item.modulePath, user, selectedShop)) {
    return true;
  }

  return Boolean(findAccessibleShopForModulePath(shops, item.modulePath, user));
}

export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout, reloadUser, reloadShops, shops, selectedShopId, setSelectedShopId, analyticsShopIds, setAnalyticsShopIds } = useAuth();
  const apiHealth = useApiHealthMonitor({ enabled: true, intervalMs: 30000, notifyOnRecovery: true });
  const [usernameForm] = Form.useForm();
  const [passwordForm] = Form.useForm();
  const [trialFeedbackForm] = Form.useForm();
  const [menuOpen, setMenuOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [globalSearchKindFilter, setGlobalSearchKindFilter] = useState<GlobalSearchKindFilter>('ALL');
  const [globalSearchScopeFilter, setGlobalSearchScopeFilter] = useState<GlobalSearchScopeFilter>('current-shop');
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchResults, setGlobalSearchResults] = useState<GlobalSearchResultItem[]>([]);
  const [globalSearchError, setGlobalSearchError] = useState<string | null>(null);
  const [savedGlobalSearchFilters, setSavedGlobalSearchFilters] = useState<SavedGlobalSearchFilter[]>([]);
  const [usernameModalOpen, setUsernameModalOpen] = useState(false);
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [trialFeedbackOpen, setTrialFeedbackOpen] = useState(false);
  const [trialFeedbackSubmitting, setTrialFeedbackSubmitting] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(APP_HEADER_HEIGHT);
  const [pendingTransferDemandCount, setPendingTransferDemandCount] = useState(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [highPriorityApprovalCount, setHighPriorityApprovalCount] = useState(0);
  const [mediumPriorityApprovalCount, setMediumPriorityApprovalCount] = useState(0);
  const [reminderDrawerOpen, setReminderDrawerOpen] = useState(false);
  const [reminders, setReminders] = useState<DashboardRemindersResponse | null>(null);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [remindersFeedback, setRemindersFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [reminderStatusFilter, setReminderStatusFilter] = useState<DashboardReminderWorkflowStatus>('OPEN');
  const [reminderActionSubmittingId, setReminderActionSubmittingId] = useState<string | null>(null);
  const [reminderSnoozeState, setReminderSnoozeState] = useState<DashboardReminderItem | null>(null);
  const [reminderSnoozeUntil, setReminderSnoozeUntil] = useState<Dayjs | null>(dayjs().add(4, 'hour'));
  const [reminderSnoozeReason, setReminderSnoozeReason] = useState('');
  const [reminderDismissState, setReminderDismissState] = useState<DashboardReminderItem | null>(null);
  const [reminderDismissNote, setReminderDismissNote] = useState('');
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiModels, setAiModels] = useState<AiModelOption[]>([]);
  const [aiModelId, setAiModelId] = useState<string>();
  const [aiSessions, setAiSessions] = useState<AiAssistantSessionSummary[]>([]);
  const [aiSessionListMode, setAiSessionListMode] = useState<'active' | 'archived'>('active');
  const [aiSessionId, setAiSessionId] = useState<string>();
  const [aiSessionName, setAiSessionName] = useState(buildDefaultAiSessionName());
  const [aiSessionsLoading, setAiSessionsLoading] = useState(false);
  const [aiSessionsError, setAiSessionsError] = useState<string | null>(null);
  const [aiSessionSearch, setAiSessionSearch] = useState('');
  const [aiSessionSearchLoading, setAiSessionSearchLoading] = useState(false);
  const [aiSessionSearchResults, setAiSessionSearchResults] = useState<AiAssistantSessionSummary[]>([]);
  const [aiViewedAtMap, setAiViewedAtMap] = useState<Record<string, string>>({});
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiSelectedReportMessageId, setAiSelectedReportMessageId] = useState<string>();
  const [aiReportPrintTitles, setAiReportPrintTitles] = useState<Record<string, string>>({});
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiTranscribing, setAiTranscribing] = useState(false);
  const [aiRecording, setAiRecording] = useState(false);
  const [aiRecordingSeconds, setAiRecordingSeconds] = useState(0);
  const [aiModelsError, setAiModelsError] = useState<string | null>(null);
  const [aiFrom, setAiFrom] = useState<Dayjs | null>(dayjs().startOf('month'));
  const [aiTo, setAiTo] = useState<Dayjs | null>(dayjs());
  const [aiContextOpen, setAiContextOpen] = useState(false);
  const [analyticsScopeOpen, setAnalyticsScopeOpen] = useState(false);
  const [isPageVisible, setIsPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  const [aiStorageHydrated, setAiStorageHydrated] = useState(false);
  const lastTransferCountRef = useRef<number | null>(null);
  const lastApprovalCountRef = useRef<number | null>(null);
  const lastReminderCountRef = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const aiMessagesRef = useRef<HTMLDivElement | null>(null);
  const aiStorageHydratedKeyRef = useRef<string | null>(null);
  const aiRecorderRef = useRef<MediaRecorder | null>(null);
  const aiRecorderStreamRef = useRef<MediaStream | null>(null);
  const aiRecordingChunksRef = useRef<Blob[]>([]);
  const aiRecordingTimerRef = useRef<number | null>(null);
  const screens = useBreakpoint();
  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const isAnalyticsScopePage =
    isSystemAdmin && (location.pathname.startsWith('/dashboard') || location.pathname.startsWith('/reports'));
  const normalizedAnalyticsShopIds = useMemo(() => {
    const validShopIds = new Set(shops.map((shop) => shop.id));
    if (!shops.length) {
      return analyticsShopIds.length ? analyticsShopIds : user?.shopIds ?? [];
    }
    const filtered = analyticsShopIds.filter((shopId) => validShopIds.has(shopId));
    return filtered.length ? filtered : shops.map((shop) => shop.id);
  }, [analyticsShopIds, shops, user?.shopIds]);
  const singleAnalyticsShop =
    isAnalyticsScopePage && normalizedAnalyticsShopIds.length === 1
      ? shops.find((shop) => shop.id === normalizedAnalyticsShopIds[0]) ?? null
      : null;
  const workingShop = singleAnalyticsShop ?? selectedShop;
  const workingShopId = singleAnalyticsShop?.id ?? selectedShopId;
  const canAccessTransfers = canAccessModule('/transfers', user ?? null, isSystemAdmin ? null : workingShop);
  const menuAccessShop = isSystemAdmin ? null : workingShop;
  const showroomMenuShop = useMemo(
    () => (workingShop?.supportsShowroom ? workingShop : shops.find((shop) => shop.supportsShowroom) ?? null),
    [shops, workingShop]
  );
  const visibleShowroomNavItems = useMemo(
    () => {
      if (!showroomMenuShop || !canAccessModule('/showroom', user ?? null, showroomMenuShop)) {
        return [];
      }

      return showroomNavItems.filter(
        (item) =>
          item.modulePath === '/showroom' &&
          canSeeShowroomNavItem(item, user ?? null)
      );
    },
    [showroomMenuShop, user]
  );
  const visibleErpNavItems = useMemo(
    () => {
      const sourceItems = visibleShowroomNavItems.length
        ? standardNavItems.filter((item) => item.modulePath !== '/showroom')
        : standardNavItems;

      return sourceItems.filter((item) => canAccessNavItemInMenu(item, user ?? null, menuAccessShop, shops));
    },
    [menuAccessShop, shops, user, visibleShowroomNavItems.length]
  );
  const visibleNavItems = useMemo(
    () => [...visibleErpNavItems, ...visibleShowroomNavItems],
    [visibleErpNavItems, visibleShowroomNavItems]
  );
  const items = useMemo(
    () => {
      const toMenuChildren = (navItems: AppShellNavItem[]) =>
        navItems.map((item) => ({
          key: item.key,
          icon: item.icon,
          label: item.text
        }));

      return [
        visibleErpNavItems.length
          ? {
              type: 'group' as const,
              key: 'business-erp',
              label: 'Business ERP',
              children: toMenuChildren(visibleErpNavItems)
            }
          : null,
        visibleShowroomNavItems.length
          ? {
              type: 'group' as const,
              key: 'showroom-3s',
              label: '3S Showroom',
              children: toMenuChildren(visibleShowroomNavItems)
            }
          : null
      ].filter(Boolean);
    },
    [visibleErpNavItems, visibleShowroomNavItems]
  );
  const routeKey = `${location.pathname}${location.search}`;
  const selectedKey =
    visibleNavItems.find((item) => item.key === routeKey)?.key ??
    visibleNavItems.find((item) => location.pathname === String(item.key).split('?')[0])?.key ??
    '/dashboard';
  const currentModuleLabel =
    visibleNavItems.find((item) => item.key === selectedKey)?.text ??
    standardNavItems.find((item) => location.pathname === item.key)?.text ??
    'Workspace';
  const isMobile = !screens.md;
  const isTablet = Boolean(screens.md && !screens.lg);
  const aiDrawerWidth = isMobile ? '100vw' : isTablet ? 560 : 820;
  const shopSelectorWidth = isMobile ? 144 : isTablet ? 164 : 184;
  const boardLabel = isMobile ? 'Board' : 'Customer Board';
  const analyticsScopeLabel = useMemo(() => {
    if (!normalizedAnalyticsShopIds.length) {
      return null;
    }
    if (!shops.length) {
      return normalizedAnalyticsShopIds.length === 1 ? '1 Shop' : `${normalizedAnalyticsShopIds.length} Shops`;
    }
    if (normalizedAnalyticsShopIds.length === shops.length) {
      return 'All Shops';
    }
    if (normalizedAnalyticsShopIds.length === 1) {
      const onlyShop = shops.find((shop) => shop.id === normalizedAnalyticsShopIds[0]);
      if (!onlyShop) {
        return '1 Shop';
      }
      return onlyShop.code;
    }
    return `${normalizedAnalyticsShopIds.length} Shops Selected`;
  }, [normalizedAnalyticsShopIds, shops]);
  const selectedShopLabel = selectedShop ? selectedShop.code : null;
  const headerShopLabel =
    isAnalyticsScopePage && analyticsScopeLabel
      ? normalizedAnalyticsShopIds.length === 1
        ? analyticsScopeLabel
        : `Scope - ${analyticsScopeLabel}`
      : selectedShopLabel;
  const roleLabel = user?.roles.join(', ') ?? '';
  const canAutoReviewWarranty =
    Boolean(user?.roles.includes('System Admin')) ||
    Boolean(user?.permissions.includes('warranty.manage') && isWarrantyManagerDesignation(user?.employeeProfile?.designation));
  const canViewApprovalsInbox = Boolean(
    (user && Array.isArray(user.approvalAccess) && user.approvalAccess.length > 0) || canAutoReviewWarranty
  );
  const canUseAiDetailedPrint = Boolean(user?.roles.includes('System Admin') || user?.aiAccess?.includes('assistant-detailed-print'));
  const canUseAiMultiShop = Boolean(user?.roles.includes('System Admin') || user?.aiAccess?.includes('assistant-multi-shop'));
  const canUseAiAssistant = canAccessModule('/reports', user ?? null, workingShop) && Boolean(
    user?.roles.includes('System Admin') || user?.aiAccess?.includes('assistant-use')
  );
  const sortedShops = useMemo(
    () =>
      [...shops].sort((left, right) => {
        const leftCode = getHeaderShopCode(left);
        const rightCode = getHeaderShopCode(right);
        const leftOrder = HEADER_SHOP_CODE_ORDER.indexOf(leftCode);
        const rightOrder = HEADER_SHOP_CODE_ORDER.indexOf(rightCode);
        if (leftOrder !== -1 || rightOrder !== -1) {
          return (leftOrder === -1 ? Number.MAX_SAFE_INTEGER : leftOrder) - (rightOrder === -1 ? Number.MAX_SAFE_INTEGER : rightOrder);
        }
        return `${left.code}`.localeCompare(right.code);
      }),
    [shops]
  );
  const shopLabelById = useMemo(
    () => new Map(sortedShops.map((shop) => [shop.id, shop.code])),
    [sortedShops]
  );
  const shopOptions = useMemo(
    () => sortedShops.map((shop) => ({ value: shop.id, label: shop.code })),
    [sortedShops]
  );
  const defaultAiScopeShopIds = useMemo(() => {
    if (canUseAiMultiShop && isAnalyticsScopePage && normalizedAnalyticsShopIds.length > 0) {
      return normalizedAnalyticsShopIds;
    }
    if (workingShopId) {
      return [workingShopId];
    }
    return normalizedAnalyticsShopIds[0] ? [normalizedAnalyticsShopIds[0]] : [];
  }, [canUseAiMultiShop, isAnalyticsScopePage, normalizedAnalyticsShopIds, workingShopId]);
  const [aiScopeShopIds, setAiScopeShopIds] = useState<string[]>(defaultAiScopeShopIds);
  const aiScopeLabels = useMemo(
    () =>
      aiScopeShopIds
        .map((shopId) => shops.find((shop) => shop.id === shopId))
        .filter((shop): shop is NonNullable<typeof shop> => Boolean(shop))
        .map((shop) => `${shop.code} - ${shop.name}`),
    [aiScopeShopIds, shops]
  );
  const aiScopeSelectValue = useMemo(() => {
    const selectedIds = canUseAiMultiShop ? aiScopeShopIds : aiScopeShopIds.slice(0, 1);
    return selectedIds.map((shopId) => ({
      value: shopId,
      label: shopLabelById.get(shopId) ?? `SHOP ${shopId.slice(0, 8).toUpperCase()}`
    }));
  }, [aiScopeShopIds, canUseAiMultiShop, shopLabelById]);
  const aiScopeSummaryChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; tone: 'shop' | 'count' | 'date' }> = [];
    const visibleShops = aiScopeLabels.slice(0, 3);
    chips.push(...visibleShops.map((label) => ({ key: label, label, tone: 'shop' as const })));
    if (aiScopeLabels.length > visibleShops.length) {
      chips.push({ key: 'extra-shops', label: `+${aiScopeLabels.length - visibleShops.length} SHOPS`, tone: 'count' as const });
    }
    chips.push({
      key: 'date-range',
      label: `${aiFrom ? aiFrom.format('DD MMM') : 'ALL'} → ${aiTo ? aiTo.format('DD MMM') : 'TODAY'}`,
      tone: 'date' as const
    });
    return chips;
  }, [aiFrom, aiScopeLabels, aiTo]);
  const activeAiSessionSummary = useMemo(
    () => aiSessions.find((session) => session.id === aiSessionId) ?? null,
    [aiSessionId, aiSessions]
  );
  const isViewingArchivedAiSessions = aiSessionListMode === 'archived';
  const archivedAiSessionIsOpen = isViewingArchivedAiSessions && Boolean(aiSessionId);
  const searchableAiSessions = useMemo(
    () => sortAiSessions([...aiSessions, ...aiSessionSearchResults], 'active').filter(
      (session, index, allSessions) => allSessions.findIndex((entry) => entry.id === session.id) === index
    ),
    [aiSessionSearchResults, aiSessions]
  );
  const displayedAiSessions = useMemo(
    () => (aiSessionSearch.trim() ? searchableAiSessions : aiSessions),
    [aiSessionSearch, aiSessions, searchableAiSessions]
  );
  const displayedAiDailySessions = useMemo(
    () => dedupeAiSessionsByDay(displayedAiSessions, aiSessionListMode),
    [aiSessionListMode, displayedAiSessions]
  );
  const groupedAiDailySessions = useMemo(() => {
    const groups: Array<{
      key: 'TODAY' | 'YESTERDAY' | 'OLDER';
      label: string;
      sessions: AiAssistantSessionSummary[];
    }> = [
      { key: 'TODAY', label: 'Today', sessions: [] },
      { key: 'YESTERDAY', label: 'Yesterday', sessions: [] },
      { key: 'OLDER', label: 'Older', sessions: [] }
    ];

    displayedAiDailySessions.forEach((session) => {
      const dayGroup = getAiDayGroupLabel(getAiSessionDayKey(session));
      const targetGroup = groups.find((entry) => entry.key === dayGroup);
      targetGroup?.sessions.push(session);
    });

    return groups.filter((group) => group.sessions.length > 0);
  }, [displayedAiDailySessions]);
  const aiSessionScopeSummary = useMemo(
    () =>
      `${aiScopeShopIds.length} SHOP${aiScopeShopIds.length === 1 ? '' : 'S'} · ${aiFrom ? aiFrom.format('DD MMM YYYY') : 'ALL DATES'} → ${aiTo ? aiTo.format('DD MMM YYYY') : 'TODAY'}`,
    [aiFrom, aiScopeShopIds.length, aiTo]
  );
  const aiAssistantReports = useMemo(
    () =>
      aiMessages
        .filter((entry) => entry.role === 'assistant')
        .map((entry, index) => ({
          id: entry.id ?? `assistant-report-${index}`,
          content: entry.content,
          createdAt: entry.createdAt,
          title: buildAiReportTitle(entry.content, index),
          label: entry.createdAt
            ? `Report ${index + 1} · ${dayjs(entry.createdAt).format('DD MMM, hh:mm A')}`
            : `Report ${index + 1}`,
          preview: entry.content.split('\n').find((line) => line.trim())?.trim() ?? 'AI report'
        })),
    [aiMessages]
  );
  const selectedAiReport = useMemo(
    () =>
      aiAssistantReports.find((entry) => entry.id === aiSelectedReportMessageId) ??
      aiAssistantReports.at(-1) ??
      null,
    [aiAssistantReports, aiSelectedReportMessageId]
  );
  const selectedAiReportPrintTitle = useMemo(() => {
    if (!selectedAiReport) {
      return '';
    }
    return aiReportPrintTitles[selectedAiReport.id]?.trim() || selectedAiReport.title;
  }, [aiReportPrintTitles, selectedAiReport]);
  const allAnalyticsSelected = normalizedAnalyticsShopIds.length === shops.length;
  const analyticsScopeButtonWidth = Math.max(shopSelectorWidth + 120, 280);
  const transferAlertLabel =
    pendingTransferDemandCount > 0
      ? `${pendingTransferDemandCount} Demand${pendingTransferDemandCount === 1 ? '' : 's'} Waiting`
      : 'Transfers';
  const transferAlertTone = pendingTransferDemandCount > 0 ? 'app-shell-header__transfer-button--alert' : '';
  const approvalsAlertLabel =
    pendingApprovalCount > 0
      ? !isMobile
        ? `Approvals H${highPriorityApprovalCount} M${mediumPriorityApprovalCount}`
        : 'Approvals'
      : 'Approvals';
  const approvalsAlertTone =
    highPriorityApprovalCount > 0
      ? 'app-shell-header__approval-button--alert'
      : pendingApprovalCount > 0
        ? 'app-shell-header__approval-button--warning'
        : '';
  const reminderSummary = reminders?.summary ?? {
    total: 0,
    priorities: { high: 0, medium: 0, low: 0 },
    states: { OPEN: 0, SNOOZED: 0, DISMISSED: 0 },
    kinds: [] as Array<{ kind: DashboardReminderKind; count: number }>
  };
  const pendingReminderCount = reminderSummary.states.OPEN;
  const reminderAlertLabel =
    pendingReminderCount > 0
      ? isMobile
        ? 'Alerts'
        : `Alerts ${pendingReminderCount}`
      : 'Alerts';
  const reminderAlertTone =
    reminderSummary.priorities.high > 0
      ? 'app-shell-header__reminder-button--alert'
      : pendingReminderCount > 0
        ? 'app-shell-header__reminder-button--warning'
        : '';
  const filteredGlobalSearchResults = useMemo(
    () =>
      globalSearchKindFilter === 'ALL'
        ? globalSearchResults
        : globalSearchResults.filter((item) => item.kind === globalSearchKindFilter),
    [globalSearchKindFilter, globalSearchResults]
  );
  const displayedReminders =
    reminderStatusFilter === 'SNOOZED'
      ? reminders?.snoozedItems ?? []
      : reminderStatusFilter === 'DISMISSED'
        ? reminders?.dismissedItems ?? []
        : reminders?.items ?? [];
  const groupedGlobalSearchResults = useMemo(() => {
    const groups = new Map<GlobalSearchResultKind, GlobalSearchResultItem[]>();
    filteredGlobalSearchResults.forEach((item) => {
      const current = groups.get(item.kind) ?? [];
      current.push(item);
      groups.set(item.kind, current);
    });

    return Array.from(groups.entries()).map(([kind, items]) => ({
      kind,
      label: globalSearchKindLabel(kind),
      items
    }));
  }, [filteredGlobalSearchResults]);
  const trimmedGlobalSearchQuery = globalSearchQuery.trim();
  const canSaveGlobalSearchFilter = trimmedGlobalSearchQuery.length >= 2;

  const navigateWithinContext = (path: string) => {
    const targetNavItem =
      standardNavItems.find((item) => item.key === path) ??
      showroomNavItems.find((item) => item.key === path) ??
      standardNavItems.find((item) => item.modulePath === path.split('?')[0]) ??
      showroomNavItems.find((item) => item.modulePath === path.split('?')[0]);

    if (
      targetNavItem &&
      (!selectedShop ||
        !shopSupportsModulePath(selectedShop, targetNavItem.modulePath) ||
        !canAccessModule(targetNavItem.modulePath, user ?? null, selectedShop))
    ) {
      const fallbackShop = findAccessibleShopForModulePath(shops, targetNavItem.modulePath, user ?? null);
      if (fallbackShop && fallbackShop.id !== selectedShopId) {
        setSelectedShopId(fallbackShop.id);
      }
    } else if (isAnalyticsScopePage && singleAnalyticsShop && selectedShopId !== singleAnalyticsShop.id) {
      setSelectedShopId(singleAnalyticsShop.id);
    }
    setMenuOpen(false);
    navigate(path);
  };

  const openGlobalSearch = useCallback(() => {
    setGlobalSearchOpen(true);
  }, []);

  const closeGlobalSearch = useCallback(() => {
    setGlobalSearchOpen(false);
  }, []);

  const handleOpenGlobalSearchResult = useCallback(
    (item: GlobalSearchResultItem) => {
      if (item.shopId && shops.some((shop) => shop.id === item.shopId)) {
        setSelectedShopId(item.shopId);
        if (isSystemAdmin) {
          setAnalyticsShopIds([item.shopId]);
        }
      }
      setGlobalSearchOpen(false);
      navigate(item.openRoute);
    },
    [isSystemAdmin, navigate, setAnalyticsShopIds, setSelectedShopId, shops]
  );

  const applySavedGlobalSearchFilter = useCallback((filter: SavedGlobalSearchFilter) => {
    setGlobalSearchQuery(filter.query);
    setGlobalSearchKindFilter(filter.kind);
    setGlobalSearchScopeFilter(filter.scope);
    setGlobalSearchOpen(true);
  }, []);

  const saveCurrentGlobalSearchFilter = useCallback(() => {
    if (!canSaveGlobalSearchFilter) {
      return;
    }

    const nextFilter: SavedGlobalSearchFilter = {
      id: `${Date.now()}`,
      query: trimmedGlobalSearchQuery,
      kind: globalSearchKindFilter,
      scope: globalSearchScopeFilter,
      createdAt: new Date().toISOString()
    };

    setSavedGlobalSearchFilters((current) => {
      const withoutDuplicate = current.filter(
        (entry) =>
          !(
            entry.query.toLowerCase() === nextFilter.query.toLowerCase() &&
            entry.kind === nextFilter.kind &&
            entry.scope === nextFilter.scope
          )
      );
      return [nextFilter, ...withoutDuplicate].slice(0, 8);
    });
    message.success('Search filter saved');
  }, [canSaveGlobalSearchFilter, globalSearchKindFilter, globalSearchScopeFilter, trimmedGlobalSearchQuery]);

  const removeSavedGlobalSearchFilter = useCallback((filterId: string) => {
    setSavedGlobalSearchFilters((current) => current.filter((entry) => entry.id !== filterId));
  }, []);

  const loadReminders = useCallback(async () => {
    if (!user?.id) {
      setReminders(null);
      setRemindersFeedback(null);
      lastReminderCountRef.current = null;
      return;
    }

    setRemindersLoading(true);
    try {
      const response = await api.get<DashboardRemindersResponse>('/dashboard/reminders');
      const nextOpenCount = Number(response.data.summary.states.OPEN ?? 0);
      if (lastReminderCountRef.current !== null && nextOpenCount > lastReminderCountRef.current) {
        playNotificationTone('reminder');
      }
      lastReminderCountRef.current = nextOpenCount;
      setReminders(response.data);
      setRemindersFeedback(null);
    } catch (error) {
      lastReminderCountRef.current = null;
      setRemindersFeedback({
        type: 'error',
        message: getApiErrorMessage(error, 'Failed to load reminders')
      });
    } finally {
      setRemindersLoading(false);
    }
  }, [user?.id]);

  const openReminder = useCallback(
    (item: DashboardReminderItem) => {
      if (item.shopId && shops.some((shop) => shop.id === item.shopId)) {
        setSelectedShopId(item.shopId);
        if (isSystemAdmin) {
          setAnalyticsShopIds([item.shopId]);
        }
      }
      setReminderDrawerOpen(false);
      navigateWithinContext(item.openRoute);
    },
    [isSystemAdmin, navigateWithinContext, setAnalyticsShopIds, setSelectedShopId, shops]
  );

  const submitReminderSnooze = useCallback(async () => {
    if (!reminderSnoozeState || !reminderSnoozeUntil) {
      return;
    }
    if (!reminderSnoozeUntil.isAfter(dayjs())) {
      message.error('Choose a future time for snoozing this reminder.');
      return;
    }
    try {
      setReminderActionSubmittingId(reminderSnoozeState.id);
      await api.patch('/dashboard/reminders/snooze', {
        reminderKey: reminderSnoozeState.id,
        snoozedUntil: reminderSnoozeUntil.toISOString(),
        reason: reminderSnoozeReason.trim() || undefined
      });
      setRemindersFeedback({ type: 'success', message: `${reminderSnoozeState.title} snoozed successfully.` });
      setReminderSnoozeState(null);
      setReminderSnoozeReason('');
      setReminderSnoozeUntil(dayjs().add(4, 'hour'));
      await loadReminders();
    } catch (error) {
      setRemindersFeedback({
        type: 'error',
        message: getApiErrorMessage(error, 'Failed to snooze reminder')
      });
    } finally {
      setReminderActionSubmittingId(null);
    }
  }, [loadReminders, reminderSnoozeReason, reminderSnoozeState, reminderSnoozeUntil]);

  const submitReminderDismiss = useCallback(async () => {
    if (!reminderDismissState) {
      return;
    }
    try {
      setReminderActionSubmittingId(reminderDismissState.id);
      await api.patch('/dashboard/reminders/dismiss', {
        reminderKey: reminderDismissState.id,
        note: reminderDismissNote.trim() || undefined
      });
      setRemindersFeedback({ type: 'success', message: `${reminderDismissState.title} dismissed.` });
      setReminderDismissState(null);
      setReminderDismissNote('');
      await loadReminders();
    } catch (error) {
      setRemindersFeedback({
        type: 'error',
        message: getApiErrorMessage(error, 'Failed to dismiss reminder')
      });
    } finally {
      setReminderActionSubmittingId(null);
    }
  }, [loadReminders, reminderDismissNote, reminderDismissState]);

  const reopenReminder = useCallback(
    async (item: DashboardReminderItem) => {
      try {
        setReminderActionSubmittingId(item.id);
        await api.patch('/dashboard/reminders/reopen', {
          reminderKey: item.id
        });
        setRemindersFeedback({ type: 'success', message: `${item.title} moved back to the open reminders list.` });
        await loadReminders();
      } catch (error) {
        setRemindersFeedback({
          type: 'error',
          message: getApiErrorMessage(error, 'Failed to reopen reminder')
        });
      } finally {
        setReminderActionSubmittingId(null);
      }
    },
    [loadReminders]
  );

  const openUsernameModal = () => {
    usernameForm.setFieldsValue({ username: user?.username ?? '' });
    passwordForm.resetFields();
    setUsernameModalOpen(true);
  };

  const openTrialFeedbackModal = () => {
    trialFeedbackForm.setFieldsValue({
      type: 'GLITCH',
      severity: 'MEDIUM',
      title: '',
      description: ''
    });
    setTrialFeedbackOpen(true);
  };

  const submitTrialFeedback = async () => {
    try {
      const values = await trialFeedbackForm.validateFields();
      setTrialFeedbackSubmitting(true);
      await api.post('/feedback', {
        ...values,
        shopId: selectedShopId || undefined,
        pagePath: `${location.pathname}${location.search}`,
        pageUrl: typeof window === 'undefined' ? undefined : window.location.href,
        userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent
      });
      message.success('Feedback sent to admin review.');
      setTrialFeedbackOpen(false);
      trialFeedbackForm.resetFields();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to send feedback'));
    } finally {
      setTrialFeedbackSubmitting(false);
    }
  };

  const applyAnalyticsScope = (nextShopIds: string[]) => {
    const uniqueIds = Array.from(new Set(nextShopIds.filter(Boolean)));
    if (!uniqueIds.length) {
      return;
    }
    setAnalyticsShopIds(uniqueIds);
    if (uniqueIds.length === 1) {
      setSelectedShopId(uniqueIds[0]);
    }
  };

  const toggleAnalyticsShop = (shopId: string) => {
    if (normalizedAnalyticsShopIds.includes(shopId)) {
      const remainingIds = normalizedAnalyticsShopIds.filter((id) => id !== shopId);
      if (!remainingIds.length) {
        return;
      }
      applyAnalyticsScope(remainingIds);
      return;
    }

    applyAnalyticsScope([...normalizedAnalyticsShopIds, shopId]);
  };

  const resetAiAssistantState = useCallback(
    (preserveModels = false) => {
      setAiSessionListMode('active');
      setAiSessionId(undefined);
      setAiSessionName(buildDefaultAiSessionName());
      setAiSessions([]);
      setAiSessionSearch('');
      setAiSessionSearchResults([]);
      setAiMessages([]);
      setAiSelectedReportMessageId(undefined);
      setAiPrompt('');
      setAiScopeShopIds(defaultAiScopeShopIds);
      setAiFrom(dayjs().startOf('month'));
      setAiTo(dayjs());
      setAiContextOpen(false);
      setAiSessionsError(null);
      if (!preserveModels) {
        setAiModels([]);
        setAiModelId(undefined);
        setAiModelsError(null);
      }
    },
    [defaultAiScopeShopIds]
  );

  useEffect(() => {
    if (!user?.id) {
      aiStorageHydratedKeyRef.current = null;
      setAiStorageHydrated(false);
      setAiViewedAtMap({});
      return;
    }
    if (aiStorageHydratedKeyRef.current === user.id) {
      return;
    }
    const storedSelection = readStoredAiAssistantSelection(user.id);
    if (storedSelection?.listMode) {
      setAiSessionListMode(storedSelection.listMode);
    }
    if (storedSelection?.listMode === 'archived' && storedSelection.sessionId) {
      setAiSessionId(storedSelection.sessionId);
    }
    setAiViewedAtMap(readStoredAiAssistantViewed(user.id));
    aiStorageHydratedKeyRef.current = user.id;
    setAiStorageHydrated(true);
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !aiStorageHydrated || aiStorageHydratedKeyRef.current !== user.id) {
      return;
    }
    writeStoredAiAssistantSelection(user.id, {
      sessionId: aiSessionListMode === 'archived' ? aiSessionId : undefined,
      listMode: aiSessionListMode
    });
  }, [aiSessionId, aiSessionListMode, aiStorageHydrated, user?.id]);

  useEffect(() => {
    if (!user?.id || !aiStorageHydrated || aiStorageHydratedKeyRef.current !== user.id) {
      return;
    }
    writeStoredAiAssistantViewed(user.id, aiViewedAtMap);
  }, [aiStorageHydrated, aiViewedAtMap, user?.id]);

  const hydrateAiSession = useCallback(
    (session: AiAssistantSessionDetail) => {
      setAiSessionId(session.id);
      setAiSessionName(session.name);
      setAiModelId(session.modelConfigId ?? undefined);
      setAiMessages(
        session.messages.map((entry) => ({
          id: entry.id,
          role: entry.role,
          content: entry.content,
          createdAt: entry.createdAt
        }))
      );
      setAiPrompt((current) => (current || session.id === aiSessionId ? current : ''));
      setAiScopeShopIds((current) => {
        const nextShopIds = session.scope.shopIds.length ? session.scope.shopIds : defaultAiScopeShopIds;
        const normalizedShopIds = canUseAiMultiShop ? nextShopIds : nextShopIds.slice(0, 1);
        return sameStringArrayValues(current, normalizedShopIds) ? current : normalizedShopIds;
      });
      const nextFrom = session.scope.from ? dayjs(session.scope.from) : dayjs().startOf('month');
      const nextTo = session.scope.to ? dayjs(session.scope.to) : dayjs();
      setAiFrom((current) => (current?.isSame(nextFrom, 'day') ? current : nextFrom));
      setAiTo((current) => (current?.isSame(nextTo, 'day') ? current : nextTo));
    },
    [aiSessionId, canUseAiMultiShop, defaultAiScopeShopIds]
  );

  const upsertAiSessionSummary = useCallback((summary: AiAssistantSessionSummary) => {
    setAiSessions((current) =>
      sortAiSessions([...current.filter((entry) => entry.id !== summary.id), summary], aiSessionListMode)
    );
  }, [aiSessionListMode]);

  const loadAiSession = useCallback(
    async (sessionId: string) => {
      const response = await api.get<AiAssistantSessionDetail>(`/ai/operations-sessions/${encodeURIComponent(sessionId)}`);
      hydrateAiSession(response.data);
      upsertAiSessionSummary(response.data);
      setAiViewedAtMap((current) => ({
        ...current,
        [sessionId]: new Date().toISOString()
      }));
      setAiSessionsError(null);
      return response.data;
    },
    [hydrateAiSession, upsertAiSessionSummary]
  );

  const persistAiSessionMetadata = useCallback(
    async (sessionId: string) => {
      const trimmedName = aiSessionName.trim() || buildDefaultAiSessionName();
      const response = await api.patch<AiAssistantSessionDetail>(`/ai/operations-sessions/${encodeURIComponent(sessionId)}`, {
        name: trimmedName,
        modelConfigId: aiModelId ?? null,
        scope: {
          shopIds: aiScopeShopIds,
          from: aiFrom?.startOf('day').toISOString(),
          to: aiTo?.endOf('day').toISOString()
        }
      });
      hydrateAiSession(response.data);
      upsertAiSessionSummary(response.data);
      return response.data;
    },
    [aiFrom, aiModelId, aiScopeShopIds, aiSessionName, aiTo, hydrateAiSession, upsertAiSessionSummary]
  );

  const createAiSession = useCallback(
    async (nameOverride?: string) => {
      if (!aiScopeShopIds.length) {
        message.warning('Select at least one shop for the assistant scope.');
        return null;
      }

      const response = await api.post<AiAssistantSessionDetail>('/ai/operations-sessions', {
        name: (nameOverride ?? aiSessionName).trim() || buildDefaultAiSessionName(),
        modelConfigId: aiModelId,
        scope: {
          shopIds: aiScopeShopIds,
          from: aiFrom?.startOf('day').toISOString(),
          to: aiTo?.endOf('day').toISOString()
        }
      });
      hydrateAiSession(response.data);
      upsertAiSessionSummary(response.data);
      return response.data;
    },
    [aiFrom, aiModelId, aiScopeShopIds, aiSessionName, aiTo, hydrateAiSession, upsertAiSessionSummary]
  );

  const refreshAiSessions = useCallback(
    async (preferredSessionId?: string, modeOverride?: 'active' | 'archived') => {
      const listMode = modeOverride ?? aiSessionListMode;
      setAiSessionsLoading(true);
      try {
        const response = await api.get<AiAssistantSessionSummary[]>('/ai/operations-sessions', {
          params: listMode === 'archived' ? { archived: true } : undefined
        });
        const sortedSessions = sortAiSessions(response.data, listMode);
        setAiSessions(sortedSessions);
        setAiSessionsError(null);

        const storedSelection = readStoredAiAssistantSelection(user?.id);
        const todayDayKey = getTodayAiSessionDayKey();
        const todaySessionId =
          listMode === 'active'
            ? sortAiSessions(response.data, 'active').find((entry) => getAiSessionDayKey(entry) === todayDayKey)?.id
            : undefined;
        const currentTodaySessionId =
          listMode === 'active'
            ? response.data.find((entry) => entry.id === aiSessionId && getAiSessionDayKey(entry) === todayDayKey)?.id
            : undefined;

        const directPriorityIds = Array.from(
          new Set(
            (
              listMode === 'active'
                ? [preferredSessionId, todaySessionId, currentTodaySessionId]
                : [preferredSessionId, storedSelection?.sessionId, aiSessionId]
            ).filter((value): value is string => Boolean(value))
          )
        );

        let targetSessionId: string | undefined;

        for (const candidateId of directPriorityIds) {
          try {
            await loadAiSession(candidateId);
            targetSessionId = candidateId;
            break;
          } catch {
            // If a stored session is gone, keep walking the visible list.
          }
        }

        if (!targetSessionId && listMode === 'active' && !todaySessionId && aiScopeShopIds.length) {
          const createdSession = await createAiSession(buildDefaultAiSessionName('DAILY OPERATIONS', dayjs(todayDayKey)));
          if (createdSession) {
            targetSessionId = createdSession.id;
          }
        }

        if (!targetSessionId) {
          targetSessionId = listMode === 'archived' ? sortedSessions[0]?.id : todaySessionId;
        }

        if (targetSessionId) {
          if (targetSessionId !== aiSessionId) {
            await loadAiSession(targetSessionId);
          }
        } else {
          setAiSessionId(undefined);
          setAiSessionName(buildDefaultAiSessionName());
          setAiMessages([]);
          setAiSelectedReportMessageId(undefined);
          setAiPrompt('');
          setAiScopeShopIds(defaultAiScopeShopIds);
          setAiFrom(dayjs().startOf('month'));
          setAiTo(dayjs());
        }
      } catch (error) {
        setAiSessions([]);
        setAiSessionsError(
          getApiErrorMessage(error, listMode === 'archived' ? 'Failed to load archived AI chats' : 'Failed to load saved AI chats')
        );
      } finally {
        setAiSessionsLoading(false);
      }
    },
    [aiScopeShopIds.length, aiSessionId, aiSessionListMode, createAiSession, defaultAiScopeShopIds, loadAiSession, user?.id]
  );

  const resetAiRecordingState = useCallback(() => {
    if (aiRecordingTimerRef.current) {
      window.clearInterval(aiRecordingTimerRef.current);
      aiRecordingTimerRef.current = null;
    }
    aiRecorderRef.current = null;
    if (aiRecorderStreamRef.current) {
      aiRecorderStreamRef.current.getTracks().forEach((track) => track.stop());
      aiRecorderStreamRef.current = null;
    }
    aiRecordingChunksRef.current = [];
    setAiRecording(false);
    setAiRecordingSeconds(0);
  }, []);

  const transcribeAiRecording = useCallback(
    async (blob: Blob) => {
      setAiTranscribing(true);
      try {
        const audioBase64 = await blobToBase64(blob);
        const response = await api.post<AiTranscriptionResponse>('/ai/transcribe', {
          modelConfigId: aiModelId,
          audioBase64,
          mimeType: blob.type || 'audio/webm',
          fileName: blob.type.includes('mp4') ? 'assistant-note.mp4' : 'assistant-note.webm'
        });
        setAiPrompt((current) => {
          const transcript = response.data.text.trim();
          if (!current.trim()) {
            return transcript;
          }
          return `${current.trimEnd()}\n${transcript}`;
        });
        message.success('Voice note transcribed.');
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Microphone transcription failed'));
      } finally {
        setAiTranscribing(false);
      }
    },
    [aiModelId]
  );

  const handleStartAiRecording = useCallback(async () => {
    if (aiRecording || aiTranscribing) {
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      message.error('This browser does not support microphone recording for the assistant.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      aiRecorderStreamRef.current = stream;
      aiRecorderRef.current = recorder;
      aiRecordingChunksRef.current = [];
      setAiRecording(true);
      setAiRecordingSeconds(0);

      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) {
          aiRecordingChunksRef.current.push(event.data);
        }
      });
      recorder.addEventListener('stop', () => {
        const chunks = [...aiRecordingChunksRef.current];
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
        resetAiRecordingState();
        if (blob.size > 0) {
          void transcribeAiRecording(blob);
        }
      });

      aiRecordingTimerRef.current = window.setInterval(() => {
        setAiRecordingSeconds((current) => current + 1);
      }, 1000);

      recorder.start();
    } catch (error) {
      resetAiRecordingState();
      message.error(getApiErrorMessage(error, 'Microphone access was not granted'));
    }
  }, [aiRecording, aiTranscribing, resetAiRecordingState, transcribeAiRecording]);

  const handleStopAiRecording = useCallback(() => {
    const recorder = aiRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      resetAiRecordingState();
      return;
    }
    recorder.stop();
  }, [resetAiRecordingState]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsPageVisible(document.visibilityState !== 'hidden');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') {
        return;
      }
      const target = event.target as HTMLElement | null;
      const isTypingTarget =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.closest('[contenteditable="true"]'));
      if (isTypingTarget) {
        return;
      }
      event.preventDefault();
      setGlobalSearchOpen(true);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    setAnalyticsScopeOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!user?.id) {
      setSavedGlobalSearchFilters([]);
      return;
    }
    setSavedGlobalSearchFilters(readStoredGlobalSearchFilters(user.id));
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      return;
    }
    writeStoredGlobalSearchFilters(user.id, savedGlobalSearchFilters);
  }, [savedGlobalSearchFilters, user?.id]);

  useEffect(() => {
    if (!globalSearchOpen) {
      setGlobalSearchLoading(false);
      setGlobalSearchError(null);
      return;
    }

    const trimmedQuery = globalSearchQuery.trim();
    if (trimmedQuery.length < 2) {
      setGlobalSearchResults([]);
      setGlobalSearchError(null);
      setGlobalSearchLoading(false);
      return;
    }

    let cancelled = false;
    setGlobalSearchLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const response = await api.get<GlobalSearchResponse>('/search/global', {
          params: {
            q: trimmedQuery,
            shopId: globalSearchScopeFilter === 'current-shop' ? selectedShopId || undefined : undefined,
            limit: 5
          }
        });
        if (cancelled) {
          return;
        }
        setGlobalSearchResults(response.data.items ?? []);
        setGlobalSearchError(null);
      } catch (error) {
        if (cancelled) {
          return;
        }
        setGlobalSearchResults([]);
        setGlobalSearchError(getApiErrorMessage(error, 'Failed to search right now'));
      } finally {
        if (!cancelled) {
          setGlobalSearchLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [globalSearchOpen, globalSearchQuery, globalSearchScopeFilter, selectedShopId]);

  useEffect(() => {
    if (!singleAnalyticsShop || singleAnalyticsShop.id === selectedShopId) {
      return;
    }
    setSelectedShopId(singleAnalyticsShop.id);
  }, [selectedShopId, setSelectedShopId, singleAnalyticsShop]);

  useEffect(() => {
    const updateHeaderHeight = () => {
      if (!headerRef.current) {
        return;
      }
      const nextHeight = Math.ceil(headerRef.current.getBoundingClientRect().height);
      setHeaderHeight((prev) => (prev !== nextHeight ? nextHeight : prev));
    };

    updateHeaderHeight();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            updateHeaderHeight();
          })
        : null;

    if (headerRef.current && resizeObserver) {
      resizeObserver.observe(headerRef.current);
    }

    window.addEventListener('resize', updateHeaderHeight);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateHeaderHeight);
    };
  }, [headerShopLabel, isMobile, isTablet, roleLabel, selectedShopId]);

  useEffect(() => {
    if (!canAccessTransfers || !workingShopId || !isPageVisible) {
      setPendingTransferDemandCount(0);
      lastTransferCountRef.current = null;
      return;
    }

    let cancelled = false;
    lastTransferCountRef.current = null;

    const loadTransferAttention = async () => {
      try {
        const response = await api.get<HeaderTransferRequest[]>('/transfers/requests', {
          params: { shopId: workingShopId }
        });
        if (cancelled) {
          return;
        }
        const incomingCount = response.data.filter(
          (row) => row.toShopId === workingShopId && row.status === 'REQUESTED'
        ).length;
        if (lastTransferCountRef.current !== null && incomingCount > lastTransferCountRef.current) {
          playNotificationTone('transfer');
        }
        lastTransferCountRef.current = incomingCount;
        setPendingTransferDemandCount(incomingCount);
      } catch {
        if (!cancelled) {
          lastTransferCountRef.current = null;
          setPendingTransferDemandCount(0);
        }
      }
    };

    void loadTransferAttention();
    const intervalId = window.setInterval(() => {
      void loadTransferAttention();
    }, APP_SHELL_TRANSFER_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [canAccessTransfers, isPageVisible, workingShopId]);

  useEffect(() => {
    if (!canViewApprovalsInbox) {
      setPendingApprovalCount(0);
      setHighPriorityApprovalCount(0);
      setMediumPriorityApprovalCount(0);
      lastApprovalCountRef.current = null;
      return;
    }

    if (!isPageVisible) {
      return;
    }

    let cancelled = false;
    lastApprovalCountRef.current = null;

    const loadApprovalsAttention = async () => {
      try {
        const response = await api.get<HeaderApprovalsResponse>('/dashboard/approvals');
        if (cancelled) {
          return;
        }
        const totalApprovals = Number(response.data.summary.total ?? 0);
        if (lastApprovalCountRef.current !== null && totalApprovals > lastApprovalCountRef.current) {
          playNotificationTone('approval');
        }
        lastApprovalCountRef.current = totalApprovals;
        setPendingApprovalCount(totalApprovals);
        setHighPriorityApprovalCount(Number(response.data.summary.priorities.high ?? 0));
        setMediumPriorityApprovalCount(Number(response.data.summary.priorities.medium ?? 0));
      } catch {
        if (!cancelled) {
          lastApprovalCountRef.current = null;
          setPendingApprovalCount(0);
          setHighPriorityApprovalCount(0);
          setMediumPriorityApprovalCount(0);
        }
      }
    };

    void loadApprovalsAttention();
    const intervalId = window.setInterval(() => {
      void loadApprovalsAttention();
    }, APP_SHELL_APPROVAL_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [canViewApprovalsInbox, isPageVisible, selectedShopId, user?.id]);

  useEffect(() => {
    if (!user?.id || !isPageVisible) {
      if (!user?.id) {
        setReminders(null);
        setRemindersFeedback(null);
      }
      lastReminderCountRef.current = null;
      return;
    }

    let cancelled = false;

    const run = async () => {
      if (cancelled) {
        return;
      }
      await loadReminders();
    };

    void run();
    const intervalId = window.setInterval(() => {
      void run();
    }, APP_SHELL_REMINDER_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isPageVisible, loadReminders, user?.id]);

  useEffect(() => {
    if (!canUseAiAssistant) {
      setAiDrawerOpen(false);
      resetAiAssistantState();
      return;
    }

    setAiScopeShopIds((current) => {
      const validShopIds = new Set(shops.map((shop) => shop.id));
      const validCurrent = current.filter((shopId) => validShopIds.has(shopId));
      const normalizedCurrent = canUseAiMultiShop ? validCurrent : validCurrent.slice(0, 1);
      const normalizedDefault = canUseAiMultiShop ? defaultAiScopeShopIds : defaultAiScopeShopIds.slice(0, 1);
      const pickNextScope = (nextScope: string[]) => (sameStringArrayValues(current, nextScope) ? current : nextScope);

      if (aiSessionId) {
        return pickNextScope(normalizedCurrent.length ? normalizedCurrent : normalizedDefault);
      }

      if (!canUseAiMultiShop || !aiDrawerOpen) {
        return pickNextScope(normalizedDefault);
      }

      return pickNextScope(normalizedCurrent.length ? normalizedCurrent : normalizedDefault);
    });
  }, [aiDrawerOpen, aiSessionId, canUseAiAssistant, canUseAiMultiShop, defaultAiScopeShopIds, resetAiAssistantState, shops]);

  useEffect(() => {
    if (!canUseAiAssistant) {
      return;
    }

    let cancelled = false;

    const loadAiModels = async () => {
      try {
        const response = await api.get<AiModelOption[]>('/ai/models');
        if (cancelled) {
          return;
        }
        setAiModels(response.data);
        setAiModelId((current) => current && response.data.some((model) => model.id === current)
          ? current
          : response.data[0]?.id);
        setAiModelsError(null);
      } catch (error) {
        if (cancelled) {
          return;
        }
        setAiModels([]);
        setAiModelId(undefined);
        setAiModelsError(getApiErrorMessage(error, 'Failed to load AI models'));
      }
    };

    void loadAiModels();

    return () => {
      cancelled = true;
    };
  }, [canUseAiAssistant]);

  useEffect(() => {
    if (!user?.id || shops.length > 0 || (!aiDrawerOpen && !isAnalyticsScopePage)) {
      return;
    }

    void reloadShops().catch(() => {});
  }, [aiDrawerOpen, isAnalyticsScopePage, reloadShops, shops.length, user?.id]);

  useEffect(() => {
    if (!canUseAiAssistant || !aiDrawerOpen) {
      return;
    }

    void refreshAiSessions(undefined, aiSessionListMode);
  }, [aiDrawerOpen, aiSessionListMode, canUseAiAssistant, refreshAiSessions]);

  useEffect(() => {
    if (!canUseAiAssistant || !aiDrawerOpen) {
      setAiSessionSearchResults([]);
      setAiSessionSearchLoading(false);
      return;
    }

    const normalizedQuery = aiSessionSearch.trim();
    if (!normalizedQuery) {
      setAiSessionSearchResults([]);
      setAiSessionSearchLoading(false);
      return;
    }

    let cancelled = false;
    setAiSessionSearchLoading(true);

    const timeoutId = window.setTimeout(() => {
      void api
        .get<AiAssistantSessionSummary[]>('/ai/operations-sessions', {
          params: {
            q: normalizedQuery,
            includeArchived: true
          }
        })
        .then((response) => {
          if (cancelled) {
            return;
          }

          setAiSessionSearchResults(sortAiSessions(response.data, 'active'));
          setAiSessionsError(null);
        })
        .catch((error) => {
          if (cancelled) {
            return;
          }
          setAiSessionSearchResults([]);
          setAiSessionsError(getApiErrorMessage(error, 'Failed to search saved AI chats'));
        })
        .finally(() => {
          if (!cancelled) {
            setAiSessionSearchLoading(false);
          }
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [aiDrawerOpen, aiSessionSearch, canUseAiAssistant]);

  useEffect(() => {
    if (!aiMessagesRef.current) {
      return;
    }
    aiMessagesRef.current.scrollTop = aiMessagesRef.current.scrollHeight;
  }, [aiMessages]);

  useEffect(() => () => {
    resetAiRecordingState();
  }, [resetAiRecordingState]);

  useEffect(() => {
    if (!aiDrawerOpen && aiRecording) {
      handleStopAiRecording();
    }
  }, [aiDrawerOpen, aiRecording, handleStopAiRecording]);

  useEffect(() => {
    if (!aiMessagesRef.current || !selectedAiReport?.id) {
      return;
    }

    const reportElement = aiMessagesRef.current.querySelector<HTMLElement>(`[data-ai-report-id="${selectedAiReport.id}"]`);
    if (!reportElement) {
      return;
    }

    window.requestAnimationFrame(() => {
      reportElement.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
        inline: 'nearest'
      });
    });
  }, [selectedAiReport?.id]);

  useEffect(() => {
    if (!aiAssistantReports.length) {
      setAiSelectedReportMessageId(undefined);
      return;
    }

    setAiSelectedReportMessageId((current) =>
      current && aiAssistantReports.some((entry) => entry.id === current) ? current : aiAssistantReports.at(-1)?.id
    );
  }, [aiAssistantReports]);

  const selectedAiModel = useMemo(
    () => aiModels.find((model) => model.id === aiModelId) ?? aiModels.find((model) => model.isDefault) ?? aiModels[0] ?? null,
    [aiModelId, aiModels]
  );

  const aiAssistantBranding = useMemo(() => {
    if (aiScopeShopIds.length === 1) {
      const onlyShop = shops.find((shop) => shop.id === aiScopeShopIds[0]) ?? null;
      if (onlyShop) {
        return {
          eyebrow: 'AI Operations Assistant',
          badge: onlyShop.code,
          brandTitle: onlyShop.receiptHeaderTitle?.trim() || onlyShop.name,
          brandSubtitle: onlyShop.receiptHeaderSubtitle?.trim() || `${onlyShop.code} - ${onlyShop.name}`,
          logoDataUrl: onlyShop.printLogoDataUrl?.trim() || null
        };
      }
    }

    return {
      eyebrow: 'AI Operations Assistant',
      badge: `${aiScopeShopIds.length || 0} SHOPS`,
      brandTitle: 'MULTI SHOP OPERATIONS',
      brandSubtitle: aiScopeLabels.join(' • ') || 'No shops selected',
      logoDataUrl: null
    };
  }, [aiScopeLabels, aiScopeShopIds.length, aiScopeShopIds, shops]);

  const selectedAiReportPrompt = useMemo(() => {
    if (!selectedAiReport) {
      return null;
    }

    const selectedReportIndex = aiMessages.findIndex((entry) => (entry.id ?? '') === selectedAiReport.id);
    if (selectedReportIndex < 0) {
      return null;
    }

    for (let index = selectedReportIndex - 1; index >= 0; index -= 1) {
      if (aiMessages[index]?.role === 'user') {
        return aiMessages[index];
      }
    }

    return null;
  }, [aiMessages, selectedAiReport]);

  const aiReportOptions = useMemo(
    () =>
      aiAssistantReports.map((report) => ({
        value: report.id,
        label: `${report.title} · ${report.label}`
      })),
    [aiAssistantReports]
  );

  const printSelectedAiReport = (autoPrint = true) => {
    if (!selectedAiReport) {
      message.warning('Ask the assistant first so there is something to print.');
      return;
    }

    const printableTitle = selectedAiReportPrintTitle || selectedAiReport.title;
    const printableSections = parseAppShellAiPrintableSections(selectedAiReport.content).filter((section) =>
      shouldPrintAppShellAiSection(section, canUseAiDetailedPrint)
    );
    const summaryItems = [
      { label: 'Daily Chat', value: aiSessionName || buildDefaultAiSessionName() },
      {
        label: 'Assistant',
        value: selectedAiModel ? `${selectedAiModel.name} · ${selectedAiModel.provider}` : 'Configured AI model'
      },
      { label: 'Shops in Scope', value: String(aiScopeShopIds.length) },
      {
        label: 'Range',
        value: `${aiFrom ? aiFrom.format('DD MMM YYYY') : 'All Dates'} → ${aiTo ? aiTo.format('DD MMM YYYY') : 'Today'}`
      }
    ];
    const contextRows = [
      { label: 'Prompt', value: selectedAiReportPrompt?.content || 'No prompt recorded.' },
      { label: 'Scope', value: aiScopeLabels.join(' • ') || 'No shops selected' },
      {
        label: 'Generated',
        value: selectedAiReport.createdAt ? dayjs(selectedAiReport.createdAt).format('DD MMM YYYY, hh:mm A') : 'Current report'
      },
      { label: 'Reports In Chat', value: String(aiAssistantReports.length) }
    ];
    const bodyHtml = `
      <section class="ai-print-header">
        <div class="ai-print-header__topline">
          <div class="ai-print-eyebrow">${escapeAiPrintHtml(aiAssistantBranding.eyebrow)}</div>
          <div class="ai-print-badge">${escapeAiPrintHtml(aiAssistantBranding.badge)}</div>
        </div>
        ${
          aiAssistantBranding.logoDataUrl
            ? `<div class="ai-print-header__logo-wrap"><img class="ai-print-header__logo" src="${aiAssistantBranding.logoDataUrl}" alt="Shop logo" /></div>`
            : ''
        }
        <div class="ai-print-header__brand">${escapeAiPrintHtml(aiAssistantBranding.brandTitle)}</div>
        <div class="ai-print-header__report-type">Executive Management Report</div>
        <h1>${escapeAiPrintHtml(printableTitle)}</h1>
        <p>${escapeAiPrintHtml(aiAssistantBranding.brandSubtitle)}</p>
      </section>
      <section class="ai-print-summary-grid">
        ${summaryItems
          .map(
            (item) => `
              <article class="ai-print-summary-card">
                <span>${escapeAiPrintHtml(item.label)}</span>
                <strong>${formatAiPrintInlineHtml(item.value)}</strong>
              </article>
            `
          )
          .join('')}
      </section>
      ${
        canUseAiDetailedPrint
          ? `
            <section class="ai-print-setup">
              ${contextRows
                .map(
                  (item) => `
                    <div class="ai-print-setup-row">
                      <span>${escapeAiPrintHtml(item.label)}</span>
                      <strong>${formatAiPrintInlineHtml(item.value)}</strong>
                    </div>
                  `
                )
                .join('')}
            </section>
          `
          : ''
      }
      ${printableSections
        .map(
          (section) => `
            <section class="ai-print-panel ai-print-analysis-panel">
              <div class="ai-print-section-title">${escapeAiPrintHtml(section.title)}</div>
              <div class="ai-print-analysis-body">
                ${section.blocks
                  .map((block) =>
                    block.kind === 'paragraph'
                      ? `<p>${formatAiPrintInlineHtml(block.text)}</p>`
                      : block.kind === 'list'
                        ? `
                        <ul>
                          ${block.items.map((item) => `<li>${formatAiPrintInlineHtml(item)}</li>`).join('')}
                        </ul>
                      `
                        : `
                        <div class="ai-print-table-wrap">
                          <table class="ai-print-table">
                            <thead>
                              <tr>${block.headers.map((header) => `<th data-numeric="${isLikelyNumericPrintValue(header)}">${formatAiPrintInlineHtml(header)}</th>`).join('')}</tr>
                            </thead>
                            <tbody>
                              ${block.rows
                                .map(
                                  (row) => `
                                    <tr>${row.map((cell) => `<td data-numeric="${isLikelyNumericPrintValue(cell)}">${formatAiPrintInlineHtml(cell)}</td>`).join('')}</tr>
                                  `
                                )
                                .join('')}
                            </tbody>
                          </table>
                        </div>
                      `
                  )
                  .join('')}
              </div>
            </section>
          `
        )
        .join('')}
      <section class="ai-print-footer-note">
        Printed on ${escapeAiPrintHtml(dayjs().format('DD MMM YYYY, hh:mm A'))}
      </section>
    `;

    openPrintHtmlDocument({
      title: `${printableTitle} · AI Assistant Operations Report`,
      bodyHtml,
      autoPrint,
      extraStyles: `
        body { font-size: 12px; background: #ffffff; color: #1f2937; }
        .print-page { gap: 10px; }
        .ai-print-header {
          padding: 0 0 12px;
          border-bottom: 2px solid #0f766e;
        }
        .ai-print-header__topline {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 8px;
        }
        .ai-print-eyebrow {
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          color: #0f766e;
        }
        .ai-print-badge {
          padding: 5px 10px;
          border-radius: 999px;
          background: #ecfdf5;
          border: 1px solid #99f6e4;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.08em;
          color: #115e59;
        }
        .ai-print-header__brand {
          margin-bottom: 4px;
          color: #0f172a;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.12em;
          text-transform: uppercase;
        }
        .ai-print-header__logo-wrap {
          margin-bottom: 10px;
        }
        .ai-print-header__logo {
          max-height: 58px;
          max-width: 190px;
          object-fit: contain;
          display: block;
        }
        .ai-print-header__report-type {
          margin-bottom: 6px;
          color: #0f766e;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.1em;
          text-transform: uppercase;
        }
        .ai-print-header h1 {
          margin: 0;
          font-size: 24px;
          line-height: 1.15;
          color: #0f172a;
        }
        .ai-print-header p {
          margin: 6px 0 0;
          color: #475569;
          font-size: 12px;
          line-height: 1.5;
        }
        .ai-print-summary-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 8px;
        }
        .ai-print-summary-card {
          padding: 10px 12px;
          border: 1px solid #dbe5e1;
          border-radius: 10px;
          background: #ffffff;
        }
        .ai-print-summary-card span {
          display: block;
          color: #64748b;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
        }
        .ai-print-summary-card strong {
          display: block;
          margin-top: 4px;
          color: #0f172a;
          font-size: 15px;
          line-height: 1.2;
        }
        .ai-print-setup {
          display: grid;
          gap: 0;
          border: 1px solid #dbe5e1;
          border-radius: 12px;
          background: #f8fafc;
          overflow: hidden;
        }
        .ai-print-setup-row {
          display: grid;
          grid-template-columns: 110px minmax(0, 1fr);
          gap: 12px;
          padding: 10px 12px;
          border-bottom: 1px solid #e2e8f0;
        }
        .ai-print-setup-row:last-child {
          border-bottom: 0;
        }
        .ai-print-setup-row span {
          color: #64748b;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
        }
        .ai-print-setup-row strong {
          color: #0f172a;
          font-size: 12px;
          line-height: 1.55;
        }
        .ai-print-panel {
          padding: 12px 14px;
          border: 1px solid #dbe5e1;
          border-radius: 12px;
          background: #fff;
        }
        .ai-print-section-title {
          margin-bottom: 8px;
          color: #0d675b;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 0.12em;
          text-transform: uppercase;
        }
        .ai-print-analysis-panel {
          page-break-inside: avoid;
        }
        .ai-print-analysis-body p {
          margin: 0 0 8px;
          line-height: 1.65;
        }
        .ai-print-analysis-body p:last-child { margin-bottom: 0; }
        .ai-print-analysis-body ul {
          margin: 0;
          padding-left: 18px;
        }
        .ai-print-analysis-body li {
          margin: 0 0 6px;
          line-height: 1.6;
        }
        .ai-print-analysis-body li:last-child {
          margin-bottom: 0;
        }
        .ai-print-table-wrap {
          margin-top: 8px;
          overflow: hidden;
          border: 1px solid #dbe5e1;
          border-radius: 10px;
        }
        .ai-print-table {
          width: 100%;
          border-collapse: collapse;
          table-layout: fixed;
          font-size: 10px;
        }
        .ai-print-table thead th {
          padding: 8px 9px;
          background: #f0fdfa;
          color: #115e59;
          border-bottom: 1px solid #cfe8e2;
          text-align: left;
          vertical-align: top;
        }
        .ai-print-table tbody td {
          padding: 8px 9px;
          border-top: 1px solid #e5ece9;
          color: #1f2937;
          vertical-align: top;
          word-break: break-word;
        }
        .ai-print-table td[data-numeric="true"],
        .ai-print-table th[data-numeric="true"] {
          text-align: right;
        }
        .ai-print-table tbody tr:nth-child(even) td {
          background: #fafcfb;
        }
        .ai-print-footer-note {
          text-align: right;
          color: #64748b;
          font-size: 11px;
        }
        code {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11px;
          padding: 1px 4px;
          border-radius: 6px;
          background: #f3f4f6;
        }
        @media print {
          .ai-print-summary-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
        @page { size: A4; margin: 10mm; }
      `
    });
  };

  const handleAiSessionSelect = async (nextSessionId: string) => {
    try {
      const selectedSession = searchableAiSessions.find((session) => session.id === nextSessionId) ?? null;
      setAiSessionListMode(selectedSession?.archivedAt ? 'archived' : 'active');
      await loadAiSession(nextSessionId);
      setAiSessionSearch('');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to open saved AI chat'));
    }
  };

  const handleOpenTodayAiSession = useCallback(async () => {
    try {
      setAiSessionListMode('active');
      setAiSessionSearch('');
      const todaySession = sortAiSessions(aiSessions, 'active').find(
        (entry) => !entry.archivedAt && getAiSessionDayKey(entry) === dayjs().format('YYYY-MM-DD')
      );

      if (todaySession) {
        await loadAiSession(todaySession.id);
        return todaySession;
      }

      return await createAiSession(buildDefaultAiSessionName());
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to open today’s AI chat'));
      return null;
    }
  }, [aiSessions, createAiSession, loadAiSession]);

  const openWritableAiAssistant = () => {
    setAiSessionListMode('active');
    setAiSessionSearch('');
    setAiDrawerOpen(true);
  };

  useEffect(() => {
    if (!canUseAiAssistant || !aiDrawerOpen || aiSessionListMode !== 'active') {
      return;
    }

    const now = dayjs();
    const msUntilNextDay = now.endOf('day').add(1, 'second').diff(now);
    const timeoutId = window.setTimeout(() => {
      void handleOpenTodayAiSession();
    }, Math.max(msUntilNextDay, 1000));

    return () => window.clearTimeout(timeoutId);
  }, [aiDrawerOpen, aiSessionListMode, canUseAiAssistant, handleOpenTodayAiSession]);

  const handleToggleAiSessionPin = async () => {
    if (!aiSessionId || !activeAiSessionSummary) {
      return;
    }
    try {
      await persistAiSessionMetadata(aiSessionId);
      const response = await api.patch<AiAssistantSessionDetail>(`/ai/operations-sessions/${encodeURIComponent(aiSessionId)}`, {
        isPinned: !activeAiSessionSummary.isPinned
      });
      hydrateAiSession(response.data);
      upsertAiSessionSummary(response.data);
      message.success(response.data.isPinned ? 'Chat pinned to the top.' : 'Chat unpinned.');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to update pin status'));
    }
  };

  const handleArchiveAiSession = () => {
    if (!aiSessionId) {
      return;
    }
    Modal.confirm({
      title: 'Archive saved chat?',
      content: 'This will remove the chat from the active list but keep its recorded history in the database.',
      okText: 'Archive',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.post(`/ai/operations-sessions/${encodeURIComponent(aiSessionId)}/archive`);
          message.success('Chat archived.');
          await refreshAiSessions(undefined, 'active');
        } catch (error) {
          message.error(getApiErrorMessage(error, 'Failed to archive chat'));
          throw error;
        }
      }
    });
  };

  const handleRestoreAiSession = async () => {
    if (!aiSessionId) {
      return;
    }

    try {
      const response = await api.post<AiAssistantSessionDetail>(`/ai/operations-sessions/${encodeURIComponent(aiSessionId)}/restore`);
      message.success('Chat restored to the active list.');
      setAiSessionListMode('active');
      await refreshAiSessions(response.data.id, 'active');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to restore chat'));
    }
  };

  const handleDeleteAiSession = () => {
    if (!aiSessionId) {
      return;
    }
    Modal.confirm({
      title: 'Delete saved chat permanently?',
      content: 'This removes the chat and all its messages permanently. Use archive if you only want it out of the active list.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.delete(`/ai/operations-sessions/${encodeURIComponent(aiSessionId)}`);
          message.success('Chat deleted.');
          await refreshAiSessions(undefined, aiSessionListMode);
        } catch (error) {
          message.error(getApiErrorMessage(error, 'Failed to delete chat'));
          throw error;
        }
      }
    });
  };

  const aiPrintMenu = {
    items: [
      { key: 'print', label: 'Print Selected Report', disabled: !selectedAiReport },
      { key: 'pdf', label: 'Open Selected Report A4 / PDF', disabled: !selectedAiReport }
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'print') {
        printSelectedAiReport(true);
        return;
      }
      if (key === 'pdf') {
        printSelectedAiReport(false);
      }
    }
  };

  const aiSessionActionMenu = {
    items: isViewingArchivedAiSessions
      ? [
          { key: 'restore', label: 'Restore Chat', disabled: !aiSessionId || aiLoading || aiSessionsLoading },
          { key: 'delete', label: 'Delete Chat', danger: true, disabled: !aiSessionId || aiLoading || aiSessionsLoading }
        ]
      : [
          {
            key: 'pin',
            label: activeAiSessionSummary?.isPinned ? 'Unpin Chat' : 'Pin Chat',
            disabled: !aiSessionId || aiLoading || aiSessionsLoading
          },
          { key: 'archive', label: 'Archive Chat', disabled: !aiSessionId || aiLoading || aiSessionsLoading },
          { key: 'delete', label: 'Delete Chat', danger: true, disabled: !aiSessionId || aiLoading || aiSessionsLoading }
        ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'pin') {
        void handleToggleAiSessionPin();
        return;
      }
      if (key === 'archive') {
        handleArchiveAiSession();
        return;
      }
      if (key === 'restore') {
        void handleRestoreAiSession();
        return;
      }
      if (key === 'delete') {
        handleDeleteAiSession();
      }
    }
  };

  const askOperationsAssistant = async (promptOverride?: string) => {
    const prompt = (promptOverride ?? aiPrompt).trim();
    if (!prompt) {
      message.warning('Write a question for the assistant first.');
      return;
    }
    if (!aiModels.length || !aiModelId) {
      message.warning('Configure an active AI model in Settings first.');
      return;
    }
    if (!aiScopeShopIds.length) {
      message.warning('Select at least one shop for the assistant scope.');
      return;
    }

    let currentSessionId = aiSessionId;
    try {
      if (!currentSessionId) {
        const todaySession = await handleOpenTodayAiSession();
        currentSessionId = todaySession?.id;
      } else {
        await persistAiSessionMetadata(currentSessionId);
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to prepare the saved AI chat'));
      return;
    }

    if (!currentSessionId) {
      message.error('Could not start a saved AI chat.');
      return;
    }

    const nextMessages: AiChatMessage[] = [...aiMessages, { role: 'user', content: prompt }];
    setAiMessages(nextMessages);
    if (!promptOverride) {
      setAiPrompt('');
    }
    setAiLoading(true);

    try {
      const response = await api.post<{ reply: string; session: AiAssistantSessionDetail }>(
        `/ai/operations-sessions/${encodeURIComponent(currentSessionId)}/messages`,
        { prompt }
      );
      hydrateAiSession(response.data.session);
      upsertAiSessionSummary(response.data.session);
    } catch (error) {
      try {
        await loadAiSession(currentSessionId);
      } catch {
        setAiMessages((current) => current.slice(0, Math.max(0, current.length - 1)));
      }
      message.error(getApiErrorMessage(error, 'Assistant request failed'));
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiPromptPressEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      return;
    }
    event.preventDefault();
    if (!archivedAiSessionIsOpen && !aiLoading) {
      void askOperationsAssistant();
    }
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout>
        <Header
          ref={headerRef as any}
          className="app-shell-header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: isMobile ? 'wrap' : 'nowrap',
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            width: '100%',
            zIndex: 1000,
            minHeight: isMobile ? 56 : APP_HEADER_HEIGHT,
            height: 'auto',
            lineHeight: 'normal',
            paddingInline: 12
          }}
        >
          <Space
            size={isMobile ? 8 : 10}
            wrap={isMobile}
            style={{ flex: isMobile ? '1 1 100%' : '0 1 470px', minWidth: 0 }}
            className="app-shell-header__brand"
          >
            <Button type="text" size="small" icon={<MenuOutlined />} onClick={() => setMenuOpen(true)} />
            <div className="app-shell-header__brand-text">
              <Typography.Text strong className="app-shell-header__app-name">
                Business ERP
              </Typography.Text>
              {headerShopLabel ? (
                <Typography.Text type="secondary" className="app-shell-header__shop">
                  {headerShopLabel}
                </Typography.Text>
              ) : null}
              <span className="app-shell-header__module">{currentModuleLabel}</span>
            </div>
          </Space>
          <Space
            size={8}
            wrap={isMobile}
            className="app-shell-header__actions"
            style={{
              justifyContent: isMobile ? 'space-between' : 'flex-end',
              width: isMobile ? '100%' : 'auto',
              flex: isMobile ? '1 1 100%' : '1 1 auto',
              minWidth: 0,
              rowGap: 6
            }}
          >
            <div className="app-shell-header__identity">
              <div className="app-shell-header__identity-icon">
                <UserOutlined />
              </div>
              <div className="app-shell-header__identity-copy">
                <Typography.Text strong className="app-shell-header__user" style={{ maxWidth: isMobile ? 160 : 220 }} ellipsis>
                  {user?.fullName}
                </Typography.Text>
                {!isMobile && roleLabel ? (
                  <span className="app-shell-header__role-badge" title={roleLabel}>
                    {roleLabel}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="app-shell-header__toolbar">
              <div className="app-shell-header__shop-switch">
                {isAnalyticsScopePage ? (
                  shops.length > 1 ? (
                    <Dropdown
                      trigger={['click']}
                      placement="bottomRight"
                      open={analyticsScopeOpen}
                      onOpenChange={setAnalyticsScopeOpen}
                      dropdownRender={() => (
                        <div
                          className="app-shell-header__scope-panel"
                          onClick={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                        >
                          <div className="app-shell-header__scope-panel-head">
                            <Typography.Text strong>Select Shops</Typography.Text>
                            <Typography.Text type="secondary">Dashboard and Reports scope</Typography.Text>
                          </div>
                          <div className="app-shell-header__scope-panel-list">
                            <label className="app-shell-header__scope-option">
                              <Checkbox
                                checked={allAnalyticsSelected}
                                onChange={() => applyAnalyticsScope(shops.map((shop) => shop.id))}
                              />
                              <span className="app-shell-header__scope-option-copy">
                                <span className="app-shell-header__scope-option-title">All Shops</span>
                                <span className="app-shell-header__scope-option-subtitle">Full system view</span>
                              </span>
                            </label>
                            <Divider style={{ margin: '8px 0' }} />
                            {sortedShops.map((shop) => (
                              <label key={shop.id} className="app-shell-header__scope-option">
                                <Checkbox
                                  checked={normalizedAnalyticsShopIds.includes(shop.id)}
                                  onChange={() => toggleAnalyticsShop(shop.id)}
                                />
                                <span className="app-shell-header__scope-option-copy">
                                  <span className="app-shell-header__scope-option-title">{shop.code}</span>
                                  <span className="app-shell-header__scope-option-subtitle">{shop.name}</span>
                                </span>
                              </label>
                            ))}
                          </div>
                          <div className="app-shell-header__scope-panel-foot">
                            <Typography.Text type="secondary">
                              {analyticsScopeLabel ?? 'Select shops'}
                            </Typography.Text>
                            <Button size="small" type="primary" onClick={() => setAnalyticsScopeOpen(false)}>
                              Done
                            </Button>
                          </div>
                        </div>
                      )}
                    >
                      <Button
                        size="small"
                        className="app-shell-header__scope-trigger"
                        style={{ width: analyticsScopeButtonWidth }}
                      >
                        <span className="app-shell-header__scope-summary">
                          <span className="app-shell-header__scope-summary-label">Scope</span>
                          <span className="app-shell-header__scope-summary-value">
                            {analyticsScopeLabel ?? 'Select shops'}
                          </span>
                          <DownOutlined className="app-shell-header__scope-caret" />
                        </span>
                      </Button>
                    </Dropdown>
                  ) : (
                    <Button
                      size="small"
                      className="app-shell-header__scope-trigger"
                      style={{ width: analyticsScopeButtonWidth }}
                      disabled
                    >
                      <span className="app-shell-header__scope-summary">
                        <span className="app-shell-header__scope-summary-label">Scope</span>
                        <span className="app-shell-header__scope-summary-value">
                          {analyticsScopeLabel ?? (shops.length === 1 ? selectedShopLabel : 'Loading shops...')}
                        </span>
                      </span>
                    </Button>
                  )
                ) : shops.length > 1 ? (
                  <Select
                    size="small"
                    className="app-shell-header__shop-select"
                    showSearch
                    optionFilterProp="label"
                    value={selectedShopId || undefined}
                    style={{ width: shopSelectorWidth }}
                    placeholder="Shop"
                    options={shopOptions}
                    filterOption={(input, option) =>
                      String(option?.label ?? '')
                        .toLowerCase()
                        .includes(input.trim().toLowerCase())
                    }
                    onChange={setSelectedShopId}
                  />
                ) : selectedShopLabel ? (
                  <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                    {selectedShopLabel}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="app-shell-header__quick-links">
                <Button
                  size="small"
                  className="app-shell-header__quick-button"
                  icon={<SearchOutlined />}
                  onClick={openGlobalSearch}
                  title="Global Search"
                >
                  Search
                </Button>
                <Button
                  size="small"
                  className="app-shell-header__quick-button"
                  icon={<ToolOutlined />}
                  onClick={openTrialFeedbackModal}
                  title="Report a glitch, recommendation, training need, or data correction"
                >
                  Feedback
                </Button>
                <Badge
                  count={pendingReminderCount}
                  size="small"
                  offset={[-4, 4]}
                  className="app-shell-header__reminder-badge"
                >
                  <Button
                    size="small"
                    className={`app-shell-header__quick-button app-shell-header__reminder-button ${reminderAlertTone}`.trim()}
                    icon={pendingReminderCount > 0 ? <ClockCircleOutlined /> : <BellOutlined />}
                    onClick={() => setReminderDrawerOpen(true)}
                    title={
                      pendingReminderCount > 0
                        ? `${pendingReminderCount} active reminder${pendingReminderCount === 1 ? '' : 's'} waiting attention`
                        : 'Open reminder center'
                    }
                  >
                    {reminderAlertLabel}
                  </Button>
                </Badge>
                {canViewApprovalsInbox ? (
                  <Badge
                    count={pendingApprovalCount}
                    size="small"
                    offset={[-4, 4]}
                    className="app-shell-header__approval-badge"
                  >
                    <Button
                      size="small"
                      className={`app-shell-header__quick-button app-shell-header__approval-button ${approvalsAlertTone}`.trim()}
                      icon={highPriorityApprovalCount > 0 ? <ClockCircleOutlined /> : <SolutionOutlined />}
                      onClick={() => navigateWithinContext('/dashboard?approvals=1')}
                      title={
                        pendingApprovalCount > 0
                          ? `${pendingApprovalCount} approval${pendingApprovalCount === 1 ? '' : 's'} pending | High ${highPriorityApprovalCount}`
                          : 'Open Approvals Inbox'
                      }
                    >
                      {approvalsAlertLabel}
                    </Button>
                  </Badge>
                ) : null}
                {canAccessTransfers ? (
                  <Badge
                    count={pendingTransferDemandCount}
                    size="small"
                    offset={[-4, 4]}
                    className="app-shell-header__transfer-badge"
                  >
                    <Button
                      size="small"
                      className={`app-shell-header__quick-button app-shell-header__transfer-button ${transferAlertTone}`.trim()}
                      icon={pendingTransferDemandCount > 0 ? <ClockCircleOutlined /> : <ApartmentOutlined />}
                      onClick={() => navigateWithinContext('/transfers')}
                      title={
                        pendingTransferDemandCount > 0
                          ? `${pendingTransferDemandCount} inter-shop demand${pendingTransferDemandCount === 1 ? '' : 's'} waiting for review`
                          : 'Open Inter-Shop Transfer'
                      }
                    >
                      {transferAlertLabel}
                    </Button>
                  </Badge>
                ) : null}
                <Button
                  size="small"
                  className="app-shell-header__quick-button"
                  icon={<UserOutlined />}
                  onClick={openUsernameModal}
                >
                  Username
                </Button>
                {workingShop?.supportsServices ? (
                  <Button
                    size="small"
                    className="app-shell-header__quick-button"
                    icon={<AppstoreOutlined />}
                    onClick={() => {
                      const boardPath = workingShopId ? `/customer-board?shopId=${encodeURIComponent(workingShopId)}` : '/customer-board';
                      const boardWindow = window.open(boardPath, '_blank', 'noopener,noreferrer');
                      if (!boardWindow) {
                        navigateWithinContext(boardPath);
                      }
                    }}
                  >
                    {boardLabel}
                  </Button>
                ) : null}
              </div>
            </div>
            <Button
              size="small"
              danger
              className="app-shell-header__logout"
              icon={<LogoutOutlined />}
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              Logout
            </Button>
          </Space>
        </Header>
        <Content className="app-shell-content" style={{ padding: 16, paddingTop: headerHeight + 16 }}>
          {apiHealth.status === 'api_offline' ? (
            <Alert
              type="error"
              showIcon
              message="Backend Offline"
              description={apiHealth.message}
              action={
                <Button size="small" onClick={() => void apiHealth.checkNow()}>
                  Retry Now
                </Button>
              }
              style={{ marginBottom: 16 }}
            />
          ) : null}
          {apiHealth.status === 'database_unavailable' ? (
            <Alert
              type="warning"
              showIcon
              message="Database Unavailable"
              description={apiHealth.message}
              action={
                <Button size="small" onClick={() => void apiHealth.checkNow()}>
                  Retry Now
                </Button>
              }
              style={{ marginBottom: 16 }}
            />
          ) : null}
          <RoutedShellOutlet />
        </Content>
      </Layout>
      {canUseAiAssistant && !aiDrawerOpen ? (
        <Button
          type="primary"
          shape="circle"
          size="large"
          icon={<MessageOutlined />}
          className="app-shell-ai-float"
          title="Open AI Assistant"
          onClick={openWritableAiAssistant}
        />
      ) : null}
      <Drawer
        title="Business ERP Menu"
        placement="left"
        open={menuOpen}
        width={300}
        onClose={() => setMenuOpen(false)}
        bodyStyle={{ padding: 0 }}
      >
        <Menu
          className="app-shell-menu"
          mode="inline"
          items={items}
          selectedKeys={[selectedKey]}
          style={{ borderInlineEnd: 0 }}
          onClick={({ key }) => navigateWithinContext(String(key))}
        />
      </Drawer>
      <Drawer
        title="Reminder Center"
        placement="right"
        width={isMobile ? '100vw' : 480}
        open={reminderDrawerOpen}
        onClose={() => setReminderDrawerOpen(false)}
        bodyStyle={{ padding: 16 }}
      >
        {remindersFeedback ? (
          <Alert
            type={remindersFeedback.type}
            showIcon
            message={remindersFeedback.message}
            style={{ marginBottom: 12 }}
          />
        ) : null}
        <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          {pendingReminderCount > 0
            ? 'Grouped reminders are shown here so you can clear operational risks without scanning every module.'
            : 'No active reminders right now.'}
        </Typography.Text>
        <Space wrap size={[8, 8]} style={{ marginBottom: 12 }}>
          <Tag color="red">High {reminderSummary.priorities.high}</Tag>
          <Tag color="gold">Medium {reminderSummary.priorities.medium}</Tag>
          <Tag color="blue">Low {reminderSummary.priorities.low}</Tag>
          <Tag>Snoozed {reminderSummary.states.SNOOZED}</Tag>
          <Tag color="default">Dismissed {reminderSummary.states.DISMISSED}</Tag>
        </Space>
        <Segmented
          block
          value={reminderStatusFilter}
          onChange={(value) => setReminderStatusFilter(value as DashboardReminderWorkflowStatus)}
          options={[
            { label: `Open (${reminderSummary.states.OPEN})`, value: 'OPEN' },
            { label: `Snoozed (${reminderSummary.states.SNOOZED})`, value: 'SNOOZED' },
            { label: `Dismissed (${reminderSummary.states.DISMISSED})`, value: 'DISMISSED' }
          ]}
          style={{ marginBottom: 12 }}
        />
        <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          Showing {displayedReminders.length} {reminderStatusFilter.toLowerCase()} reminder{displayedReminders.length === 1 ? '' : 's'}.
        </Typography.Text>
        {displayedReminders.length ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {displayedReminders.map((item) => {
              const showMetricLabel = Boolean(item.metricLabel && item.metricLabel.trim() && item.metricLabel !== item.subtitle);
              return (
                <Card key={item.id} size="small" className="app-shell-reminder-card" loading={remindersLoading}>
                  <Space wrap size={[8, 8]} style={{ marginBottom: 8 }}>
                    <Tag color={reminderPriorityColor(item.priority)}>{item.priority}</Tag>
                    <Tag>{reminderKindLabel(item.kind)}</Tag>
                    {item.shopCode ? <Tag color="processing">{item.shopCode}</Tag> : null}
                  </Space>
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    {item.title}
                  </Typography.Title>
                  <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 8 }}>
                    {item.subtitle}
                  </Typography.Paragraph>
                  {(showMetricLabel || item.ageLabel || item.snoozedUntil || item.dismissalNote) ? (
                    <Space direction="vertical" size={2} className="app-shell-reminder-card__meta">
                      {showMetricLabel ? <Typography.Text strong>{item.metricLabel}</Typography.Text> : null}
                      {item.ageLabel ? <Typography.Text type="secondary">{item.ageLabel}</Typography.Text> : null}
                      {item.snoozedUntil ? (
                        <Typography.Text type="secondary">
                          Snoozed until {dayjs(item.snoozedUntil).format('DD MMM YYYY, hh:mm A')}
                        </Typography.Text>
                      ) : null}
                      {item.dismissalNote ? <Typography.Text type="secondary">{item.dismissalNote}</Typography.Text> : null}
                    </Space>
                  ) : null}
                  <Typography.Text type="secondary" className="app-shell-reminder-card__action">
                    {item.actionLabel}
                  </Typography.Text>
                  <Space wrap>
                    <Button size="small" type="primary" onClick={() => openReminder(item)}>
                      Open
                    </Button>
                    {item.workflowStatus === 'OPEN' ? (
                      <>
                        <Button
                          size="small"
                          onClick={() => {
                            setReminderSnoozeState(item);
                            setReminderSnoozeUntil(dayjs().add(4, 'hour'));
                            setReminderSnoozeReason('');
                          }}
                        >
                          Snooze
                        </Button>
                        <Button
                          size="small"
                          onClick={() => {
                            setReminderDismissState(item);
                            setReminderDismissNote('');
                          }}
                        >
                          Dismiss
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="small"
                        loading={reminderActionSubmittingId === item.id}
                        onClick={() => void reopenReminder(item)}
                      >
                        Reopen
                      </Button>
                    )}
                  </Space>
                </Card>
              );
            })}
          </Space>
        ) : (
          <Empty description="No reminders in this view." image={Empty.PRESENTED_IMAGE_SIMPLE} />
        )}
      </Drawer>
      <Drawer
        title="AI Assistant"
        placement="right"
        width={aiDrawerWidth}
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        bodyStyle={{ padding: 16, overflow: 'hidden' }}
      >
        {!aiModels.length ? (
          <Alert
            type="warning"
            showIcon
            message="No active AI model is ready"
            description={aiModelsError ?? 'Open Settings -> AI Models, add a profile, and mark it active before using the assistant.'}
          />
        ) : (
          <div className="app-shell-ai-layout">
            <div className="app-shell-ai-sidebar">
              {aiSessionsError ? <Alert type="warning" showIcon message={aiSessionsError} /> : null}
              <div className="app-shell-ai-panel">
                <div className="app-shell-ai-panel__head">
                  <div>
                    <Typography.Text type="secondary" style={{ display: 'block' }}>
                      Scope & Model
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {selectedAiModel ? `${selectedAiModel.name} · ${selectedAiModel.provider}` : 'No model selected'}
                    </Typography.Text>
                  </div>
                  <Button size="small" type="text" onClick={() => setAiContextOpen((current) => !current)}>
                    {aiContextOpen ? 'Hide Setup' : 'Edit Setup'}
                  </Button>
                </div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {aiSessionScopeSummary}
                </Typography.Text>
                <div className="app-shell-ai-scope-chips">
                  {aiScopeSummaryChips.map((chip) => (
                    <span
                      key={chip.key}
                      className={`app-shell-ai-scope-chip app-shell-ai-scope-chip--${chip.tone}`.trim()}
                    >
                      {chip.label}
                    </span>
                  ))}
                </div>
                {aiContextOpen ? (
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    <Select
                      placeholder="Select AI model"
                      value={aiModelId}
                      disabled={archivedAiSessionIsOpen}
                      onChange={setAiModelId}
                      options={aiModels.map((model) => ({
                        value: model.id,
                        label: `${model.name} · ${model.provider}`
                      }))}
                    />
                    <Select
                      mode={canUseAiMultiShop ? 'multiple' : undefined}
                      labelInValue
                      style={{ width: '100%' }}
                      optionFilterProp="label"
                      maxTagCount="responsive"
                      value={canUseAiMultiShop ? aiScopeSelectValue : aiScopeSelectValue[0]}
                      onChange={(value) => {
                        const nextShopIds = Array.isArray(value)
                          ? value.map((entry) => entry.value)
                          : value?.value
                            ? [value.value]
                            : [];
                        setAiScopeShopIds(canUseAiMultiShop ? nextShopIds : nextShopIds.slice(0, 1));
                      }}
                      options={shopOptions}
                      disabled={archivedAiSessionIsOpen}
                      placeholder="Select shops"
                      notFoundContent={shops.length ? 'No matching shops' : 'Loading shops...'}
                    />
                    <Space.Compact style={{ width: '100%' }}>
                      <DatePicker value={aiFrom} onChange={setAiFrom} style={{ flex: 1 }} placeholder="From" disabled={archivedAiSessionIsOpen} />
                      <DatePicker value={aiTo} onChange={setAiTo} style={{ flex: 1 }} placeholder="To" disabled={archivedAiSessionIsOpen} />
                    </Space.Compact>
                  </Space>
                ) : null}
              </div>
              <div className="app-shell-ai-panel">
                <div className="app-shell-ai-panel__head">
                  <div>
                    <Typography.Text strong>Daily Chats</Typography.Text>
                    <Typography.Text type="secondary" className="app-shell-ai-panel__subhead">
                      Today opens automatically. You can open any older day chat without the assistant switching it back.
                    </Typography.Text>
                  </div>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {displayedAiDailySessions.length} day{displayedAiDailySessions.length === 1 ? '' : 's'}
                  </Typography.Text>
                </div>
                <Segmented<'active' | 'archived'>
                  block
                  value={aiSessionListMode}
                  onChange={(value) => setAiSessionListMode(value)}
                  options={[
                    { label: 'Active Chats', value: 'active' },
                    { label: 'Archived Chats', value: 'archived' }
                  ]}
                />
                <Input
                  allowClear
                  prefix={<SearchOutlined />}
                  placeholder="Search chat names and messages"
                  value={aiSessionSearch}
                  onChange={(event) => setAiSessionSearch(event.target.value)}
                  className="app-shell-ai-search"
                />
                <div className="app-shell-ai-day-list">
                  {groupedAiDailySessions.length ? (
                    groupedAiDailySessions.map((group) => (
                      <div key={group.key} className="app-shell-ai-day-group">
                        <div className="app-shell-ai-day-group__label">{group.label}</div>
                        <div className="app-shell-ai-day-group__items">
                          {group.sessions.map((session) => {
                            const dayKey = getAiSessionDayKey(session);
                            const isSelected = session.id === aiSessionId;
                            const isArchived = Boolean(session.archivedAt);
                            const viewedAt = aiViewedAtMap[session.id];
                            const hasFreshAssistantReply =
                              session.lastMessageRole === 'assistant' &&
                              (!viewedAt || dayjs(session.updatedAt).isAfter(dayjs(viewedAt)));
                            const isSearchMatch = Boolean(aiSessionSearch.trim());
                            return (
                              <button
                                key={session.id}
                                type="button"
                                className={`app-shell-ai-day-card ${isSelected ? 'app-shell-ai-day-card--active' : ''} ${
                                  isSearchMatch ? 'app-shell-ai-day-card--matched' : ''
                                }`.trim()}
                                onClick={() => void handleAiSessionSelect(session.id)}
                              >
                                <div className="app-shell-ai-day-card__head">
                                  <div>
                                    <div className="app-shell-ai-day-card__title">
                                      {renderHighlightedAiText(formatAiSessionDayTitle(dayKey), aiSessionSearch)}
                                    </div>
                                    <div className="app-shell-ai-day-card__subtitle">
                                      {renderHighlightedAiText(formatAiSessionDaySubtitle(dayKey), aiSessionSearch)}
                                    </div>
                                  </div>
                                  <div className="app-shell-ai-day-card__badges">
                                    {hasFreshAssistantReply && !isArchived ? (
                                      <span className="app-shell-ai-day-card__badge app-shell-ai-day-card__badge--new">NEW</span>
                                    ) : null}
                                    {isSearchMatch ? (
                                      <span className="app-shell-ai-day-card__badge app-shell-ai-day-card__badge--matched">MATCH</span>
                                    ) : null}
                                    <span
                                      className={`app-shell-ai-day-card__badge ${
                                        isArchived ? 'app-shell-ai-day-card__badge--archived' : 'app-shell-ai-day-card__badge--active'
                                      }`.trim()}
                                    >
                                      {isArchived ? 'ARCHIVED' : 'ACTIVE'}
                                    </span>
                                  </div>
                                </div>
                                <div className="app-shell-ai-day-card__meta">
                                  {isArchived
                                    ? `Archived ${dayjs(session.archivedAt ?? session.updatedAt).format('DD MMM, hh:mm A')}`
                                    : `Updated ${dayjs(session.updatedAt).format('DD MMM, hh:mm A')}`}
                                </div>
                                {session.lastMessagePreview ? (
                                  <div className="app-shell-ai-day-card__preview">
                                    {renderHighlightedAiText(session.lastMessagePreview, aiSessionSearch)}
                                  </div>
                                ) : (
                                  <div className="app-shell-ai-day-card__preview app-shell-ai-day-card__preview--muted">
                                    No saved reply yet for this day.
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="app-shell-ai-day-list__empty">
                      {aiSessionsLoading || aiSessionSearchLoading
                        ? 'Loading daily chats...'
                        : isViewingArchivedAiSessions
                          ? 'No archived day chats found.'
                          : 'No day chat found yet. Today will open automatically.'}
                    </div>
                  )}
                </div>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Search reaches active and archived chats together, and it also matches saved message content.
                </Typography.Text>
                {activeAiSessionSummary?.isPinned ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    This chat is pinned and stays at the top of your active list.
                  </Typography.Text>
                ) : null}
              </div>
            </div>
            <div className="app-shell-ai-main">
              <div className="app-shell-ai-toolbar">
                <div className="app-shell-ai-toolbar__copy">
                  <Typography.Text strong>{aiSessionName || buildDefaultAiSessionName()}</Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {selectedAiReport ? selectedAiReport.label : archivedAiSessionIsOpen ? 'Archived chat view' : 'Live conversation view'}
                  </Typography.Text>
                </div>
                <Space size={8} wrap>
                  <Select
                    size="small"
                    style={{ minWidth: 220, maxWidth: 320 }}
                    placeholder="Selected report"
                    value={selectedAiReport?.id}
                    onChange={setAiSelectedReportMessageId}
                    options={aiReportOptions}
                    disabled={!aiReportOptions.length}
                  />
                  <Dropdown menu={aiPrintMenu} trigger={['click']}>
                    <Button size="small" disabled={!selectedAiReport}>Print</Button>
                  </Dropdown>
                  <Dropdown menu={aiSessionActionMenu} trigger={['click']}>
                    <Button size="small" icon={<MoreOutlined />}>
                      Actions
                    </Button>
                  </Dropdown>
                </Space>
              </div>
              {selectedAiReport ? (
                <div className="app-shell-ai-selected-report">
                  <div className="app-shell-ai-selected-report__copy">
                    <Typography.Text className="app-shell-ai-selected-report__kicker">Selected report for print</Typography.Text>
                    <Typography.Text strong className="app-shell-ai-selected-report__label">
                      {selectedAiReport.label}
                    </Typography.Text>
                  </div>
                  <Input
                    size="small"
                    value={selectedAiReportPrintTitle}
                    placeholder="Print title"
                    onChange={(event) =>
                      setAiReportPrintTitles((current) => ({
                        ...current,
                        [selectedAiReport.id]: event.target.value
                      }))
                    }
                  />
                </div>
              ) : null}
              {isViewingArchivedAiSessions ? (
                <Alert type="info" showIcon message="Restore this chat to keep asking follow-up questions." />
              ) : null}
              <div ref={aiMessagesRef} className="app-shell-ai-chat">
                {aiMessages.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                  message="Good ways to start"
                  description="Ask for a daily summary, biggest risks, purchase suggestions, shop-wise percentage split, or what needs management attention first. Each assistant reply becomes a printable report for this day."
                />
                ) : aiMessages.map((entry, index) => (
                  (() => {
                    const reportMessageId = entry.id ?? `assistant-report-${index}`;
                    const assistantIndex = aiMessages.slice(0, index + 1).filter((message) => message.role === 'assistant').length - 1;

                    return (
                      <div
                        key={`${entry.role}-${index}`}
                        data-ai-report-id={entry.role === 'assistant' ? reportMessageId : undefined}
                        className={`app-shell-ai-chat__bubble app-shell-ai-chat__bubble--${entry.role} ${
                          entry.role === 'assistant' && selectedAiReport?.id === reportMessageId
                            ? 'app-shell-ai-chat__bubble--assistant-selected'
                            : ''
                        }`.trim()}
                      >
                        {entry.role === 'assistant' ? (
                          <div className="app-shell-ai-chat__report-head">
                            <div className="app-shell-ai-chat__report-copy">
                              <Typography.Text className="app-shell-ai-chat__report-kicker">
                                Printable report
                              </Typography.Text>
                              <Typography.Text strong className="app-shell-ai-chat__report-title">
                                {buildAiReportTitle(entry.content, assistantIndex)}
                              </Typography.Text>
                              <Typography.Text type="secondary" className="app-shell-ai-chat__report-meta">
                                {entry.createdAt ? dayjs(entry.createdAt).format('DD MMM YYYY, hh:mm A') : 'Assistant report'}
                              </Typography.Text>
                            </div>
                            <Button
                              size="small"
                              type={selectedAiReport?.id === reportMessageId ? 'primary' : 'default'}
                              onClick={() => setAiSelectedReportMessageId(reportMessageId)}
                            >
                              {selectedAiReport?.id === reportMessageId ? 'Selected' : 'Select Report'}
                            </Button>
                          </div>
                        ) : (
                          <Typography.Text strong style={{ display: 'block', marginBottom: 4 }}>
                            You
                          </Typography.Text>
                        )}
                        <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                          {entry.content}
                        </Typography.Paragraph>
                      </div>
                    );
                  })()
                ))}
              </div>
              <div className="app-shell-ai-panel app-shell-ai-panel--composer">
                <Input.TextArea
                  rows={5}
                  placeholder="Ask about sales, services, stock pressure, cash flow, transfers, percentages, ratios, rankings, comparisons, or what should happen next."
                  value={aiPrompt}
                  disabled={archivedAiSessionIsOpen}
                  onChange={(event) => setAiPrompt(event.target.value)}
                  onPressEnter={handleAiPromptPressEnter}
                />
                <Typography.Text type="secondary" className="app-shell-ai-composer-hint">
                  Enter sends. Ctrl+Enter or Cmd+Enter adds a new line.
                </Typography.Text>
                <Typography.Text type="secondary" className="app-shell-ai-composer-hint">
                  Mic transcription auto-detects spoken language when the selected AI model supports it.
                </Typography.Text>
                {aiRecording ? (
                  <Alert
                    type="info"
                    showIcon
                    message={`Recording voice note · ${aiRecordingSeconds}s`}
                    description="Stop the mic when you are done. The transcript will be added to the prompt box."
                  />
                ) : null}
                {aiTranscribing ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Transcribing voice note"
                    description="The assistant is converting your recording into text now."
                  />
                ) : null}
                <Space wrap className="app-shell-ai-prompt-tools">
                  <Button
                    icon={aiTranscribing ? <LoadingOutlined /> : aiRecording ? <StopOutlined /> : <AudioOutlined />}
                    disabled={archivedAiSessionIsOpen || aiLoading || aiTranscribing}
                    onClick={() => {
                      if (aiRecording) {
                        handleStopAiRecording();
                        return;
                      }
                      void handleStartAiRecording();
                    }}
                  >
                    {aiRecording ? 'Stop Mic' : aiTranscribing ? 'Transcribing...' : 'Mic Transcribe'}
                  </Button>
                  <Button type="primary" loading={aiLoading} disabled={archivedAiSessionIsOpen} onClick={() => void askOperationsAssistant()}>
                    {archivedAiSessionIsOpen ? 'Restore To Continue' : 'Ask Assistant'}
                  </Button>
                </Space>
              </div>
            </div>
          </div>
        )}
      </Drawer>
      <Modal
        open={globalSearchOpen}
        title="Global Search"
        onCancel={closeGlobalSearch}
        footer={null}
        width={840}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Input
            allowClear
            autoFocus
            prefix={<SearchOutlined />}
            placeholder="Search customer, invoice, job card, employee, part, PO, transfer, or warranty claim"
            value={globalSearchQuery}
            onChange={(event) => setGlobalSearchQuery(event.target.value)}
            suffix={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Ctrl/Cmd+K
              </Typography.Text>
            }
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Search only returns the modules and shops this user is already allowed to access.
          </Typography.Text>
          <div className="app-shell-global-search__filters">
            <Segmented
              value={globalSearchScopeFilter}
              onChange={(value) => setGlobalSearchScopeFilter(value as GlobalSearchScopeFilter)}
              options={[
                { label: 'Current Shop', value: 'current-shop' },
                { label: 'All Allowed Shops', value: 'accessible' }
              ]}
            />
            <Select<GlobalSearchKindFilter>
              value={globalSearchKindFilter}
              onChange={(value) => setGlobalSearchKindFilter(value)}
              style={{ minWidth: 180 }}
              options={[
                { value: 'ALL', label: 'All Modules' },
                { value: 'CUSTOMER', label: 'Customers' },
                { value: 'SALE', label: 'Sales' },
                { value: 'SERVICE_JOB', label: 'Service Jobs' },
                { value: 'EMPLOYEE', label: 'Employees' },
                { value: 'PART', label: 'Parts' },
                { value: 'PURCHASE_ORDER', label: 'Purchases' },
                { value: 'TRANSFER', label: 'Transfers' },
                { value: 'WARRANTY_CLAIM', label: 'Warranty' }
              ]}
            />
            <Button onClick={saveCurrentGlobalSearchFilter} disabled={!canSaveGlobalSearchFilter}>
              Save Filter
            </Button>
          </div>
          {savedGlobalSearchFilters.length ? (
            <div className="app-shell-global-search__saved">
              <Typography.Text strong>Saved Filters</Typography.Text>
              <div className="app-shell-global-search__saved-list">
                {savedGlobalSearchFilters.map((filter) => (
                  <div key={filter.id} className="app-shell-global-search__saved-item">
                    <button
                      type="button"
                      className="app-shell-global-search__saved-button"
                      onClick={() => applySavedGlobalSearchFilter(filter)}
                    >
                      {globalSearchFilterLabel(filter)}
                    </button>
                    <Button type="text" size="small" onClick={() => removeSavedGlobalSearchFilter(filter.id)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {globalSearchError ? <Alert type="error" showIcon message={globalSearchError} /> : null}
          <div className="app-shell-global-search__results">
            {globalSearchLoading ? (
              <div className="app-shell-global-search__empty">
                <LoadingOutlined spin style={{ marginRight: 8 }} />
                Searching...
              </div>
            ) : trimmedGlobalSearchQuery.length < 2 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Start with at least 2 characters." />
            ) : groupedGlobalSearchResults.length > 0 ? (
              groupedGlobalSearchResults.map((group) => (
                <div key={group.kind} className="app-shell-global-search__group">
                  <div className="app-shell-global-search__group-head">
                    <Typography.Text strong>{group.label}</Typography.Text>
                    <Tag>{group.items.length}</Tag>
                  </div>
                  <div className="app-shell-global-search__group-items">
                    {group.items.map((item) => (
                      <button
                        key={`${item.kind}-${item.id}`}
                        type="button"
                        className="app-shell-global-search__item"
                        onClick={() => handleOpenGlobalSearchResult(item)}
                      >
                        <div className="app-shell-global-search__item-copy">
                          <Typography.Text strong>{item.title}</Typography.Text>
                          <Typography.Text type="secondary">{item.subtitle}</Typography.Text>
                        </div>
                        <div className="app-shell-global-search__item-meta">
                          {item.shopCode ? <Tag color="blue">{item.shopCode}</Tag> : null}
                          <Typography.Text type="secondary">{item.reference}</Typography.Text>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`No results found for "${trimmedGlobalSearchQuery}".`} />
            )}
          </div>
        </Space>
      </Modal>
      <Modal
        open={Boolean(reminderSnoozeState)}
        title={reminderSnoozeState ? `Snooze - ${reminderSnoozeState.title}` : 'Snooze Reminder'}
        confirmLoading={Boolean(reminderSnoozeState && reminderActionSubmittingId === reminderSnoozeState.id)}
        onOk={() => void submitReminderSnooze()}
        onCancel={() => {
          if (reminderActionSubmittingId) {
            return;
          }
          setReminderSnoozeState(null);
          setReminderSnoozeReason('');
          setReminderSnoozeUntil(dayjs().add(4, 'hour'));
        }}
        okText="Snooze Reminder"
        destroyOnHidden
      >
        {reminderSnoozeState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="Hide this reminder from the open list for a while"
              description="Use snooze when the work is acknowledged but should come back later."
            />
            <DatePicker
              showTime
              style={{ width: '100%' }}
              value={reminderSnoozeUntil}
              onChange={(value) => setReminderSnoozeUntil(value)}
            />
            <Input.TextArea
              rows={3}
              placeholder="Optional reason for snoozing"
              value={reminderSnoozeReason}
              onChange={(event) => setReminderSnoozeReason(event.target.value)}
            />
          </Space>
        ) : null}
      </Modal>
      <Modal
        open={Boolean(reminderDismissState)}
        title={reminderDismissState ? `Dismiss - ${reminderDismissState.title}` : 'Dismiss Reminder'}
        confirmLoading={Boolean(reminderDismissState && reminderActionSubmittingId === reminderDismissState.id)}
        onOk={() => void submitReminderDismiss()}
        onCancel={() => {
          if (reminderActionSubmittingId) {
            return;
          }
          setReminderDismissState(null);
          setReminderDismissNote('');
        }}
        okText="Dismiss Reminder"
        destroyOnHidden
      >
        {reminderDismissState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="Remove this reminder from the active list"
              description="Dismiss only when this reminder should stop interrupting daily work for you."
            />
            <Input.TextArea
              rows={3}
              placeholder="Optional note"
              value={reminderDismissNote}
              onChange={(event) => setReminderDismissNote(event.target.value)}
            />
          </Space>
        ) : null}
      </Modal>
      <Modal
        open={trialFeedbackOpen}
        title="Trial Feedback"
        okText="Send To Admin Review"
        confirmLoading={trialFeedbackSubmitting}
        onOk={() => void submitTrialFeedback()}
        onCancel={() => {
          if (trialFeedbackSubmitting) {
            return;
          }
          setTrialFeedbackOpen(false);
          trialFeedbackForm.resetFields();
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="Report what happened while it is fresh"
            description="This stores the user, shop, and current page so admin can review trial issues without waiting for verbal feedback."
          />
          <Form form={trialFeedbackForm} layout="vertical">
            <Form.Item name="type" label="Type" rules={[{ required: true }]}>
              <Select options={TRIAL_FEEDBACK_TYPE_OPTIONS} />
            </Form.Item>
            <Form.Item name="severity" label="Priority" rules={[{ required: true }]}>
              <Select options={TRIAL_FEEDBACK_SEVERITY_OPTIONS} />
            </Form.Item>
            <Form.Item name="title" label="Short Title" rules={[{ required: true }, { min: 3 }, { max: 160 }]}>
              <Input placeholder="Example: Invoice print button not responding" />
            </Form.Item>
            <Form.Item name="description" label="What happened / what should improve?" rules={[{ required: true }, { min: 5 }, { max: 2000 }]}>
              <Input.TextArea rows={5} placeholder="Write the exact issue, recommendation, or confusion faced by the user." />
            </Form.Item>
          </Form>
        </Space>
      </Modal>
      <Modal
        open={usernameModalOpen}
        title="Account Settings"
        footer={null}
        onCancel={() => {
          if (usernameSaving || passwordSaving) {
            return;
          }
          setUsernameModalOpen(false);
          usernameForm.resetFields();
          passwordForm.resetFields();
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={20} style={{ width: '100%' }}>
          <Form
            form={usernameForm}
            layout="vertical"
            onFinish={async (values) => {
              setUsernameSaving(true);
              try {
                await api.patch('/auth/profile', {
                  username: String(values.username ?? '')
                });
                await reloadUser();
                message.success('Username updated. Use the new username next time you log in.');
              } catch (error) {
                message.error(getApiErrorMessage(error, 'Failed to update username'));
              } finally {
                setUsernameSaving(false);
              }
            }}
          >
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              Update your login details here. Your full name, roles, and shop access stay the same.
            </Typography.Paragraph>
            <Form.Item label="Account Name">
              <Input value={user?.fullName ?? ''} disabled />
            </Form.Item>
            <Form.Item name="username" label="Username" rules={[{ required: true }, { min: 3 }]}>
              <Input
                autoComplete="username"
                onChange={(event) => usernameForm.setFieldsValue({ username: event.target.value.toLowerCase() })}
              />
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={usernameSaving}>
              Save Username
            </Button>
          </Form>

          <Divider style={{ margin: 0 }} />

          <Form
            form={passwordForm}
            layout="vertical"
            onFinish={async (values) => {
              setPasswordSaving(true);
              try {
                await api.post('/auth/reset-password', {
                  oldPassword: String(values.oldPassword ?? ''),
                  newPassword: String(values.newPassword ?? '')
                });
                message.success('Password updated successfully.');
                passwordForm.resetFields();
              } catch (error) {
                message.error(getApiErrorMessage(error, 'Failed to update password'));
              } finally {
                setPasswordSaving(false);
              }
            }}
          >
            <Typography.Title level={5} style={{ marginBottom: 8 }}>
              Change Password
            </Typography.Title>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              Use your current password once, then set a new one. The new password will be used from your next login.
            </Typography.Paragraph>
            <Form.Item name="oldPassword" label="Current Password" rules={[{ required: true }]}>
              <Input.Password autoComplete="current-password" />
            </Form.Item>
            <Form.Item
              name="newPassword"
              label="New Password"
              rules={[{ required: true }, { min: 8, message: 'Use at least 8 characters for the new password.' }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            <Form.Item
              name="confirmPassword"
              label="Confirm New Password"
              dependencies={['newPassword']}
              rules={[
                { required: true },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('newPassword') === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error('Confirmation does not match the new password.'));
                  }
                })
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            <Button htmlType="submit" type="primary" loading={passwordSaving}>
              Update Password
            </Button>
          </Form>
        </Space>
      </Modal>
    </Layout>
  );
}
