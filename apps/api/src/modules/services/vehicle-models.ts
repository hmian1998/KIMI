import { Router } from 'express';
import { z } from 'zod';
import { toCanonicalVehicleModel, VEHICLE_MODELS } from '../../constants/vehicle-models.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';

export const vehicleModelsRouter = Router();

vehicleModelsRouter.use(authRequired);

const canonicalVehicleModelNameSchema = z.string().trim().min(1).max(120).transform((value, ctx) => {
  const canonical = toCanonicalVehicleModel(value);
  if (!canonical) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Invalid vehicle model "${value}". Allowed: ${VEHICLE_MODELS.join(', ')}`
    });
    return z.NEVER;
  }
  return canonical;
});

const vehicleModelSchema = z.object({
  name: canonicalVehicleModelNameSchema,
  sortOrder: z.coerce.number().int().optional().default(0),
  isActive: z.boolean().optional().default(true)
});

// GET /vehicle-models — all active models (any authenticated user)
vehicleModelsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const models = await prisma.vehicleModel.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }]
    });
    res.json(models);
  })
);

// POST /vehicle-models — create (System Admin only)
vehicleModelsRouter.post(
  '/',
  requireRole(['System Admin'], 'Only System Admin can add vehicle models'),
  validateBody(vehicleModelSchema),
  asyncHandler(async (req, res) => {
    const existing = await prisma.vehicleModel.findUnique({ where: { name: req.body.name } });
    if (existing) throw new HttpError(409, `Vehicle model "${req.body.name}" already exists`);
    const model = await prisma.vehicleModel.create({ data: req.body });
    res.status(201).json(model);
  })
);

// PUT /vehicle-models/:id — update (System Admin only)
vehicleModelsRouter.put(
  '/:id',
  requireRole(['System Admin'], 'Only System Admin can update vehicle models'),
  validateBody(vehicleModelSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await prisma.vehicleModel.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, 'Vehicle model not found');

    const nameChanging = req.body.name && req.body.name !== existing.name;
    if (nameChanging) {
      const conflict = await prisma.vehicleModel.findUnique({ where: { name: req.body.name } });
      if (conflict) throw new HttpError(409, `Name "${req.body.name}" is already in use`);
    }

    const model = await prisma.vehicleModel.update({ where: { id: req.params.id }, data: req.body });

    // Cascade the name change to every place that stores vehicleModel as a string
    if (nameChanging) {
      const oldName = existing.name;
      const newName = req.body.name as string;
      await Promise.all([
        // Scalar string fields — plain updateMany
        prisma.serviceTypeModelPrice.updateMany({
          where: { vehicleModel: oldName },
          data: { vehicleModel: newName }
        }),
        prisma.serviceBooking.updateMany({
          where: { vehicleModel: oldName },
          data: { vehicleModel: newName }
        }),
        prisma.serviceJob.updateMany({
          where: { vehicleModel: oldName },
          data: { vehicleModel: newName }
        }),
        prisma.scrapLedgerEntry.updateMany({
          where: { modelSnapshot: oldName },
          data: { modelSnapshot: newName }
        }),
        // String[] array field — requires raw SQL array_replace
        prisma.$executeRaw`
          UPDATE "Part"
          SET "applicableModels" = array_replace("applicableModels", ${oldName}, ${newName})
          WHERE ${oldName} = ANY("applicableModels")
        `
      ]);
    }

    res.json(model);
  })
);

// DELETE /vehicle-models/:id — System Admin only
vehicleModelsRouter.delete(
  '/:id',
  requireRole(['System Admin'], 'Only System Admin can delete vehicle models'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.vehicleModel.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new HttpError(404, 'Vehicle model not found');
    await prisma.vehicleModel.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);
