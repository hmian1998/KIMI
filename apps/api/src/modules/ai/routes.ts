import { AiConversationKind, AiConversationMessageRole, AiProvider } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { hasAiAccess } from '../../utils/control-suite.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { HttpError } from '../../utils/errors.js';

const aiMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(12000)
});

const reportContextSchema = z.object({
  reportKey: z.string().trim().min(1).max(120),
  reportLabel: z.string().trim().min(1).max(200),
  shopLabel: z.string().trim().min(1).max(200),
  generatedAt: z.string().trim().optional(),
  filters: z.array(z.object({
    label: z.string().trim().min(1).max(120),
    value: z.string().trim().min(1).max(300)
  })).max(40).default([]),
  meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
  rowCount: z.number().int().min(0).max(100000),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).max(80).default([]),
  selectedRow: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional()
});

const aiChatSchema = z.object({
  modelConfigId: z.string().uuid().optional(),
  messages: z.array(aiMessageSchema).min(1).max(20),
  context: reportContextSchema
});

const operationsScopeSchema = z.object({
  shopIds: z.array(z.string().uuid()).min(1).max(50),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
});

const aiOperationsChatSchema = z.object({
  modelConfigId: z.string().uuid().optional(),
  messages: z.array(aiMessageSchema).min(1).max(20),
  scope: operationsScopeSchema
});

const aiOperationsSessionCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  modelConfigId: z.string().uuid().optional(),
  scope: operationsScopeSchema
});

const aiOperationsSessionUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  modelConfigId: z.union([z.string().uuid(), z.literal(null)]).optional(),
  isPinned: z.boolean().optional(),
  scope: operationsScopeSchema.optional()
});

const aiOperationsSessionMessageSchema = z.object({
  prompt: z.string().trim().min(1).max(12000)
});

const reportAssistantKindSchema = z.enum(['report', 'operations']);

const aiReportSessionCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  assistant: reportAssistantKindSchema,
  modelConfigId: z.string().uuid().optional(),
  scope: operationsScopeSchema,
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
  messages: z.array(
    aiMessageSchema.extend({
      createdAt: z.string().datetime().optional()
    })
  ).max(80).optional()
});

const aiReportSessionUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  modelConfigId: z.union([z.string().uuid(), z.literal(null)]).optional(),
  isPinned: z.boolean().optional(),
  scope: operationsScopeSchema.optional()
});

const aiReportSessionMessageSchema = z.object({
  prompt: z.string().trim().min(1).max(12000),
  promptSuffix: z.string().trim().min(1).max(4000).optional(),
  modelConfigId: z.string().uuid().optional(),
  scope: operationsScopeSchema.optional(),
  context: reportContextSchema.optional()
});

const aiTranscriptionSchema = z.object({
  modelConfigId: z.string().uuid().optional(),
  audioBase64: z.string().trim().min(1).max(14_000_000),
  mimeType: z.string().trim().min(1).max(120).optional(),
  fileName: z.string().trim().min(1).max(120).optional(),
  language: z.string().trim().min(2).max(12).optional()
});

type ConversationMessage = {
  role: 'user' | 'assistant';
  content: string;
};

type OperationsScopeUser = {
  aiAccess: string[];
  roles: string[];
  shopIds: string[];
};

type OperationsSessionRecord = Awaited<ReturnType<typeof getOperationsSessionRecord>>;
type ReportSessionRecord = Awaited<ReturnType<typeof getReportSessionRecord>>;

const REPORT_SESSION_KINDS = [AiConversationKind.REPORT, AiConversationKind.REPORT_OPERATIONS] as const;

function toConversationRole(role: AiConversationMessageRole): ConversationMessage['role'] {
  return role === AiConversationMessageRole.USER ? 'user' : 'assistant';
}

function serializeScope(scope: { scopeShopIds: string[]; scopeFrom: Date | null; scopeTo: Date | null }) {
  return {
    shopIds: scope.scopeShopIds,
    from: scope.scopeFrom?.toISOString() ?? null,
    to: scope.scopeTo?.toISOString() ?? null
  };
}

function sanitizeAiModel(model: {
  id: string;
  name: string;
  provider: AiProvider;
  model: string;
  isDefault: boolean;
  baseUrl: string | null;
}) {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    isDefault: model.isDefault
  };
}

async function getOperationsSessionRecord(sessionId: string, userId: string) {
  return getOperationsSessionRecordWithOptions(sessionId, userId, { includeArchived: false });
}

async function getOperationsSessionRecordWithOptions(
  sessionId: string,
  userId: string,
  options?: { includeArchived?: boolean }
) {
  const session = await prisma.aiConversationSession.findFirst({
    where: {
      id: sessionId,
      userId,
      kind: AiConversationKind.OPERATIONS,
      ...(options?.includeArchived ? {} : { archivedAt: null })
    },
    include: {
      modelConfig: {
        select: {
          id: true,
          name: true,
          provider: true,
          model: true,
          baseUrl: true,
          isDefault: true
        }
      },
      messages: {
        orderBy: { createdAt: 'asc' }
      }
    }
  });

  if (!session) {
    throw new HttpError(404, 'AI assistant session not found.');
  }

  return session;
}

function sanitizeOperationsSessionSummary(session: {
  id: string;
  name: string;
  isPinned: boolean;
  modelConfigId: string | null;
  scopeShopIds: string[];
  scopeFrom: Date | null;
  scopeTo: Date | null;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  modelConfig: {
    id: string;
    name: string;
    provider: AiProvider;
    model: string;
    baseUrl: string | null;
    isDefault: boolean;
  } | null;
  _count?: { messages: number };
  messages?: Array<{ role: AiConversationMessageRole; content: string; createdAt: Date }>;
}) {
  const lastMessage = session.messages?.at(-1) ?? null;
  return {
    id: session.id,
    name: session.name,
    kind: 'operations',
    isPinned: session.isPinned,
    modelConfigId: session.modelConfigId,
    model: session.modelConfig ? sanitizeAiModel(session.modelConfig) : null,
    scope: serializeScope(session),
    archivedAt: session.archivedAt?.toISOString() ?? null,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    messageCount: session._count?.messages ?? session.messages?.length ?? 0,
    lastMessageRole: lastMessage ? toConversationRole(lastMessage.role) : null,
    lastMessagePreview: lastMessage?.content.slice(0, 240) ?? null
  };
}

function sanitizeOperationsSessionDetail(session: OperationsSessionRecord) {
  return {
    ...sanitizeOperationsSessionSummary(session),
    messages: session.messages.map((entry) => ({
      id: entry.id,
      role: toConversationRole(entry.role),
      content: entry.content,
      createdAt: entry.createdAt.toISOString()
    }))
  };
}

function toReportAssistantKind(kind: AiConversationKind) {
  return kind === AiConversationKind.REPORT ? 'report' : 'operations';
}

function toAiConversationKind(kind: z.infer<typeof reportAssistantKindSchema>) {
  return kind === 'report' ? AiConversationKind.REPORT : AiConversationKind.REPORT_OPERATIONS;
}

