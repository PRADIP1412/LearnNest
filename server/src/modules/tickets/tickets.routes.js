import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { User } from '../../models/User.js';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { createPublicTicketRateLimiter } from '../../middlewares/rateLimiter.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  approveAdmission,
  getTicketById,
  listTickets,
  rejectAdmission,
  replyToTicket,
  submitLoggedInTicket,
  submitPublicTicket,
  updateTicketStatus,
} from '../../services/tickets.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use YYYY-MM-DD' });

const publicInquirySchema = z.object({
  kind: z.literal('inquiry'),
  name: z.string().trim().min(2).max(100),
  email: z.union([z.literal(''), z.email()]).optional(),
  phone: z.string().trim().max(20).optional(),
  subject: z.string().trim().max(160).optional(),
  message: z.string().trim().min(5).max(3000),
  website: z.string().max(200).optional(), // honeypot
});

const publicAdmissionSchema = z.object({
  kind: z.literal('admission'),
  message: z.string().trim().max(1000).optional(),
  website: z.string().max(200).optional(), // honeypot
  admissionData: z.object({
    student: z.object({
      name: z.string().trim().min(2).max(100),
      dob: dateOnly.optional(),
      gender: z.string().trim().max(20).optional(),
      phone: z.string().trim().max(20).optional(),
      email: z.union([z.literal(''), z.email()]).optional(),
      address: z.string().trim().max(300).optional(),
    }),
    parent: z.object({
      name: z.string().trim().min(2).max(100),
      phone: z.string().trim().min(6).max(20),
      email: z.union([z.literal(''), z.email()]).optional(),
      relation: z.string().trim().max(40).optional(),
    }),
    courseId: objectId,
    consentGiven: z.boolean(),
  }),
});

const loggedInTicketSchema = z.object({
  kind: z.enum(['complaint', 'feedback']),
  subject: z.string().trim().max(160).optional(),
  message: z.string().trim().min(5).max(3000),
  aboutCategory: z.enum(['teaching', 'fees', 'schedule', 'facilities', 'technical', 'other']).optional(),
});

