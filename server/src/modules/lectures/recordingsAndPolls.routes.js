import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { isValidDateString } from '../../utils/date.js';
import {
  addVideoMarker,
  createUploadedVideo,
  deleteUploadedVideo,
  deleteVideoMarker,
  getVideoMarkers,
  getWatchProgress,
  listRecordedLectures,
  reportBrokenRecording,
  saveWatchProgress,
  updateUploadedVideo,
} from '../../services/recordings.service.js';
import {
  closePoll,
  createPoll,
  listLecturePolls,
  voteOnPoll,
} from '../../services/polls.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const dateStr = z.string().refine((v) => isValidDateString(v), { error: 'Invalid YYYY-MM-DD date' });

const idParams = z.object({ id: objectId });
const pollParams = z.object({ id: objectId, pollId: objectId });

const listRecordingsQuery = z.object({
  batchId: objectId.optional(),
  subjectId: objectId.optional(),
  topicId: objectId.optional(),
  fromDate: dateStr.optional(),
  toDate: dateStr.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const createVideoBody = z.object({
  title: z.string().trim().min(2).max(160),
  subjectId: objectId,
  batchIds: z.array(objectId).min(1).max(50),
  topicIds: z.array(objectId).max(30).optional(),
  date: dateStr.optional(),
  parts: z
    .array(
      z.object({
        title: z.string().trim().max(120).optional(),
        url: z.string().trim().min(1).max(300),
      })
    )
    .min(1)
    .max(20),
});

const updateVideoBody = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  batchIds: z.array(objectId).min(1).max(50).optional(),
  topicIds: z.array(objectId).max(30).optional(),
  parts: z
    .array(
      z.object({
        title: z.string().trim().max(120).optional(),
        url: z.string().trim().min(1).max(300),
      })
    )
    .min(1)
    .max(20)
    .optional(),
});

const reportBody = z.object({
  youtubeId: z.string().trim().max(40).optional(),
  note: z.string().trim().max(300).optional(),
});

const progressBody = z.object({
  youtubeId: z.string().trim().min(1).max(40),
  positionSec: z.coerce.number().min(0).max(43200),
  durationSec: z.coerce.number().min(0).max(43200),
  watchedRanges: z
    .array(z.tuple([z.coerce.number().min(0).max(43200), z.coerce.number().min(0).max(43200)]))
    .max(200)
    .default([]),
});

const createPollBody = z.object({
  question: z.string().trim().min(2).max(300),
  options: z.array(z.string().trim().min(1).max(120)).min(2).max(6),
});

const voteBody = z.object({
  option: z.string().trim().min(1).max(120),
});

const markerParams = z.object({ id: objectId, markerId: objectId });
const addMarkerBody = z.object({
  youtubeId: z.string().trim().min(1).max(40),
  timeSec: z.coerce.number().int().min(0).max(43200),
  label: z.string().trim().min(2).max(120),
});

const router = Router();
router.use(auth, requirePasswordChanged);

// Recorded Lectures catalog & standalone uploaded videos
router.get(
  '/recordings',
  requireRole('admin', 'teacher', 'student'),
  validate({ query: listRecordingsQuery }),
  asyncHandler(async (req, res) => {
    const result = await listRecordedLectures({ actor: req.user, query: req.validated.query });
    return sendSuccess(res, result.items, { meta: result.meta });
  })
);

router.post(
  '/videos',
  requireRole('admin', 'teacher'),
  validate({ body: createVideoBody }),
  asyncHandler(async (req, res) => {
    const video = await createUploadedVideo({ actor: req.user, data: req.validated.body });
    return sendSuccess(res, video, { statusCode: 201 });
  })
);

router.patch(
  '/videos/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: updateVideoBody }),
  asyncHandler(async (req, res) => {
    const video = await updateUploadedVideo({
      videoId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, video);
  })
);

router.delete(
  '/videos/:id',
  requireRole('admin', 'teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteUploadedVideo({ videoId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

// Broken/unembeddable recording report
router.post(
  '/:id/recording-report',
  requireRole('student', 'teacher', 'admin'),
  validate({ params: idParams, body: reportBody }),
  asyncHandler(async (req, res) => {
    const data = await reportBrokenRecording({
      lectureId: req.validated.params.id,
      youtubeId: req.validated.body.youtubeId,
      note: req.validated.body.note,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

// Per-part watch progress (anti-skip, multi-device merge, duration cannot shrink)
router.get(
  '/:id/progress',
  requireRole('student', 'teacher', 'admin'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getWatchProgress({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.put(
  '/:id/progress',
  requireRole('student'),
  validate({ params: idParams, body: progressBody }),
  asyncHandler(async (req, res) => {
    const data = await saveWatchProgress({
      lectureId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, data);
  })
);

// Video timestamp markers keyed by youtubeId (FE6)
router.get(
  '/:id/markers',
  requireRole('admin', 'teacher', 'student'),
  validate({
    params: idParams,
    query: z.object({ youtubeId: z.string().trim().max(40).optional() }),
  }),
  asyncHandler(async (req, res) => {
    const data = await getVideoMarkers({
      lectureId: req.validated.params.id,
      actor: req.user,
      youtubeId: req.validated.query.youtubeId,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/markers',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: addMarkerBody }),
  asyncHandler(async (req, res) => {
    const marker = await addVideoMarker({
      lectureId: req.validated.params.id,
      actor: req.user,
      data: req.validated.body,
    });
    return sendSuccess(res, { marker }, { statusCode: 201 });
  })
);

router.delete(
  '/:id/markers/:markerId',
  requireRole('admin', 'teacher'),
  validate({ params: markerParams }),
  asyncHandler(async (req, res) => {
    const data = await deleteVideoMarker({
      lectureId: req.validated.params.id,
      markerId: req.validated.params.markerId,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

// Live polls
router.get(
  '/:id/polls',
  requireRole('admin', 'teacher', 'student'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const polls = await listLecturePolls({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, polls);
  })
);

router.post(
  '/:id/polls',
  requireRole('teacher'),
  validate({ params: idParams, body: createPollBody }),
  asyncHandler(async (req, res) => {
    const poll = await createPoll({
      lectureId: req.validated.params.id,
      question: req.validated.body.question,
      options: req.validated.body.options,
      actor: req.user,
    });
    return sendSuccess(res, { poll }, { statusCode: 201 });
  })
);

router.patch(
  '/:id/polls/:pollId',
  requireRole('teacher', 'admin'),
  validate({ params: pollParams }),
  asyncHandler(async (req, res) => {
    const poll = await closePoll({
      lectureId: req.validated.params.id,
      pollId: req.validated.params.pollId,
      actor: req.user,
    });
    return sendSuccess(res, { poll });
  })
);

router.post(
  '/:id/polls/:pollId/vote',
  requireRole('student'),
  validate({ params: pollParams, body: voteBody }),
  asyncHandler(async (req, res) => {
    const poll = await voteOnPoll({
      lectureId: req.validated.params.id,
      pollId: req.validated.params.pollId,
      option: req.validated.body.option,
      actor: req.user,
    });
    return sendSuccess(res, { poll });
  })
);

export default router;