async function getReportSessionRecord(sessionId: string, userId: string) {
  return getReportSessionRecordWithOptions(sessionId, userId, { includeArchived: false });
}

async function getReportSessionRecordWithOptions(
  sessionId: string,
  userId: string,
  options?: { includeArchived?: boolean }
) {
  const session = await prisma.aiConversationSession.findFirst({
    where: {
      id: sessionId,
      userId,
      kind: { in: [...REPORT_SESSION_KINDS] },
      ...(options?.includeArchived ? {} : { archivedAt: null })
    },
    include: {
      modelConfig: {
        select: {
          id: true,
          name: true,
          provider: true,
          model: true,
          baseUrl: true,
          isDefault: true
        }
      },
      messages: {
        orderBy: { createdAt: 'asc' }
      }
    }
  });

  if (!session) {
    throw new HttpError(404, 'AI report session not found.');
  }

  return session;
}

function sanitizeReportSessionSummary(session: {
  id: string;
  name: string;
  kind: AiConversationKind;
  isPinned: boolean;
  modelConfigId: string | null;
  scopeShopIds: string[];
  scopeFrom: Date | null;
  scopeTo: Date | null;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  modelConfig: {
    id: string;
    name: string;
    provider: AiProvider;
    model: string;
    baseUrl: string | null;
    isDefault: boolean;
  } | null;
  _count?: { messages: number };
  messages?: Array<{ role: AiConversationMessageRole; content: string; createdAt: Date }>;
}) {
  const lastMessage = session.messages?.at(-1) ?? null;
  return {
    id: session.id,
    name: session.name,
    kind: toReportAssistantKind(session.kind),
    isPinned: session.isPinned,
    modelConfigId: session.modelConfigId,
    model: session.modelConfig ? sanitizeAiModel(session.modelConfig) : null,
    scope: serializeScope(session),
    archivedAt: session.archivedAt?.toISOString() ?? null,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
    messageCount: session._count?.messages ?? session.messages?.length ?? 0,
    lastMessageRole: lastMessage ? toConversationRole(lastMessage.role) : null,
    lastMessagePreview: lastMessage?.content.slice(0, 240) ?? null
  };
}

function sanitizeReportSessionDetail(session: ReportSessionRecord) {
  return {
    ...sanitizeReportSessionSummary(session),
    messages: session.messages.map((entry) => ({
      id: entry.id,
      role: toConversationRole(entry.role),
      content: entry.content,
      createdAt: entry.createdAt.toISOString()
    }))
  };
}

function assertOperationsScopeAccess(user: OperationsScopeUser, scope: z.infer<typeof operationsScopeSchema>) {
  if (scope.shopIds.length > 1 && !user.roles.includes('System Admin') && !hasAiAccess(user.aiAccess, 'assistant-multi-shop')) {
    throw new HttpError(403, 'This AI assistant is limited to one shop unless multi-shop access is granted in Control Suite.');
  }

  if (user.roles.includes('System Admin')) {
    return;
  }

  const unauthorized = scope.shopIds.filter((shopId) => !user.shopIds.includes(shopId));
  if (unauthorized.length) {
    throw new HttpError(403, 'Operations assistant scope includes a shop you cannot access.');
  }
}

function canAccessOperationsScope(user: OperationsScopeUser, scope: { shopIds: string[] }) {
  if (user.roles.includes('System Admin')) {
    return true;
  }
  if (scope.shopIds.length > 1 && !hasAiAccess(user.aiAccess, 'assistant-multi-shop')) {
    return false;
  }
  return scope.shopIds.every((shopId) => user.shopIds.includes(shopId));
}

function assertOperationsSessionAccessible(
  user: OperationsScopeUser,
  session: { scopeShopIds: string[]; scopeFrom: Date | null; scopeTo: Date | null }
) {
  assertOperationsScopeAccess(user, {
    shopIds: session.scopeShopIds,
    from: session.scopeFrom?.toISOString(),
    to: session.scopeTo?.toISOString()
  });
}

function assertAiAssistantAccess(user: { aiAccess: string[]; roles: string[] } | null | undefined) {
  if (!user) {
    throw new HttpError(401, 'Unauthorized');
  }
  if (user.roles.includes('System Admin') || hasAiAccess(user.aiAccess, 'assistant-use')) {
    return;
  }
  throw new HttpError(403, 'AI assistant access is not enabled for this user in Control Suite.');
}

function buildSystemPrompt(mode: 'report' | 'operations', customSystemPrompt?: string | null) {
  const basePrompt = mode === 'operations'
    ? [
        'You are a read-only dealership operations assistant inside an ERP.',
        'Answer only from the supplied operational snapshot and conversation.',
        'Do not invent transactions, totals, trends, risks, or business rules.',
        'If the snapshot is insufficient, say that clearly and explain what is missing.',
        'Prioritize practical management guidance, stock risks, cash flow issues, service bottlenecks, and next actions.',
        'Default to a printable management-report structure with short section headings such as Executive Summary, Key Findings, Recommended Actions, and Performance Breakdown.',
        'When the user asks for custom analysis such as percentages, ratios, contribution share, mix, comparisons, ranking, or any management-ready layout, calculate and show it from the visible data whenever the math is possible.',
        'Only include a Data Limits, Access Limits, or Control Limits section when the requested answer is genuinely blocked by user access, selected scope, control visibility, or missing required fields.',
        'If the visible data is enough to answer, do not add a limitation section.',
        'Use bullets where possible, keep the wording crisp, and mention figures directly from the supplied data when available.'
      ].join(' ')
    : [
        'You are a read-only business reporting assistant inside a dealership ERP.',
        'Answer only from the supplied report context and conversation.',
        'If the report context is insufficient, say so clearly and suggest which report or filter would help.',
        'Do not invent transactions, customers, or totals.',
        'Keep answers concise, operational, and numeric when possible.',
        'Default to a printable management-report structure with short section headings such as Executive Summary, Key Findings, Recommended Actions, and Performance Breakdown.',
        'When the user asks for custom analysis such as percentages, ratios, contribution share, mix, comparisons, ranking, or any management-ready layout, calculate and show it from the visible data whenever the math is possible.',
        'Only include a Data Limits, Access Limits, or Control Limits section when the requested answer is genuinely blocked by user access, selected scope, control visibility, or missing required fields.',
        'If the visible data is enough to answer, do not add a limitation section.',
        'Use bullets where possible, and keep the response clear enough to print directly for management review.'
      ].join(' ');
  return customSystemPrompt?.trim() ? `${basePrompt}\n\nAdditional instructions:\n${customSystemPrompt.trim()}` : basePrompt;
}

