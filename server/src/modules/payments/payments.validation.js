import { z } from 'zod';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

export const OFFLINE_METHODS = ['cash', 'upi', 'bank'];

export const paymentIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listPaymentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  studentId: objectIdSchema.optional(),
  method: z.enum(['cash', 'upi', 'bank', 'razorpay']).optional(),
  kind: z.enum(['payment', 'reversal']).optional(),
  status: z.enum(['created', 'success', 'failed']).optional(),
  unallocatedOnly: z.coerce.boolean().optional(),
});

export const createRazorpayOrderSchema = z
  .object({
    studentId: objectIdSchema,
    invoiceIds: z
      .array(objectIdSchema)
      .min(1, { error: 'Select at least one invoice' })
      .max(50),
    amount: z.number().int().min(100, { error: 'Minimum online payment is ₹1.00' }).optional(),
  })
  .strict();

export const verifyRazorpaySchema = z
  .object({
    razorpay_order_id: z.string().trim().min(5).max(100),
    razorpay_payment_id: z.string().trim().min(5).max(100),
    razorpay_signature: z.string().trim().min(10).max(200),
  })
  .strict();

export const orderIdParamsSchema = z.object({
  id: z.string().trim().min(5).max(100),
});

export const resolveUnallocatedSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('apply'),
      invoiceId: objectIdSchema,
      note: z.string().trim().min(3, { error: 'Note is required' }).max(240),
    })
    .strict(),
  z
    .object({
      action: z.literal('refund'),
      refundRef: z.string().trim().min(2, { error: 'Refund reference is required' }).max(120),
      note: z.string().trim().min(3, { error: 'Note is required' }).max(240),
    })
    .strict(),
]);

export const previewOfflinePaymentSchema = z
  .object({
    studentId: objectIdSchema,
    amount: z
      .number({ error: 'Payment amount (in paise) is required' })
      .int({ error: 'Amount must be a whole number in paise' })
      .min(1, { error: 'Amount must be greater than zero' }),
    paidDate: dateSchema.optional(),
    invoiceIds: z.array(objectIdSchema).max(50).optional(),
  })
  .strict();

export const createOfflinePaymentSchema = z
  .object({
    studentId: objectIdSchema,
    amount: z
      .number({ error: 'Payment amount (in paise) is required' })
      .int({ error: 'Amount must be a whole number in paise' })
      .min(1, { error: 'Amount must be greater than zero' }),
    method: z.enum(OFFLINE_METHODS, {
      error: 'Method must be cash, upi, or bank',
    }),
    paidDate: dateSchema.optional(),
    invoiceIds: z.array(objectIdSchema).max(50).optional(),
    note: z.string().trim().max(240).optional().default(''),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
    expectedAllocationToken: z.string().trim().min(10).max(128).optional(),
  })
  .strict();

export const reversePaymentSchema = z
  .object({
    reason: z
      .string({ error: 'A reversal reason is required' })
      .trim()
      .min(3, { error: 'Reason must be at least 3 characters' })
      .max(240, { error: 'Reason must be at most 240 characters' }),
  })
  .strict();

export const refundPreviewSchema = z
  .object({
    amount: z
      .number({ error: 'Refund amount (in paise) is required' })
      .int({ error: 'Amount must be a whole number in paise' })
      .min(100, { error: 'Minimum refund amount is ₹1.00' }),
    scope: z.enum(['unallocated_only', 'allocated'], {
      error: 'Scope must be unallocated_only or allocated',
    }),
  })
  .strict();

export const initiateRefundSchema = z
  .object({
    amount: z
      .number({ error: 'Refund amount (in paise) is required' })
      .int({ error: 'Amount must be a whole number in paise' })
      .min(100, { error: 'Minimum refund amount is ₹1.00' }),
    scope: z.enum(['unallocated_only', 'allocated'], {
      error: 'Scope must be unallocated_only or allocated',
    }),
    reason: z
      .string({ error: 'A refund reason is required' })
      .trim()
      .min(3, { error: 'Reason must be at least 3 characters' })
      .max(300, { error: 'Reason must be at most 300 characters' }),
    idempotencyKey: z.string().trim().min(8).max(120).optional(),
  })
  .strict();
