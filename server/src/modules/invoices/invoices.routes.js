import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import {
  generateInvoicesController,
  listDefaultersController,
  listInvoicesController,
  listNotBilledController,
  updateInvoiceController,
} from './invoices.controller.js';
import {
  generateInvoicesSchema,
  invoiceIdParamsSchema,
  listDefaultersQuerySchema,
  listInvoicesQuerySchema,
  listNotBilledQuerySchema,
  updateInvoiceSchema,
} from './invoices.validation.js';

const router = Router();

// Teachers get 403 on ALL fee endpoints.
router.use(auth, requirePasswordChanged);

router.get(
  '/',
  requireRole('admin', 'student', 'parent'),
  validate({ query: listInvoicesQuerySchema }),
  listInvoicesController
);

router.get(
  '/defaulters',
  requireRole('admin'),
  validate({ query: listDefaultersQuerySchema }),
  listDefaultersController
);

router.get(
  '/not-billed',
  requireRole('admin'),
  validate({ query: listNotBilledQuerySchema }),
  listNotBilledController
);

router.post(
  '/generate',
  requireRole('admin'),
  validate({ body: generateInvoicesSchema }),
  generateInvoicesController
);

router.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: invoiceIdParamsSchema, body: updateInvoiceSchema }),
  updateInvoiceController
);

export default router;