function buildUserContextPrompt(context: z.infer<typeof aiChatSchema>['context']) {
  return [
    'Visible-data rule: this report context already reflects the rows, scope, and controls available to the current user.',
    'Do not assume hidden shops, hidden rows, or hidden totals beyond this context.',
    'If the user asks for custom views such as percentages, ratios, contribution share, ranking, comparison, or mix analysis, calculate them from the visible values when possible.',
    'Only mention a data, access, or control limitation if a requested answer truly depends on fields that are not present in this visible report context.',
    `Current report: ${context.reportLabel} (${context.reportKey})`,
    `Scope: ${context.shopLabel}`,
    context.generatedAt ? `Generated: ${context.generatedAt}` : null,
    `Filters: ${context.filters.length ? context.filters.map((item) => `${item.label}=${item.value}`).join('; ') : 'None'}`,
    `Meta: ${JSON.stringify(context.meta)}`,
    `Visible row count: ${context.rowCount}`,
    `Sample rows: ${JSON.stringify(context.rows)}`,
    context.selectedRow ? `Selected row: ${JSON.stringify(context.selectedRow)}` : null
  ].filter(Boolean).join('\n');
}

function buildOperationsContextPrompt(snapshot: Record<string, unknown>) {
  return [
    'The operational snapshot already reflects the current user visibility, selected shops, and selected date scope.',
    'Use shop-wise breakdowns and derived metrics where available instead of treating the data as one combined block.',
    'If the user asks for percentages, ratios, contribution share, ranking, comparisons, or any customized management view, calculate and show it from the visible figures when possible.',
    'Only mention a data, access, or control limitation if the requested answer truly cannot be derived from this visible snapshot.',
    `Operational snapshot:\n${JSON.stringify(snapshot)}`
  ].join('\n');
}

function toNumber(value: unknown) {
  return Number(value ?? 0);
}

function roundMetric(value: number, precision = 2) {
  return Number(value.toFixed(precision));
}

async function sendOpenAiRequest(
  model: { model: string; apiKey?: string | null; baseUrl?: string | null; systemPrompt?: string | null },
  messages: ConversationMessage[],
  contextPrompt: string,
  mode: 'report' | 'operations'
) {
  if (!model.apiKey?.trim()) {
    throw new HttpError(400, 'OpenAI model is missing an API key.');
  }
  const response = await fetch(`${model.baseUrl?.trim() || 'https://api.openai.com/v1'}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${model.apiKey.trim()}`
    },
    body: JSON.stringify({
      model: model.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: buildSystemPrompt(mode, model.systemPrompt) },
        { role: 'user', content: contextPrompt },
        ...messages
      ]
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new HttpError(response.status, String(payload?.error?.message || payload?.message || 'OpenAI request failed.'));
  }
  return String(payload?.choices?.[0]?.message?.content || '').trim();
}

async function sendAnthropicRequest(
  model: { model: string; apiKey?: string | null; baseUrl?: string | null; systemPrompt?: string | null },
  messages: ConversationMessage[],
  contextPrompt: string,
  mode: 'report' | 'operations'
) {
  if (!model.apiKey?.trim()) {
    throw new HttpError(400, 'Anthropic model is missing an API key.');
  }
  const response = await fetch(`${model.baseUrl?.trim() || 'https://api.anthropic.com/v1'}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': model.apiKey.trim(),
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: model.model,
      max_tokens: 1200,
      system: buildSystemPrompt(mode, model.systemPrompt),
      messages: [
        { role: 'user', content: contextPrompt },
        ...messages
      ]
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new HttpError(response.status, String(payload?.error?.message || payload?.message || 'Anthropic request failed.'));
  }
  return String(payload?.content?.[0]?.text || '').trim();
}

async function sendOllamaRequest(
  model: { model: string; baseUrl?: string | null; systemPrompt?: string | null },
  messages: ConversationMessage[],
  contextPrompt: string,
  mode: 'report' | 'operations'
) {
  const response = await fetch(`${model.baseUrl?.trim() || 'http://127.0.0.1:11434'}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: model.model,
      stream: false,
      options: { temperature: 0.2 },
      messages: [
        { role: 'system', content: buildSystemPrompt(mode, model.systemPrompt) },
        { role: 'user', content: contextPrompt },
        ...messages
      ]
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new HttpError(response.status, String(payload?.error || payload?.message || 'Ollama request failed.'));
  }
  return String(payload?.message?.content || '').trim();
}

async function resolveActiveModel(modelConfigId?: string) {
  const modelConfig = modelConfigId
    ? await prisma.aiModelConfig.findFirst({ where: { id: modelConfigId, isActive: true } })
    : await prisma.aiModelConfig.findFirst({ where: { isActive: true }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  if (!modelConfig) {
    throw new HttpError(400, 'No active AI model is configured.');
  }
  return modelConfig;
}

async function resolveTranscriptionModel(modelConfigId?: string) {
  const preferredModel = modelConfigId
    ? await prisma.aiModelConfig.findFirst({ where: { id: modelConfigId, isActive: true } })
    : null;

  if (preferredModel?.provider === AiProvider.OPENAI) {
    return preferredModel;
  }

  const openAiModel = await prisma.aiModelConfig.findFirst({
    where: { isActive: true, provider: AiProvider.OPENAI },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }]
  });

  if (!openAiModel) {
    throw new HttpError(400, 'Microphone transcription requires an active OpenAI-compatible AI model.');
  }

  return openAiModel;
}

function decodeAudioBase64(data: string) {
  const normalized = data.includes(',') ? data.slice(data.indexOf(',') + 1) : data;
  try {
    return Buffer.from(normalized, 'base64');
  } catch {
    throw new HttpError(400, 'Recorded audio could not be decoded.');
  }
}

function resolveAudioExtension(mimeType?: string, fileName?: string) {
  const normalizedMimeType = mimeType?.toLowerCase() ?? '';
  if (normalizedMimeType.includes('webm')) return 'webm';
  if (normalizedMimeType.includes('mp4') || normalizedMimeType.includes('mpeg-4')) return 'mp4';
  if (normalizedMimeType.includes('mpeg')) return 'mp3';
  if (normalizedMimeType.includes('wav')) return 'wav';
  if (normalizedMimeType.includes('ogg')) return 'ogg';
  if (normalizedMimeType.includes('m4a')) return 'm4a';

  const fileExtension = fileName?.split('.').pop()?.trim().toLowerCase();
  if (fileExtension) {
    return fileExtension;
  }

  return 'webm';
}

function resolveOpenAiTranscriptionModelName(modelName: string) {
  return /transcribe/i.test(modelName) ? modelName : 'gpt-4o-mini-transcribe';
}

async function transcribeWithOpenAi(
  model: { model: string; apiKey?: string | null; baseUrl?: string | null; provider: AiProvider },
  input: z.infer<typeof aiTranscriptionSchema>
) {
  if (!model.apiKey?.trim()) {
    throw new HttpError(400, 'Selected transcription model is missing an API key.');
  }

  const audioBuffer = decodeAudioBase64(input.audioBase64);
  if (!audioBuffer.length) {
    throw new HttpError(400, 'Recorded audio is empty.');
  }
  if (audioBuffer.length > 8 * 1024 * 1024) {
    throw new HttpError(400, 'Recorded audio is too large. Keep microphone captures shorter.');
  }

  const mimeType = input.mimeType?.trim() || 'audio/webm';
  const extension = resolveAudioExtension(mimeType, input.fileName);
  const fileName = input.fileName?.trim() || `assistant-note.${extension}`;
  const formData = new FormData();
  formData.append(
    'file',
    new Blob([audioBuffer], { type: mimeType }),
    fileName
  );
  formData.append('model', resolveOpenAiTranscriptionModelName(model.model));
  formData.append('response_format', 'json');
  formData.append('temperature', '0');
  if (input.language?.trim()) {
    formData.append('language', input.language.trim());
  }

  const response = await fetch(`${model.baseUrl?.trim() || 'https://api.openai.com/v1'}/audio/transcriptions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${model.apiKey.trim()}`
    },
    body: formData
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new HttpError(response.status, String(payload?.error?.message || payload?.message || 'Audio transcription failed.'));
  }

  const transcript = String(payload?.text || '').trim();
  if (!transcript) {
    throw new HttpError(400, 'No speech was recognized from the recording.');
  }

  return {
    text: transcript,
    provider: model.provider,
    model: resolveOpenAiTranscriptionModelName(model.model)
  };
}

