export function sendSuccess(res, data = null, { statusCode = 200, meta = null } = {}) {
  return res.status(statusCode).json({
    success: true,
    data,
    meta,
  });
}

export function sendError(
  res,
  { statusCode = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong', fields = null } = {}
) {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      fields,
    },
  });
}