const approveSchema = z
  .object({
    linkParentId: objectId.optional(),
    parentUsername: z.string().trim().min(3).max(40).optional(),
    confirmDuplicate: z.boolean().optional(),
    confirmNewParent: z.boolean().optional(),
    batchId: objectId.optional(),
    subjectIds: z.array(objectId).optional(),
    concessionPercent: z.coerce.number().min(0).max(100).optional(),
    feePlanId: objectId.optional(),
    from: dateOnly.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

async function tryAttachUser(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const token = header.slice(7).trim();
    const decoded = jwt.verify(token, getEnv().JWT_SECRET);
    const uid = decoded?.sub || decoded?.userId || decoded?.id;
    if (!uid) return null;
    const user = await User.findById(uid).select('_id name role email phone status tokenVersion mustChangePassword').lean();
    if (!user || user.status !== 'active' || user.mustChangePassword) return null;
    if ((user.tokenVersion ?? 0) !== (decoded.tv ?? decoded.tokenVersion ?? 0)) return null;
    return user;
  } catch {
    return null;
  }
}

export function createTicketsRouter({ enablePublicRateLimit = true, publicRateLimitOptions } = {}) {
  const router = Router();
  const publicLimiter = createPublicTicketRateLimiter(publicRateLimitOptions);

  // Unified POST /tickets: public inquiry/admission (rate limited + honeypot) OR logged-in complaint/feedback.
  router.post(
    '/',
    (req, res, next) => {
      const kind = req.body?.kind;
      if (kind === 'inquiry' || kind === 'admission') {
        return enablePublicRateLimit ? publicLimiter(req, res, next) : next();
      }
      return next();
    },
    asyncHandler(async (req, res) => {
      const kind = req.body?.kind;
      if (kind === 'inquiry' || kind === 'admission') {
        const schema = kind === 'inquiry' ? publicInquirySchema : publicAdmissionSchema;
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          const err = new Error('Please check the form fields and try again.');
          err.statusCode = 400;
          err.code = 'VALIDATION_ERROR';
          err.fields = Object.fromEntries(
            parsed.error.issues.map((i) => [i.path.join('.') || 'body', i.message])
          );
          throw err;
        }
        const data = await submitPublicTicket({ data: parsed.data });
        return sendSuccess(res, data, { statusCode: 201 });
      }

      // Complaints & feedback require authentication!
      const actor = await tryAttachUser(req);
      if (!actor) {
        return res.status(401).json({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Please sign in to submit a complaint or feedback.' },
        });
      }
      const parsed = loggedInTicketSchema.safeParse(req.body);
      if (!parsed.success) {
        const err = new Error('Please check the form fields and try again.');
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        err.fields = Object.fromEntries(
          parsed.error.issues.map((i) => [i.path.join('.') || 'body', i.message])
        );
        throw err;
      }
      const ticket = await submitLoggedInTicket({ actor, data: parsed.data });
      return sendSuccess(res, { ticket }, { statusCode: 201 });
    })
  );

  // All remaining endpoints require auth
  router.use(auth, requirePasswordChanged);

  router.get(
    '/',
    validate({
      query: z.object({
        page: z.coerce.number().int().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
        kind: z.enum(['inquiry', 'admission', 'complaint', 'feedback']).optional(),
        status: z.enum(['open', 'in_progress', 'resolved', 'rejected']).optional(),
        search: z.string().trim().max(100).optional(),
        duplicateOnly: z.enum(['true', 'false']).optional(),
      }),
    }),
    asyncHandler(async (req, res) => {
      const result = await listTickets({ actor: req.user, query: req.validated.query });
      return sendSuccess(res, result.items, { meta: result.meta });
    })
  );

  router.get(
    '/:id',
    validate({ params: z.object({ id: objectId }) }),
    asyncHandler(async (req, res) => {
      const ticket = await getTicketById({ actor: req.user, id: req.validated.params.id });
      return sendSuccess(res, { ticket });
    })
  );

  router.post(
    '/:id/replies',
    validate({
      params: z.object({ id: objectId }),
      body: z.object({ text: z.string().trim().min(2).max(2000) }),
    }),
    asyncHandler(async (req, res) => {
      const ticket = await replyToTicket({
        actor: req.user,
        id: req.validated.params.id,
        text: req.validated.body.text,
      });
      return sendSuccess(res, { ticket });
    })
  );

  router.patch(
    '/:id',
    requireRole('admin'),
    validate({
      params: z.object({ id: objectId }),
      body: z.object({
        status: z.enum(['open', 'in_progress', 'resolved', 'rejected']),
        decisionReason: z.string().trim().max(1000).optional(),
      }),
    }),
    asyncHandler(async (req, res) => {
      const ticket = await updateTicketStatus({
        actor: req.user,
        id: req.validated.params.id,
        ...req.validated.body,
      });
      return sendSuccess(res, { ticket });
    })
  );

  router.post(
    '/:id/approve',
    requireRole('admin'),
    validate({ params: z.object({ id: objectId }), body: approveSchema }),
    asyncHandler(async (req, res) => {
      const data = await approveAdmission({
        actor: req.user,
        id: req.validated.params.id,
        data: req.validated.body,
      });
      return sendSuccess(res, data, { statusCode: 201 });
    })
  );

  router.post(
    '/:id/reject',
    requireRole('admin'),
    validate({
      params: z.object({ id: objectId }),
      body: z.object({ reason: z.string().trim().min(2).max(1000) }),
    }),
    asyncHandler(async (req, res) => {
      const ticket = await rejectAdmission({
        actor: req.user,
        id: req.validated.params.id,
        reason: req.validated.body.reason,
      });
      return sendSuccess(res, { ticket });
    })
  );

  return router;
}

export default createTicketsRouter();