async function sendAiMessage(
  modelConfig: Awaited<ReturnType<typeof resolveActiveModel>>,
  conversationMessages: ConversationMessage[],
  contextPrompt: string,
  mode: 'report' | 'operations'
) {
  if (modelConfig.provider === AiProvider.OPENAI) {
    return sendOpenAiRequest(modelConfig, conversationMessages, contextPrompt, mode);
  }
  if (modelConfig.provider === AiProvider.ANTHROPIC) {
    return sendAnthropicRequest(modelConfig, conversationMessages, contextPrompt, mode);
  }
  return sendOllamaRequest(modelConfig, conversationMessages, contextPrompt, mode);
}

async function buildOperationsSnapshot(
  accessibleShopIds: string[],
  scope: z.infer<typeof operationsScopeSchema>
) {
  const unauthorized = scope.shopIds.filter((shopId) => !accessibleShopIds.includes(shopId));
  if (unauthorized.length > 0) {
    throw new HttpError(403, 'Operations assistant scope includes a shop you cannot access.');
  }

  const shopIds = Array.from(new Set(scope.shopIds));
  const dateFilter = {
    ...(scope.from ? { gte: new Date(scope.from) } : {}),
    ...(scope.to ? { lte: new Date(scope.to) } : {})
  };
  const hasDateFilter = Boolean(scope.from || scope.to);

  const [shops, salesRows, saleItems, purchaseOrders, serviceJobs, inventoryStocks, transferRequests] = await Promise.all([
    prisma.shop.findMany({
      where: { id: { in: shopIds } },
      select: { id: true, code: true, name: true }
    }),
    prisma.sale.findMany({
      where: {
        shopId: { in: shopIds },
        status: 'CONFIRMED',
        ...(hasDateFilter ? { saleDate: dateFilter } : {})
      },
      select: {
        shopId: true,
        netTotal: true,
        paidTotal: true,
        dueTotal: true,
        discountTotal: true
      }
    }),
    prisma.saleItem.findMany({
      where: {
        sale: {
          shopId: { in: shopIds },
          status: 'CONFIRMED',
          ...(hasDateFilter ? { saleDate: dateFilter } : {})
        }
      },
      select: {
        partId: true,
        description: true,
        quantity: true,
        lineTotal: true
      }
    }),
    prisma.purchaseOrder.findMany({
      where: {
        shopId: { in: shopIds },
        status: { not: 'DRAFT' },
        ...(hasDateFilter ? { orderDate: dateFilter } : {})
      },
      select: {
        shopId: true,
        orderNo: true,
        status: true,
        totalAmount: true,
        prepaymentAmount: true,
        returnedAmount: true,
        items: {
          select: {
            quantity: true,
            receivedQty: true
          }
        }
      }
    }),
    prisma.serviceJob.findMany({
      where: {
        shopId: { in: shopIds },
        ...(hasDateFilter ? { openedAt: dateFilter } : {})
      },
      select: {
        shopId: true,
        status: true,
        laborTotal: true,
        partsTotal: true,
        grandTotal: true
      }
    }),
    prisma.inventoryStock.findMany({
      where: { shopId: { in: shopIds } },
      select: {
        quantity: true,
        reserved: true,
        shopId: true,
        part: {
          select: {
            code: true,
            name: true,
            reorderLevel: true
          }
        }
      }
    }),
    prisma.interShopRequest.findMany({
      where: {
        OR: [{ fromShopId: { in: shopIds } }, { toShopId: { in: shopIds } }],
        ...(hasDateFilter ? { requestDate: dateFilter } : {})
      },
      select: {
        status: true,
        fromShopId: true,
        toShopId: true
      }
    })
  ]);

  const shopLabelById = new Map(shops.map((shop) => [shop.id, `${shop.code} - ${shop.name}`]));

  const salesByShopMap = new Map(
    shops.map((shop) => [
      shop.id,
      {
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        invoices: 0,
        netTotal: 0,
        paidTotal: 0,
        dueTotal: 0,
        discountTotal: 0
      }
    ])
  );

  for (const row of salesRows) {
    const summary = salesByShopMap.get(row.shopId);
    if (!summary) continue;
    summary.invoices += 1;
    summary.netTotal += toNumber(row.netTotal);
    summary.paidTotal += toNumber(row.paidTotal);
    summary.dueTotal += toNumber(row.dueTotal);
    summary.discountTotal += toNumber(row.discountTotal);
  }

  const topPartsMap = new Map<string, { item: string; qty: number; amount: number }>();
  const topLabourMap = new Map<string, { item: string; qty: number; amount: number }>();
  for (const row of saleItems) {
    const target = row.partId ? topPartsMap : topLabourMap;
    const key = row.description;
    const existing = target.get(key) ?? { item: key, qty: 0, amount: 0 };
    existing.qty += toNumber(row.quantity);
    existing.amount += toNumber(row.lineTotal);
    target.set(key, existing);
  }

  const salesByShop = Array.from(salesByShopMap.values());
  const salesSummary = salesByShop.reduce(
    (acc, entry) => {
      acc.invoices += entry.invoices;
      acc.netTotal += entry.netTotal;
      acc.paidTotal += entry.paidTotal;
      acc.dueTotal += entry.dueTotal;
      acc.discountTotal += entry.discountTotal;
      return acc;
    },
    { invoices: 0, netTotal: 0, paidTotal: 0, dueTotal: 0, discountTotal: 0 }
  );

  const purchaseByShopMap = new Map(
    shops.map((shop) => [
      shop.id,
      {
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        orders: 0,
        totalAmount: 0,
        paidAmount: 0,
        returnedAmount: 0,
        outstandingPayables: 0,
        pendingReceiveOrders: 0
      }
    ])
  );

  for (const order of purchaseOrders) {
    const summary = purchaseByShopMap.get(order.shopId);
    if (!summary) continue;
    const totalAmount = toNumber(order.totalAmount);
    const paidAmount = toNumber(order.prepaymentAmount);
    const returnedAmount = toNumber(order.returnedAmount);
    summary.orders += 1;
    summary.totalAmount += totalAmount;
    summary.paidAmount += paidAmount;
    summary.returnedAmount += returnedAmount;
    summary.outstandingPayables += Math.max(totalAmount - paidAmount - returnedAmount, 0);
    if (order.items.some((item) => item.receivedQty < item.quantity)) {
      summary.pendingReceiveOrders += 1;
    }
  }

  const purchaseByShop = Array.from(purchaseByShopMap.values());
  const purchaseSummary = purchaseByShop.reduce(
    (acc, entry) => {
      acc.orders += entry.orders;
      acc.totalAmount += entry.totalAmount;
      acc.paidAmount += entry.paidAmount;
      acc.returnedAmount += entry.returnedAmount;
      acc.outstandingPayables += entry.outstandingPayables;
      acc.pendingReceiveOrders += entry.pendingReceiveOrders;
      return acc;
    },
    { orders: 0, totalAmount: 0, paidAmount: 0, returnedAmount: 0, outstandingPayables: 0, pendingReceiveOrders: 0 }
  );

  const serviceStatusCounts = serviceJobs.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});

  const serviceByShopMap = new Map(
    shops.map((shop) => [
      shop.id,
      {
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        jobs: 0,
        labourTotal: 0,
        partsTotal: 0,
        grandTotal: 0,
        openJobs: 0,
        waitingBillJobs: 0,
        byStatus: {} as Record<string, number>
      }
    ])
  );

  for (const row of serviceJobs) {
    const summary = serviceByShopMap.get(row.shopId);
    if (!summary) continue;
    summary.jobs += 1;
    summary.labourTotal += toNumber(row.laborTotal);
    summary.partsTotal += toNumber(row.partsTotal);
    summary.grandTotal += toNumber(row.grandTotal);
    summary.byStatus[row.status] = (summary.byStatus[row.status] ?? 0) + 1;
    if (!['DELIVERED', 'CANCELLED'].includes(row.status)) {
      summary.openJobs += 1;
    }
    if (row.status === 'WAITING_BILL') {
      summary.waitingBillJobs += 1;
    }
  }

  const serviceByShop = Array.from(serviceByShopMap.values());
  const serviceSummary = serviceByShop.reduce(
    (acc, entry) => {
      acc.jobs += entry.jobs;
      acc.labourTotal += entry.labourTotal;
      acc.partsTotal += entry.partsTotal;
      acc.grandTotal += entry.grandTotal;
      acc.openJobs += entry.openJobs;
      acc.waitingBillJobs += entry.waitingBillJobs;
      return acc;
    },
    { jobs: 0, labourTotal: 0, partsTotal: 0, grandTotal: 0, openJobs: 0, waitingBillJobs: 0 }
  );

  const inventoryByShopMap = new Map(
    shops.map((shop) => [
      shop.id,
      {
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        stockLines: 0,
        totalUnits: 0,
        totalReservedUnits: 0,
        lowStockLines: 0
      }
    ])
  );

  const lowStockItems = inventoryStocks
    .filter((row) => row.part.reorderLevel > 0 && row.quantity <= row.part.reorderLevel)
    .map((row) => ({
      shopId: row.shopId,
      shop: shopLabelById.get(row.shopId) ?? row.shopId,
      partCode: row.part.code,
      partName: row.part.name,
      stock: row.quantity,
      reorderLevel: row.part.reorderLevel
    }))
    .sort((left, right) => left.stock - right.stock || left.partCode.localeCompare(right.partCode))
    .slice(0, 12);

  for (const row of inventoryStocks) {
    const summary = inventoryByShopMap.get(row.shopId);
    if (!summary) continue;
    summary.stockLines += 1;
    summary.totalUnits += toNumber(row.quantity);
    summary.totalReservedUnits += toNumber(row.reserved);
    if (row.part.reorderLevel > 0 && row.quantity <= row.part.reorderLevel) {
      summary.lowStockLines += 1;
    }
  }

  const inventoryByShop = Array.from(inventoryByShopMap.values());
  const inventorySummary = inventoryByShop.reduce(
    (acc, entry) => {
      acc.stockLines += entry.stockLines;
      acc.totalUnits += entry.totalUnits;
      acc.totalReservedUnits += entry.totalReservedUnits;
      acc.lowStockLines += entry.lowStockLines;
      return acc;
    },
    { stockLines: 0, totalUnits: 0, totalReservedUnits: 0, lowStockLines: 0 }
  );

  const transferByShopMap = new Map(
    shops.map((shop) => [
      shop.id,
      {
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        incomingOpen: 0,
        outgoingOpen: 0
      }
    ])
  );

  const transferSummary = transferRequests.reduce(
    (acc, row) => {
      if (shopIds.includes(row.fromShopId) && !['RECEIVED', 'CANCELLED', 'REJECTED'].includes(row.status)) {
        acc.outgoingOpen += 1;
        const summary = transferByShopMap.get(row.fromShopId);
        if (summary) {
          summary.outgoingOpen += 1;
        }
      }
      if (shopIds.includes(row.toShopId) && !['RECEIVED', 'CANCELLED', 'REJECTED'].includes(row.status)) {
        acc.incomingOpen += 1;
        const summary = transferByShopMap.get(row.toShopId);
        if (summary) {
          summary.incomingOpen += 1;
        }
      }
      return acc;
    },
    { incomingOpen: 0, outgoingOpen: 0 }
  );

  return {
    access: {
      visibilityMode: accessibleShopIds.length === shopIds.length ? 'selected-scope-with-full-user-visibility' : 'selected-scope-with-user-control',
      userAccessibleShopCount: Array.from(new Set(accessibleShopIds)).length,
      selectedShopCount: shopIds.length,
      scopeAlreadyFilteredForUser: true
    },
    shops: shops.map((shop) => `${shop.code} - ${shop.name}`),
    range: {
      from: scope.from ?? null,
      to: scope.to ?? null
    },
    sales: {
      invoices: salesSummary.invoices,
      netTotal: salesSummary.netTotal,
      paidTotal: salesSummary.paidTotal,
      dueTotal: salesSummary.dueTotal,
      discountTotal: salesSummary.discountTotal,
      collectionPct: roundMetric(salesSummary.netTotal ? (salesSummary.paidTotal / salesSummary.netTotal) * 100 : 0),
      duePct: roundMetric(salesSummary.netTotal ? (salesSummary.dueTotal / salesSummary.netTotal) * 100 : 0),
      byShop: salesByShop.map((entry) => ({
        ...entry,
        collectionPct: roundMetric(entry.netTotal ? (entry.paidTotal / entry.netTotal) * 100 : 0),
        duePct: roundMetric(entry.netTotal ? (entry.dueTotal / entry.netTotal) * 100 : 0),
        netContributionPct: roundMetric(salesSummary.netTotal ? (entry.netTotal / salesSummary.netTotal) * 100 : 0)
      }))
    },
    purchases: {
      orders: purchaseSummary.orders,
      totalAmount: purchaseSummary.totalAmount,
      paidAmount: purchaseSummary.paidAmount,
      returnedAmount: purchaseSummary.returnedAmount,
      outstandingPayables: purchaseSummary.outstandingPayables,
      pendingReceiveOrders: purchaseSummary.pendingReceiveOrders,
      paymentCoveragePct: roundMetric(purchaseSummary.totalAmount ? (purchaseSummary.paidAmount / purchaseSummary.totalAmount) * 100 : 0),
      byShop: purchaseByShop.map((entry) => ({
        ...entry,
        paymentCoveragePct: roundMetric(entry.totalAmount ? (entry.paidAmount / entry.totalAmount) * 100 : 0),
        spendContributionPct: roundMetric(purchaseSummary.totalAmount ? (entry.totalAmount / purchaseSummary.totalAmount) * 100 : 0)
      }))
    },
    services: {
      jobs: serviceSummary.jobs,
      labourTotal: serviceSummary.labourTotal,
      partsTotal: serviceSummary.partsTotal,
      grandTotal: serviceSummary.grandTotal,
      openJobs: serviceSummary.openJobs,
      waitingBillJobs: serviceSummary.waitingBillJobs,
      byStatus: serviceStatusCounts,
      byShop: serviceByShop.map((entry) => ({
        ...entry,
        labourMixPct: roundMetric(entry.grandTotal ? (entry.labourTotal / entry.grandTotal) * 100 : 0),
        revenueContributionPct: roundMetric(serviceSummary.grandTotal ? (entry.grandTotal / serviceSummary.grandTotal) * 100 : 0)
      }))
    },
    inventory: {
      stockLines: inventorySummary.stockLines,
      totalUnits: inventorySummary.totalUnits,
      lowStockLines: inventorySummary.lowStockLines,
      totalReservedUnits: inventorySummary.totalReservedUnits,
      byShop: inventoryByShop.map((entry) => ({
        ...entry,
        lowStockSharePct: roundMetric(inventorySummary.lowStockLines ? (entry.lowStockLines / inventorySummary.lowStockLines) * 100 : 0)
      })),
      lowStockItems
    },
    transfers: {
      ...transferSummary,
      byShop: Array.from(transferByShopMap.values())
    },
    topSoldParts: Array.from(topPartsMap.values())
      .sort((left, right) => right.qty - left.qty || right.amount - left.amount)
      .slice(0, 10),
    topSoldLabour: Array.from(topLabourMap.values())
      .sort((left, right) => right.amount - left.amount || right.qty - left.qty)
      .slice(0, 10)
  };
}

