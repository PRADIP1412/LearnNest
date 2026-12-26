import { Router } from 'express';
import { z } from 'zod';
import { auth } from '../../middlewares/auth.js';
import { requirePasswordChanged } from '../../middlewares/requirePasswordChanged.js';
import { requireRole } from '../../middlewares/requireRole.js';
import { validate } from '../../middlewares/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  endLiveClass,
  getLiveState,
  joinLiveClass,
  muteAllStudents,
  removeAndBlockParticipant,
  setHandState,
  setParticipantMic,
  setRecordingState,
  startLiveClass,
  switchToYouTubeBackup,
  toggleClassChat,
} from '../../services/liveClass.service.js';
import { getRecordingLinks, saveRecordingLinks } from '../../services/recordings.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, { error: 'Invalid ID' });
const idParams = z.object({ id: objectId });
const participantParams = z.object({ id: objectId, userId: objectId });

const handBody = z.object({ raised: z.boolean() });
const micBody = z.object({ allow: z.boolean() });
const chatToggleBody = z.object({ disabled: z.boolean() });
const recordingStateBody = z.object({
  active: z.boolean(),
  deviceId: z.string().trim().min(1).max(80),
});
const youtubeBody = z.object({ url: z.string().trim().min(1).max(300) });
const recordingLinksBody = z.object({
  parts: z
    .array(
      z.object({
        title: z.string().trim().max(120).optional(),
        url: z.string().trim().min(1).max(300),
      })
    )
    .max(20),
});

const router = Router();
router.use(auth, requirePasswordChanged);

router.get(
  '/:id/live',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const state = await getLiveState(req.validated.params.id, req.user);
    return sendSuccess(res, state);
  })
);

router.post(
  '/:id/start',
  requireRole('teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await startLiveClass({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/end',
  requireRole('teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await endLiveClass({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/join',
  requireRole('admin', 'teacher', 'student'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await joinLiveClass({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/hand',
  requireRole('student'),
  validate({ params: idParams, body: handBody }),
  asyncHandler(async (req, res) => {
    const data = await setHandState({
      lectureId: req.validated.params.id,
      actor: req.user,
      raised: req.validated.body.raised,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/participants/:userId/mic',
  requireRole('teacher'),
  validate({ params: participantParams, body: micBody }),
  asyncHandler(async (req, res) => {
    const data = await setParticipantMic({
      lectureId: req.validated.params.id,
      targetUserId: req.validated.params.userId,
      allow: req.validated.body.allow,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/mute-all',
  requireRole('teacher'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await muteAllStudents({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/participants/:userId/remove',
  requireRole('teacher'),
  validate({ params: participantParams }),
  asyncHandler(async (req, res) => {
    const data = await removeAndBlockParticipant({
      lectureId: req.validated.params.id,
      targetUserId: req.validated.params.userId,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/chat-toggle',
  requireRole('teacher'),
  validate({ params: idParams, body: chatToggleBody }),
  asyncHandler(async (req, res) => {
    const data = await toggleClassChat({
      lectureId: req.validated.params.id,
      disabled: req.validated.body.disabled,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/recording-state',
  requireRole('teacher'),
  validate({ params: idParams, body: recordingStateBody }),
  asyncHandler(async (req, res) => {
    const data = await setRecordingState({
      lectureId: req.validated.params.id,
      active: req.validated.body.active,
      deviceId: req.validated.body.deviceId,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.post(
  '/:id/youtube',
  requireRole('teacher', 'admin'),
  validate({ params: idParams, body: youtubeBody }),
  asyncHandler(async (req, res) => {
    const data = await switchToYouTubeBackup({
      lectureId: req.validated.params.id,
      youtubeUrl: req.validated.body.url,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

router.get(
  '/:id/recording-links',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const data = await getRecordingLinks({ lectureId: req.validated.params.id, actor: req.user });
    return sendSuccess(res, data);
  })
);

router.put(
  '/:id/recording-links',
  requireRole('admin', 'teacher'),
  validate({ params: idParams, body: recordingLinksBody }),
  asyncHandler(async (req, res) => {
    const data = await saveRecordingLinks({
      lectureId: req.validated.params.id,
      parts: req.validated.body.parts,
      actor: req.user,
    });
    return sendSuccess(res, data);
  })
);

export default router;
