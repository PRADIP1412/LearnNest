import { z } from 'zod';
import { INVOICE_STATUSES } from '../../models/Invoice.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

export const invoiceIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const generateInvoicesSchema = z
  .object({
    enrollmentId: objectIdSchema.optional(),
    batchId: objectIdSchema.optional(),
    feePlanId: objectIdSchema.optional(),
  })
  .strict()
  .refine((val) => Boolean(val.enrollmentId || val.batchId), {
    error: 'Provide either enrollmentId or batchId',
  });

export const listInvoicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  studentId: objectIdSchema.optional(),
  enrollmentId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  overdueOnly: z.coerce.boolean().optional(),
});

export const listDefaultersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  batchId: objectIdSchema.optional(),
  minDaysOverdue: z.coerce.number().int().min(0).optional(),
  search: z.string().trim().max(80).optional(),
});

export const listNotBilledQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  batchId: objectIdSchema.optional(),
  search: z.string().trim().max(80).optional(),
});

export const updateInvoiceSchema = z
  .object({
    discount: z.number().int().min(0).optional(),
    discountReason: z.string().trim().min(3).max(240).optional(),
    waiveFine: z.number().int().min(1).optional(),
    fineWaiveReason: z.string().trim().min(3).max(240).optional(),
  })
  .strict()
  .refine((val) => val.discount !== undefined || val.waiveFine !== undefined, {
    error: 'Provide discount or waiveFine',
  })
  .refine((val) => val.discount === undefined || Boolean(val.discountReason), {
    error: 'A reason is required when setting a discount',
    path: ['discountReason'],
  })
  .refine((val) => val.waiveFine === undefined || Boolean(val.fineWaiveReason), {
    error: 'A reason is required when waiving a late fine',
    path: ['fineWaiveReason'],
  });