export const aiRouter = Router();
aiRouter.use(authRequired, requirePermission(PERMISSIONS.REPORT_VIEW));
aiRouter.use((req, _res, next) => {
  try {
    assertAiAssistantAccess(req.user);
    next();
  } catch (error) {
    next(error);
  }
});

aiRouter.get(
  '/models',
  asyncHandler(async (_req, res) => {
    const models = await prisma.aiModelConfig.findMany({
      where: { isActive: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        provider: true,
        model: true,
        baseUrl: true,
        isDefault: true
      }
    });
    res.json(models.map(sanitizeAiModel));
  })
);

aiRouter.post(
  '/transcribe',
  validateBody(aiTranscriptionSchema),
  asyncHandler(async (req, res) => {
    const payload = req.body as z.infer<typeof aiTranscriptionSchema>;
    const model = await resolveTranscriptionModel(payload.modelConfigId);
    const transcription = await transcribeWithOpenAi(model, payload);
    res.json(transcription);
  })
);

aiRouter.get(
  '/operations-sessions',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const archivedQuery = String(req.query.archived ?? '').trim().toLowerCase();
    const showArchived = archivedQuery === '1' || archivedQuery === 'true' || archivedQuery === 'yes';
    const includeArchivedQuery = String(req.query.includeArchived ?? '').trim().toLowerCase();
    const includeArchived = includeArchivedQuery === '1' || includeArchivedQuery === 'true' || includeArchivedQuery === 'yes';
    const searchQuery = String(req.query.q ?? '').trim();

    const sessions = await prisma.aiConversationSession.findMany({
      where: {
        userId: req.user.id,
        kind: AiConversationKind.OPERATIONS,
        ...(includeArchived ? {} : { archivedAt: showArchived ? { not: null } : null }),
        ...(searchQuery
          ? {
              OR: [
                { name: { contains: searchQuery, mode: 'insensitive' } },
                {
                  messages: {
                    some: {
                      content: { contains: searchQuery, mode: 'insensitive' }
                    }
                  }
                }
              ]
            }
          : {})
      },
      include: {
        modelConfig: {
          select: {
            id: true,
            name: true,
            provider: true,
            model: true,
            baseUrl: true,
            isDefault: true
          }
        },
        _count: {
          select: { messages: true }
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            role: true,
            content: true,
            createdAt: true
          }
        }
      },
      orderBy: includeArchived
        ? [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }]
        : showArchived
          ? [{ archivedAt: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }]
          : [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
      take: searchQuery ? 120 : 40
    });
    const visibleSessions = sessions.filter((session) =>
      canAccessOperationsScope(req.user!, {
        shopIds: session.scopeShopIds
      })
    );

    res.json(visibleSessions.map(sanitizeOperationsSessionSummary));
  })
);

