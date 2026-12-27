import { Router } from 'express';
import { Course } from '../../models/Course.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';

const router = Router();

/** Public active courses list for the online admission form (no internal fields). */
router.get(
  '/courses',
  asyncHandler(async (_req, res) => {
    const courses = await Course.find({ status: 'active' })
      .select('name stream')
      .sort({ name: 1, stream: 1 })
      .lean();
    return sendSuccess(
      res,
      courses.map((c) => ({
        id: String(c._id),
        name: c.name,
        stream: c.stream || '',
      }))
    );
  })
);

export default router;
