import { Router } from 'express';
import { Course } from '../../models/Course.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { getInstituteSettings } from '../../services/settings.service.js';

const router = Router();

/**
 * Public website content & branding (K7):
 * - Plain-text institute info, logo URL, and active courses grouped by medium.
 * - ZERO private data, ZERO invented reviews, ratings, or student counts.
 */
router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [settings, courses] = await Promise.all([
      getInstituteSettings(),
      Course.find({ status: 'active' })
        .select('name stream medium')
        .sort({ medium: 1, name: 1, stream: 1 })
        .lean(),
    ]);

    const coursesByMedium = {};
    for (const c of courses) {
      const m = c.medium || 'English';
      if (!coursesByMedium[m]) coursesByMedium[m] = [];
      coursesByMedium[m].push({
        id: String(c._id),
        name: c.name,
        stream: c.stream || '',
        medium: m,
      });
    }

    return sendSuccess(res, {
      institute: {
        name: settings.instituteName,
        logoUrl: settings.logo?.url || '',
        address: settings.address || '',
        contactPhone: settings.contactPhone || '',
        contactEmail: settings.contactEmail || '',
        academicYear: settings.academicYear || '',
        tagline: settings.websiteTagline || '',
        about: settings.aboutText || '',
        timings: settings.timingsText || '',
      },
      coursesByMedium,
      courses: courses.map((c) => ({
        id: String(c._id),
        name: c.name,
        stream: c.stream || '',
        medium: c.medium || 'English',
      })),
    });
  })
);

/** Public active courses list for the online admission form (no internal fields). */
router.get(
  '/courses',
  asyncHandler(async (_req, res) => {
    const courses = await Course.find({ status: 'active' })
      .select('name stream medium')
      .sort({ medium: 1, name: 1, stream: 1 })
      .lean();
    return sendSuccess(
      res,
      courses.map((c) => ({
        id: String(c._id),
        name: c.name,
        stream: c.stream || '',
        medium: c.medium || 'English',
      }))
    );
  })
);

export default router;