aiRouter.post(
  '/operations-sessions',
  validateBody(aiOperationsSessionCreateSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiOperationsSessionCreateSchema>;
    assertOperationsScopeAccess(req.user, payload.scope);

    const modelConfig = payload.modelConfigId ? await resolveActiveModel(payload.modelConfigId) : null;

    const session = await prisma.aiConversationSession.create({
      data: {
        userId: req.user.id,
        name: payload.name,
        kind: AiConversationKind.OPERATIONS,
        modelConfigId: modelConfig?.id ?? null,
        scopeShopIds: payload.scope.shopIds,
        scopeFrom: payload.scope.from ? new Date(payload.scope.from) : null,
        scopeTo: payload.scope.to ? new Date(payload.scope.to) : null
      }
    });

    const createdSession = await getOperationsSessionRecord(session.id, req.user.id);
    res.status(201).json(sanitizeOperationsSessionDetail(createdSession));
  })
);

aiRouter.get(
  '/operations-sessions/:sessionId',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getOperationsSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    res.json(sanitizeOperationsSessionDetail(session));
  })
);

aiRouter.patch(
  '/operations-sessions/:sessionId',
  validateBody(aiOperationsSessionUpdateSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiOperationsSessionUpdateSchema>;
    const currentSession = await getOperationsSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, currentSession);

    if (payload.scope) {
      assertOperationsScopeAccess(req.user, payload.scope);
    }

    const resolvedModelId =
      payload.modelConfigId === null
        ? null
        : payload.modelConfigId
          ? (await resolveActiveModel(payload.modelConfigId)).id
          : currentSession.modelConfigId;

    await prisma.aiConversationSession.update({
      where: { id: currentSession.id },
      data: {
        name: payload.name ?? currentSession.name,
        isPinned: payload.isPinned ?? currentSession.isPinned,
        modelConfigId: resolvedModelId,
        scopeShopIds: payload.scope?.shopIds ?? currentSession.scopeShopIds,
        scopeFrom: payload.scope?.from ? new Date(payload.scope.from) : payload.scope ? null : currentSession.scopeFrom,
        scopeTo: payload.scope?.to ? new Date(payload.scope.to) : payload.scope ? null : currentSession.scopeTo
      }
    });

    const updatedSession = await getOperationsSessionRecordWithOptions(currentSession.id, req.user.id, {
      includeArchived: true
    });
    res.json(sanitizeOperationsSessionDetail(updatedSession));
  })
);

