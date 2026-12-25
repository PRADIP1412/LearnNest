import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { listActivityLogs } from './activityLogs.service.js';

export const listActivityLogsController = asyncHandler(async (req, res) => {
  const { logs, meta } = await listActivityLogs(req.validated.query);
  return sendSuccess(res, { logs }, { meta });
});
