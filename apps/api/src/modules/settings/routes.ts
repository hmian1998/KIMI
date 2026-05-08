import { Router } from 'express';
import { z } from 'zod';
import { AiProvider } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { HttpError } from '../../utils/errors.js';
import { createPlatformBackupSnapshot, getPlatformBackupStatus } from '../../utils/platform-backup.js';
import { PERMISSIONS } from '../../utils/permissions.js';

const logQuery = z.object({
  shopId: z.string().uuid().optional(),
  module: z.string().trim().min(2).max(80).optional(),
  action: z.string().trim().min(2).max(120).optional(),
  entity: z.string().trim().min(2).max(120).optional(),
  userId: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(240).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200)
});

const aiProviderSchema = z.nativeEnum(AiProvider);

const aiModelParamsSchema = z.object({
  id: z.string().uuid()
});

const aiModelCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  provider: aiProviderSchema,
  model: z.string().trim().min(1).max(200),
  apiKey: z.string().trim().max(500).optional(),
  baseUrl: z.string().trim().max(500).optional(),
  systemPrompt: z.string().trim().max(6000).optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional()
});

const aiModelUpdateSchema = aiModelCreateSchema.partial().extend({
  clearApiKey: z.boolean().optional()
}).refine((value) => Object.keys(value).length > 0, 'At least one field is required.');

const backupSnapshotCreateSchema = z.object({
  note: z.string().trim().max(240).optional()
});

function sanitizeAiModelConfig(model: {
  id: string;
  name: string;
  provider: AiProvider;
  model: string;
  baseUrl: string | null;
  systemPrompt: string | null;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  apiKey?: string | null;
}) {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    systemPrompt: model.systemPrompt,
    isActive: model.isActive,
    isDefault: model.isDefault,
    hasApiKey: Boolean(model.apiKey && model.apiKey.trim().length > 0),
    createdAt: model.createdAt,
    updatedAt: model.updatedAt
  };
}

function resolveAuditModule(entity: string) {
  if (entity.startsWith('Dashboard')) return 'Dashboard';
  if (entity === 'Shop' || entity === 'AiModelConfig' || entity === 'PlatformBackupSnapshot') return 'Settings';
  if (entity.startsWith('Ai') || entity === 'AiConversationSession') return 'AI';
  if (entity.startsWith('Attendance') || entity.startsWith('Employee') || entity.startsWith('Leave') || entity.startsWith('Payroll'))
    return 'HR';
  if (entity.startsWith('Service')) return 'Services';
  if (entity.startsWith('Sale') || entity === 'CustomerAdvancePayment') return 'Sales';
  if (entity.startsWith('Purchase') || entity === 'Supplier') return 'Purchases';
  if (entity.startsWith('Inventory') || entity.startsWith('Part') || entity.startsWith('Stock') || entity.startsWith('Scrap'))
    return 'Inventory';
  if (entity.startsWith('InterShopRequest') || entity.startsWith('Transfer')) return 'Transfers';
  if (entity.startsWith('Warranty')) return 'Warranty';
  if (
    entity.startsWith('Treasury') ||
    entity.startsWith('Financial') ||
    entity.startsWith('Expense') ||
    entity.startsWith('ManualVoucher') ||
    entity === 'DailyClosing' ||
    entity === 'FinancialPeriodLock'
  ) {
    return 'Finance';
  }
  if (entity === 'User' || entity === 'RoleProfile' || entity === 'ApprovalRequest') return 'Administration';
  if (entity.startsWith('Online') || entity === 'IntegrationConfig') return 'Online';
  return 'Operations';
}

export const settingsRouter = Router();
settingsRouter.use(authRequired, requirePermission(PERMISSIONS.SETTINGS_MANAGE));

function assertSystemAdmin(user: { roles: string[] } | undefined) {
  if (!user?.roles.includes('System Admin')) {
    throw new HttpError(403, 'Only System Admin can manage platform backups.');
  }
}

settingsRouter.get('/app-config', (_req, res) => {
  res.json({
    appMode: env.APP_MODE,
    clientUrl: env.CLIENT_URL,
    smsProvider: env.SMS_PROVIDER,
    defaultCurrency: env.DEFAULT_CURRENCY,
    onlineStoreUrl: env.ONLINE_STORE_URL
  });
});