aiRouter.post(
  '/operations-sessions/:sessionId/archive',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getOperationsSessionRecord(req.params.sessionId, req.user.id);
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.update({
      where: { id: session.id },
      data: {
        archivedAt: new Date(),
        isPinned: false,
        updatedAt: new Date()
      }
    });

    res.status(204).send();
  })
);

aiRouter.post(
  '/operations-sessions/:sessionId/restore',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getOperationsSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.update({
      where: { id: session.id },
      data: {
        archivedAt: null,
        updatedAt: new Date()
      }
    });

    const restoredSession = await getOperationsSessionRecord(req.params.sessionId, req.user.id);
    res.json(sanitizeOperationsSessionDetail(restoredSession));
  })
);

aiRouter.delete(
  '/operations-sessions/:sessionId',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getOperationsSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.delete({
      where: { id: session.id }
    });

    res.status(204).send();
  })
);

aiRouter.post(
  '/operations-sessions/:sessionId/messages',
  validateBody(aiOperationsSessionMessageSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiOperationsSessionMessageSchema>;
    const session = await getOperationsSessionRecord(req.params.sessionId, req.user.id);
    assertOperationsSessionAccessible(req.user, session);
    const modelConfig = await resolveActiveModel(session.modelConfigId ?? undefined);
    const accessibleShopIds = req.user.roles.includes('System Admin') ? session.scopeShopIds : req.user.shopIds;
    const snapshot = await buildOperationsSnapshot(accessibleShopIds, {
      shopIds: session.scopeShopIds,
      from: session.scopeFrom?.toISOString(),
      to: session.scopeTo?.toISOString()
    });
    const conversationMessages: ConversationMessage[] = [
      ...session.messages
        .slice(-18)
        .map((entry) => ({
          role: toConversationRole(entry.role),
          content: entry.content
        })),
      { role: 'user', content: payload.prompt }
    ];

    await prisma.$transaction([
      prisma.aiConversationSession.update({
        where: { id: session.id },
        data: { updatedAt: new Date() }
      }),
      prisma.aiConversationMessage.create({
        data: {
          sessionId: session.id,
          role: AiConversationMessageRole.USER,
          content: payload.prompt
        }
      })
    ]);

    const reply = await sendAiMessage(modelConfig, conversationMessages, buildOperationsContextPrompt(snapshot), 'operations');

    if (!reply) {
      throw new HttpError(502, 'AI provider returned an empty response.');
    }

    await prisma.$transaction([
      prisma.aiConversationSession.update({
        where: { id: session.id },
        data: {
          updatedAt: new Date(),
          modelConfigId: modelConfig.id
        }
      }),
      prisma.aiConversationMessage.create({
        data: {
          sessionId: session.id,
          role: AiConversationMessageRole.ASSISTANT,
          content: reply
        }
      })
    ]);

    const updatedSession = await getOperationsSessionRecord(session.id, req.user.id);

    res.json({
      model: sanitizeAiModel(modelConfig),
      snapshot,
      reply,
      session: sanitizeOperationsSessionDetail(updatedSession)
    });
  })
);

aiRouter.get(
  '/report-sessions',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const archivedQuery = String(req.query.archived ?? '').trim().toLowerCase();
    const showArchived = archivedQuery === '1' || archivedQuery === 'true' || archivedQuery === 'yes';
    const includeArchivedQuery = String(req.query.includeArchived ?? '').trim().toLowerCase();
    const includeArchived = includeArchivedQuery === '1' || includeArchivedQuery === 'true' || includeArchivedQuery === 'yes';
    const searchQuery = String(req.query.q ?? '').trim();

    const sessions = await prisma.aiConversationSession.findMany({
      where: {
        userId: req.user.id,
        kind: { in: [...REPORT_SESSION_KINDS] },
        ...(includeArchived ? {} : { archivedAt: showArchived ? { not: null } : null }),
        ...(searchQuery
          ? {
              OR: [
                { name: { contains: searchQuery, mode: 'insensitive' } },
                {
                  messages: {
                    some: {
                      content: { contains: searchQuery, mode: 'insensitive' }
                    }
                  }
                }
              ]
            }
          : {})
      },
      include: {
        modelConfig: {
          select: {
            id: true,
            name: true,
            provider: true,
            model: true,
            baseUrl: true,
            isDefault: true
          }
        },
        _count: {
          select: { messages: true }
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            role: true,
            content: true,
            createdAt: true
          }
        }
      },
      orderBy: includeArchived
        ? [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }]
        : showArchived
          ? [{ archivedAt: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }]
          : [{ isPinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
      take: searchQuery ? 160 : 80
    });

    const visibleSessions = sessions.filter((session) =>
      canAccessOperationsScope(req.user!, {
        shopIds: session.scopeShopIds
      })
    );

    res.json(visibleSessions.map(sanitizeReportSessionSummary));
  })
);

aiRouter.post(
  '/report-sessions',
  validateBody(aiReportSessionCreateSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiReportSessionCreateSchema>;
    assertOperationsScopeAccess(req.user, payload.scope);

    const modelConfig = payload.modelConfigId ? await resolveActiveModel(payload.modelConfigId) : null;
    const createdAt = payload.createdAt ? new Date(payload.createdAt) : undefined;
    const updatedAt = payload.updatedAt ? new Date(payload.updatedAt) : createdAt;

    const session = await prisma.aiConversationSession.create({
      data: {
        userId: req.user.id,
        name: payload.name,
        kind: toAiConversationKind(payload.assistant),
        modelConfigId: modelConfig?.id ?? null,
        scopeShopIds: payload.scope.shopIds,
        scopeFrom: payload.scope.from ? new Date(payload.scope.from) : null,
        scopeTo: payload.scope.to ? new Date(payload.scope.to) : null,
        ...(createdAt ? { createdAt } : {}),
        ...(updatedAt ? { updatedAt } : {}),
        ...(payload.messages?.length
          ? {
              messages: {
                create: payload.messages.map((entry) => ({
                  role: entry.role === 'user' ? AiConversationMessageRole.USER : AiConversationMessageRole.ASSISTANT,
                  content: entry.content,
                  ...(entry.createdAt ? { createdAt: new Date(entry.createdAt) } : {})
                }))
              }
            }
          : {})
      }
    });

    const createdSession = await getReportSessionRecordWithOptions(session.id, req.user.id, {
      includeArchived: true
    });
    res.status(201).json(sanitizeReportSessionDetail(createdSession));
  })
);

aiRouter.get(
  '/report-sessions/:sessionId',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getReportSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    res.json(sanitizeReportSessionDetail(session));
  })
);

