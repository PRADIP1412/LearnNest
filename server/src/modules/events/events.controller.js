import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  createEvent,
  deleteEvent,
  listEvents,
  updateEvent,
} from './events.service.js';

export const listEventsController = asyncHandler(async (req, res) => {
  const { events, meta } = await listEvents({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { events }, { meta });
});

export const createEventController = asyncHandler(async (req, res) => {
  const result = await createEvent({
    actorId: req.user._id,
    data: req.body,
  });
  return sendSuccess(res, result, { statusCode: 201 });
});

export const updateEventController = asyncHandler(async (req, res) => {
  const result = await updateEvent({
    actorId: req.user._id,
    eventId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, result);
});

export const deleteEventController = asyncHandler(async (req, res) => {
  const result = await deleteEvent({
    actorId: req.user._id,
    eventId: req.validated.params.id,
  });
  return sendSuccess(res, result);
});