settingsRouter.get(
  '/backup-status',
  asyncHandler(async (req, res) => {
    assertSystemAdmin(req.user);
    const status = await getPlatformBackupStatus();
    res.json(status);
  })
);

settingsRouter.post(
  '/backup-snapshots',
  validateBody(backupSnapshotCreateSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdmin(req.user);

    const payload = req.body as z.infer<typeof backupSnapshotCreateSchema>;
    const snapshot = await createPlatformBackupSnapshot(prisma, {
      actor: req.user
        ? {
            userId: req.user.id,
            username: req.user.username,
            fullName: req.user.fullName ?? null
          }
        : null,
      note: payload.note?.trim() || null
    });

    await audit(prisma, {
      userId: req.user?.id,
      action: 'PLATFORM_BACKUP_CREATED',
      entity: 'PlatformBackupSnapshot',
      entityId: snapshot.id,
      details: {
        fileName: snapshot.fileName,
        note: snapshot.note,
        rowCount: snapshot.rowCount,
        tableCount: snapshot.tableCount,
        checksumSha256: snapshot.checksumSha256,
        verifiedAt: snapshot.verifiedAt,
        coverageScope: snapshot.coverage?.scope,
        snapshotPath: snapshot.filePath
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? undefined
    });

    res.status(201).json(snapshot);
  })
);

