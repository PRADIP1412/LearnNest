import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  getInstituteSettings,
  updateInstituteSettings,
} from '../../services/settings.service.js';

const updateSettingsSchema = z
  .object({
    instituteName: z.string().trim().min(2).max(120).optional(),
    logo: z
      .object({ publicId: z.string().trim().min(1).max(300) })
      .nullable()
      .optional(),
    address: z.string().trim().max(300).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    contactEmail: z.string().trim().max(120).optional(),
    websiteTagline: z.string().trim().max(180).optional(),
    aboutText: z.string().trim().max(1500).optional(),
    timingsText: z.string().trim().max(300).optional(),
    academicYear: z.string().trim().min(4).max(20).optional(),
    lowAttendancePercent: z.coerce.number().min(1).max(100).optional(),
    lowAttendanceMinClasses: z.coerce.number().int().min(1).max(100).optional(),
    dailyQuizDurationMin: z.coerce.number().int().min(1).max(120).optional(),
    dailyEmailCap: z.coerce.number().int().min(1).max(10000).optional(),
    passwordResetEmailReserve: z.coerce.number().int().min(0).max(1000).optional(),
    aiEnabled: z.boolean().optional(),
    aiDailyLimit: z.coerce.number().int().min(1).max(1000).optional(),
    aiChatStudentDailyLimit: z.coerce.number().int().min(1).max(500).optional(),
    aiChatGlobalDailyLimit: z.coerce.number().int().min(1).max(10000).optional(),
    aiQuestionGenDailyLimit: z.coerce.number().int().min(1).max(1000).optional(),
  })
  .strict();

const router = Router();
router.use(auth, requirePasswordChanged, requireRole('admin'));

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const settings = await getInstituteSettings();
    return sendSuccess(res, { settings });
  })
);

router.patch(
  '/',
  validate({ body: updateSettingsSchema }),
  asyncHandler(async (req, res) => {
    const settings = await updateInstituteSettings({
      actorId: req.user._id,
      data: req.validated.body,
    });
    return sendSuccess(res, { settings });
  })
);

export default router;