aiRouter.patch(
  '/report-sessions/:sessionId',
  validateBody(aiReportSessionUpdateSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiReportSessionUpdateSchema>;
    const currentSession = await getReportSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, currentSession);

    if (payload.scope) {
      assertOperationsScopeAccess(req.user, payload.scope);
    }

    const resolvedModelId =
      payload.modelConfigId === null
        ? null
        : payload.modelConfigId
          ? (await resolveActiveModel(payload.modelConfigId)).id
          : currentSession.modelConfigId;

    await prisma.aiConversationSession.update({
      where: { id: currentSession.id },
      data: {
        name: payload.name ?? currentSession.name,
        isPinned: payload.isPinned ?? currentSession.isPinned,
        modelConfigId: resolvedModelId,
        scopeShopIds: payload.scope?.shopIds ?? currentSession.scopeShopIds,
        scopeFrom: payload.scope?.from ? new Date(payload.scope.from) : payload.scope ? null : currentSession.scopeFrom,
        scopeTo: payload.scope?.to ? new Date(payload.scope.to) : payload.scope ? null : currentSession.scopeTo
      }
    });

    const updatedSession = await getReportSessionRecordWithOptions(currentSession.id, req.user.id, {
      includeArchived: true
    });
    res.json(sanitizeReportSessionDetail(updatedSession));
  })
);

aiRouter.post(
  '/report-sessions/:sessionId/archive',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getReportSessionRecord(req.params.sessionId, req.user.id);
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.update({
      where: { id: session.id },
      data: {
        archivedAt: new Date(),
        isPinned: false,
        updatedAt: new Date()
      }
    });

    res.status(204).send();
  })
);

aiRouter.post(
  '/report-sessions/:sessionId/restore',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getReportSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.update({
      where: { id: session.id },
      data: {
        archivedAt: null,
        updatedAt: new Date()
      }
    });

    const restoredSession = await getReportSessionRecord(req.params.sessionId, req.user.id);
    res.json(sanitizeReportSessionDetail(restoredSession));
  })
);

aiRouter.delete(
  '/report-sessions/:sessionId',
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const session = await getReportSessionRecordWithOptions(req.params.sessionId, req.user.id, {
      includeArchived: true
    });
    assertOperationsSessionAccessible(req.user, session);
    await prisma.aiConversationSession.delete({
      where: { id: session.id }
    });

    res.status(204).send();
  })
);

aiRouter.post(
  '/report-sessions/:sessionId/messages',
  validateBody(aiReportSessionMessageSchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const payload = req.body as z.infer<typeof aiReportSessionMessageSchema>;
    const session = await getReportSessionRecord(req.params.sessionId, req.user.id);
    assertOperationsSessionAccessible(req.user, session);

    const nextScope = {
      shopIds: payload.scope?.shopIds ?? session.scopeShopIds,
      from: payload.scope ? payload.scope.from : session.scopeFrom?.toISOString(),
      to: payload.scope ? payload.scope.to : session.scopeTo?.toISOString()
    };
    assertOperationsScopeAccess(req.user, nextScope);

    const resolvedModelId = payload.modelConfigId ?? session.modelConfigId ?? undefined;
    const modelConfig = await resolveActiveModel(resolvedModelId);

    const conversationMessages: ConversationMessage[] = [
      ...session.messages
        .slice(-18)
        .map((entry) => ({
          role: toConversationRole(entry.role),
          content: entry.content
        })),
      {
        role: 'user',
        content: payload.promptSuffix?.trim()
          ? `${payload.prompt}\n\n${payload.promptSuffix.trim()}`
          : payload.prompt
      }
    ];

    await prisma.$transaction([
      prisma.aiConversationSession.update({
        where: { id: session.id },
        data: {
          updatedAt: new Date(),
          modelConfigId: modelConfig.id,
          scopeShopIds: nextScope.shopIds,
          scopeFrom: nextScope.from ? new Date(nextScope.from) : null,
          scopeTo: nextScope.to ? new Date(nextScope.to) : null
        }
      }),
      prisma.aiConversationMessage.create({
        data: {
          sessionId: session.id,
          role: AiConversationMessageRole.USER,
          content: payload.prompt
        }
      })
    ]);

    let reply = '';
    let snapshot: Record<string, unknown> | null = null;

    if (session.kind === AiConversationKind.REPORT) {
      if (!payload.context) {
        throw new HttpError(400, 'Report context is required for report assistant sessions.');
      }
      reply = await sendAiMessage(modelConfig, conversationMessages, buildUserContextPrompt(payload.context), 'report');
    } else {
      const accessibleShopIds = req.user.roles.includes('System Admin') ? nextScope.shopIds : req.user.shopIds;
      snapshot = await buildOperationsSnapshot(accessibleShopIds, nextScope);
      reply = await sendAiMessage(modelConfig, conversationMessages, buildOperationsContextPrompt(snapshot), 'operations');
    }

    if (!reply) {
      throw new HttpError(502, 'AI provider returned an empty response.');
    }

    await prisma.$transaction([
      prisma.aiConversationSession.update({
        where: { id: session.id },
        data: {
          updatedAt: new Date(),
          modelConfigId: modelConfig.id
        }
      }),
      prisma.aiConversationMessage.create({
        data: {
          sessionId: session.id,
          role: AiConversationMessageRole.ASSISTANT,
          content: reply
        }
      })
    ]);

    const updatedSession = await getReportSessionRecord(session.id, req.user.id);

    res.json({
      model: sanitizeAiModel(modelConfig),
      snapshot,
      reply,
      session: sanitizeReportSessionDetail(updatedSession)
    });
  })
);

aiRouter.post(
  '/chat',
  validateBody(aiChatSchema),
  asyncHandler(async (req, res) => {
    const payload = req.body as z.infer<typeof aiChatSchema>;
    const conversationMessages: ConversationMessage[] = payload.messages.map((message) => ({
      role: message.role,
      content: message.content
    }));
    const modelConfig = await resolveActiveModel(payload.modelConfigId);
    const contextPrompt = buildUserContextPrompt(payload.context);
    const reply = await sendAiMessage(modelConfig, conversationMessages, contextPrompt, 'report');

    if (!reply) {
      throw new HttpError(502, 'AI provider returned an empty response.');
    }

    res.json({
      model: sanitizeAiModel(modelConfig),
      reply
    });
  })
);

aiRouter.post(
  '/operations-chat',
  validateBody(aiOperationsChatSchema),
  asyncHandler(async (req, res) => {
    const payload = req.body as z.infer<typeof aiOperationsChatSchema>;
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }
    const conversationMessages: ConversationMessage[] = payload.messages.map((message) => ({
      role: message.role,
      content: message.content
    }));
    const modelConfig = await resolveActiveModel(payload.modelConfigId);
    assertOperationsScopeAccess(req.user, payload.scope);
    const accessibleShopIds = req.user.roles.includes('System Admin') ? payload.scope.shopIds : req.user.shopIds;
    const snapshot = await buildOperationsSnapshot(accessibleShopIds, payload.scope);
    const contextPrompt = buildOperationsContextPrompt(snapshot);
    const reply = await sendAiMessage(modelConfig, conversationMessages, contextPrompt, 'operations');

    if (!reply) {
      throw new HttpError(502, 'AI provider returned an empty response.');
    }

    res.json({
      model: sanitizeAiModel(modelConfig),
      snapshot,
      reply
    });
  })
);
