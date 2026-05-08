import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { authRouter } from '../modules/auth/routes.js';
import { aiRouter } from '../modules/ai/routes.js';
import { communicationsRouter } from '../modules/communications/routes.js';
import { complaintsRouter } from '../modules/communications/complaints.js';
import { customersRouter } from '../modules/customers/routes.js';
import { dashboardRouter } from '../modules/dashboard/routes.js';
import { feedbackRouter } from '../modules/feedback/routes.js';
import { financeRouter } from '../modules/finance/routes.js';
import { hrRouter } from '../modules/hr/routes.js';
import { integrationsRouter } from '../modules/integrations/routes.js';
import { inventoryRouter } from '../modules/inventory/routes.js';
import { onlineRouter } from '../modules/online/routes.js';
import { purchasesRouter } from '../modules/purchases/routes.js';
import { printingRouter } from '../modules/printing/routes.js';
import { reportsRouter } from '../modules/reports/routes.js';
import { salesRouter } from '../modules/sales/routes.js';
import { searchRouter } from '../modules/search/routes.js';
import { servicesRouter } from '../modules/services/routes.js';
import { campaignsRouter } from '../modules/services/campaigns.js';
import { vehicleModelsRouter } from '../modules/services/vehicle-models.js';
import { settingsRouter } from '../modules/settings/routes.js';
import { showroomRouter } from '../modules/showroom/routes.js';
import { shopsRouter } from '../modules/shops/routes.js';
import { suppliersRouter } from '../modules/suppliers/routes.js';
import { transfersRouter } from '../modules/transfers/routes.js';
import { usersRouter } from '../modules/users/routes.js';
import { warrantiesRouter } from '../modules/warranties/routes.js';

export const apiRouter = Router();

apiRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        ok: true,
        api: { ok: true, status: 'ONLINE' },
        database: { ok: true, status: 'ONLINE' },
        checkedAt: new Date().toISOString()
      });
    } catch {
      res.status(503).json({
        ok: false,
        api: { ok: true, status: 'ONLINE' },
        database: {
          ok: false,
          status: 'UNAVAILABLE',
          message: 'Database unavailable. Backend is reachable, but the database is not responding.'
        },
        checkedAt: new Date().toISOString()
      });
    }
  })
);

apiRouter.use('/auth', authRouter);
apiRouter.use('/ai', aiRouter);
apiRouter.use('/shops', shopsRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/customers', customersRouter);
apiRouter.use('/suppliers', suppliersRouter);
apiRouter.use('/inventory', inventoryRouter);
apiRouter.use('/transfers', transfersRouter);
apiRouter.use('/purchases', purchasesRouter);
apiRouter.use('/prints', printingRouter);
apiRouter.use('/sales', salesRouter);
apiRouter.use('/services', servicesRouter);
apiRouter.use('/service-campaigns', campaignsRouter);
apiRouter.use('/vehicle-models', vehicleModelsRouter);
apiRouter.use('/warranties', warrantiesRouter);
apiRouter.use('/finance', financeRouter);
apiRouter.use('/hr', hrRouter);
apiRouter.use('/communications', communicationsRouter);
apiRouter.use('/complaints', complaintsRouter);
apiRouter.use('/feedback', feedbackRouter);
apiRouter.use('/integrations', integrationsRouter);
apiRouter.use('/online', onlineRouter);
apiRouter.use('/reports', reportsRouter);
apiRouter.use('/search', searchRouter);
apiRouter.use('/dashboard', dashboardRouter);
apiRouter.use('/settings', settingsRouter);
apiRouter.use('/showroom', showroomRouter);
