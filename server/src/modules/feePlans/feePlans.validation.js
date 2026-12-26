import { z } from 'zod';
import { FEE_PLAN_STATUSES } from '../../models/FeePlan.js';
import { isValidDateString } from '../../utils/date.js';

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, {
  error: 'Invalid ID format',
});

const dateSchema = z.string().refine((val) => isValidDateString(val), {
  error: 'Date must be a valid YYYY-MM-DD value',
});

const instalmentSchema = z
  .object({
    no: z.number().int().min(1, { error: 'Instalment number must be at least 1' }),
    label: z
      .string({ error: 'Instalment label is required' })
      .trim()
      .min(2, { error: 'Label must be at least 2 characters' })
      .max(80, { error: 'Label must be at most 80 characters' }),
    amount: z
      .number({ error: 'Instalment amount (in paise) is required' })
      .int({ error: 'Amount must be a whole number in paise' })
      .min(1, { error: 'Instalment amount must be greater than zero' }),
    dueDate: dateSchema,
  })
  .strict();

function validateInstalments(val, ctx) {
  const instalments = val.instalments;
  if (!instalments) return;

  // Addition #9: instalment numbers must be unique & due dates must be in order.
  const seenNos = new Set();
  for (const inst of instalments) {
    if (seenNos.has(inst.no)) {
      ctx.addIssue({
        code: 'custom',
        path: ['instalments'],
        message: `Duplicate instalment number ${inst.no}`,
      });
      return;
    }
    seenNos.add(inst.no);
  }

  const ordered = [...instalments].sort((a, b) => a.no - b.no);
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i].dueDate < ordered[i - 1].dueDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['instalments'],
        message: `Instalment #${ordered[i].no} due date (${ordered[i].dueDate}) cannot be earlier than instalment #${ordered[i - 1].no} (${ordered[i - 1].dueDate})`,
      });
      return;
    }
  }

  if (val.total !== undefined) {
    const sum = instalments.reduce((acc, item) => acc + item.amount, 0);
    if (sum !== val.total) {
      ctx.addIssue({
        code: 'custom',
        path: ['instalments'],
        message: `Instalments total (${sum} paise) must equal plan total (${val.total} paise)`,
      });
    }
  }
}

export const feePlanIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const listFeePlansQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  batchId: objectIdSchema.optional(),
  status: z.enum(FEE_PLAN_STATUSES).optional(),
  search: z.string().trim().max(80).optional(),
});

export const createFeePlanSchema = z
  .object({
    batchId: objectIdSchema,
    name: z
      .string({ error: 'Plan name is required' })
      .trim()
      .min(2, { error: 'Plan name must be at least 2 characters' })
      .max(80, { error: 'Plan name must be at most 80 characters' }),
    total: z
      .number({ error: 'Total (in paise) is required' })
      .int({ error: 'Total must be a whole number in paise' })
      .min(1, { error: 'Total must be greater than zero' }),
    instalments: z
      .array(instalmentSchema)
      .min(1, { error: 'At least one instalment is required' })
      .max(24, { error: 'Maximum 24 instalments per plan' }),
    lateFinePerDay: z.number().int().min(0).optional().default(0),
    maxFine: z.number().int().min(0).nullable().optional().default(null),
  })
  .strict()
  .superRefine(validateInstalments);

export const updateFeePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    total: z.number().int().min(1).optional(),
    instalments: z.array(instalmentSchema).min(1).max(24).optional(),
    lateFinePerDay: z.number().int().min(0).optional(),
    maxFine: z.number().int().min(0).nullable().optional(),
    status: z.enum(FEE_PLAN_STATUSES).optional(),
  })
  .strict()
  .superRefine(validateInstalments);