settingsRouter.get(
  '/audit-logs',
  validateQuery(logQuery),
  asyncHandler(async (req, res) => {
    const { shopId, module, action, entity, userId, search, limit } = req.query as unknown as z.infer<typeof logQuery>;
    const needsLocalFilter = Boolean(module || search);
    const fetchLimit = needsLocalFilter ? Math.min(limit * 5, 1000) : limit;
    const logs = await prisma.auditLog.findMany({
      where: {
        ...(shopId ? { shopId } : {}),
        ...(action ? { action } : {}),
        ...(entity ? { entity } : {}),
        ...(userId ? { userId } : {})
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        shop: {
          select: {
            id: true,
            code: true,
            name: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: fetchLimit
    });

    const normalizedSearch = search?.trim().toLowerCase() || '';
    const rows = logs
      .map((log) => {
        const auditModule = resolveAuditModule(log.entity);
        return {
          id: log.id,
          createdAt: log.createdAt,
          action: log.action,
          entity: log.entity,
          entityId: log.entityId,
          module: auditModule,
          details: log.details,
          ipAddress: log.ipAddress,
          userAgent: log.userAgent,
          user: log.user,
          shop: log.shop
        };
      })
      .filter((row) => {
        if (module && row.module !== module) {
          return false;
        }
        if (!normalizedSearch) {
          return true;
        }

        return [
          row.action,
          row.entity,
          row.entityId,
          row.module,
          row.user?.fullName,
          row.user?.username,
          row.shop?.code,
          row.shop?.name,
          JSON.stringify(row.details ?? {})
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(normalizedSearch);
      });

    const limitedRows = rows.slice(0, limit);
    const summary = {
      totalRows: limitedRows.length,
      uniqueUsers: new Set(limitedRows.map((row) => row.user?.id).filter(Boolean)).size,
      uniqueShops: new Set(limitedRows.map((row) => row.shop?.id).filter(Boolean)).size,
      modules: Array.from(
        limitedRows.reduce((map, row) => {
          map.set(row.module, (map.get(row.module) ?? 0) + 1);
          return map;
        }, new Map<string, number>())
      )
        .map(([name, count]) => ({ name, count }))
        .sort((left, right) => right.count - left.count),
      actions: Array.from(
        limitedRows.reduce((map, row) => {
          map.set(row.action, (map.get(row.action) ?? 0) + 1);
          return map;
        }, new Map<string, number>())
      )
        .map(([name, count]) => ({ name, count }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 10),
      entities: Array.from(
        limitedRows.reduce((map, row) => {
          map.set(row.entity, (map.get(row.entity) ?? 0) + 1);
          return map;
        }, new Map<string, number>())
      )
        .map(([name, count]) => ({ name, count }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 10)
    };

    res.json({
      rows: limitedRows,
      summary,
      filters: {
        modules: Array.from(new Set(rows.map((row) => row.module))).sort(),
        actions: Array.from(new Set(rows.map((row) => row.action))).sort(),
        entities: Array.from(new Set(rows.map((row) => row.entity))).sort()
      }
    });
  })
);

settingsRouter.get(
  '/ai-models',
  asyncHandler(async (_req, res) => {
    const configs = await prisma.aiModelConfig.findMany({
      orderBy: [{ isDefault: 'desc' }, { isActive: 'desc' }, { name: 'asc' }]
    });
    res.json(configs.map(sanitizeAiModelConfig));
  })
);

settingsRouter.post(
  '/ai-models',
  validateBody(aiModelCreateSchema),
  asyncHandler(async (req, res) => {
    const payload = req.body as z.infer<typeof aiModelCreateSchema>;
    const nextApiKey = payload.apiKey?.trim() || null;
    const nextBaseUrl = payload.baseUrl?.trim() || null;
    const nextSystemPrompt = payload.systemPrompt?.trim() || null;

    const created = await prisma.$transaction(async (tx) => {
      if (payload.isDefault) {
        await tx.aiModelConfig.updateMany({ data: { isDefault: false } });
      }
      const createdModel = await tx.aiModelConfig.create({
        data: {
          name: payload.name.trim(),
          provider: payload.provider,
          model: payload.model.trim(),
          apiKey: nextApiKey,
          baseUrl: nextBaseUrl,
          systemPrompt: nextSystemPrompt,
          isActive: payload.isActive ?? true,
          isDefault: payload.isDefault ?? false
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'AI_MODEL_CREATED',
        entity: 'AiModelConfig',
        entityId: createdModel.id,
        details: {
          name: createdModel.name,
          provider: createdModel.provider,
          model: createdModel.model,
          isDefault: createdModel.isDefault,
          isActive: createdModel.isActive
        }
      });

      return createdModel;
    });

    res.status(201).json(sanitizeAiModelConfig(created));
  })
);

settingsRouter.put(
  '/ai-models/:id',
  validateParams(aiModelParamsSchema),
  validateBody(aiModelUpdateSchema),
  asyncHandler(async (req, res) => {
    const { id } = req.params as z.infer<typeof aiModelParamsSchema>;
    const payload = req.body as z.infer<typeof aiModelUpdateSchema>;
    const existing = await prisma.aiModelConfig.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ message: 'AI model not found.' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (typeof payload.name === 'string') data.name = payload.name.trim();
    if (payload.provider) data.provider = payload.provider;
    if (typeof payload.model === 'string') data.model = payload.model.trim();
    if (typeof payload.baseUrl === 'string') data.baseUrl = payload.baseUrl.trim() || null;
    if (typeof payload.systemPrompt === 'string') data.systemPrompt = payload.systemPrompt.trim() || null;
    if (typeof payload.isActive === 'boolean') data.isActive = payload.isActive;
    if (typeof payload.isDefault === 'boolean') data.isDefault = payload.isDefault;
    if (typeof payload.apiKey === 'string') data.apiKey = payload.apiKey.trim() || null;
    if (payload.clearApiKey) data.apiKey = null;

    const updated = await prisma.$transaction(async (tx) => {
      if (payload.isDefault) {
        await tx.aiModelConfig.updateMany({
          where: { NOT: { id } },
          data: { isDefault: false }
        });
      }
      const updatedModel = await tx.aiModelConfig.update({
        where: { id },
        data
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'AI_MODEL_UPDATED',
        entity: 'AiModelConfig',
        entityId: updatedModel.id,
        details: {
          previousName: existing.name,
          nextName: updatedModel.name,
          provider: updatedModel.provider,
          model: updatedModel.model,
          isDefault: updatedModel.isDefault,
          isActive: updatedModel.isActive
        }
      });

      return updatedModel;
    });

    res.json(sanitizeAiModelConfig(updated));
  })
);

settingsRouter.delete(
  '/ai-models/:id',
  validateParams(aiModelParamsSchema),
  asyncHandler(async (req, res) => {
    const { id } = req.params as z.infer<typeof aiModelParamsSchema>;
    await prisma.$transaction(async (tx) => {
      const existing = await tx.aiModelConfig.findUnique({ where: { id } });
      if (!existing) {
        throw new Error('AI model not found.');
      }

      await tx.aiModelConfig.delete({ where: { id } });
      await audit(tx, {
        userId: req.user?.id,
        action: 'AI_MODEL_DELETED',
        entity: 'AiModelConfig',
        entityId: id,
        details: {
          name: existing.name,
          provider: existing.provider,
          model: existing.model
        }
      });
    });
    res.status(204).send();
  })
);
