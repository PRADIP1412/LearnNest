import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { createCourse, listCourses, updateCourse } from './courses.service.js';

export const listCoursesController = asyncHandler(async (req, res) => {
  const { courses, meta } = await listCourses({
    query: req.validated.query,
    user: req.user,
  });
  return sendSuccess(res, { courses }, { meta });
});

export const createCourseController = asyncHandler(async (req, res) => {
  const course = await createCourse({ actorId: req.user._id, data: req.body });
  return sendSuccess(res, { course }, { statusCode: 201 });
});

export const updateCourseController = asyncHandler(async (req, res) => {
  const course = await updateCourse({
    actorId: req.user._id,
    courseId: req.validated.params.id,
    data: req.body,
  });
  return sendSuccess(res, { course });
});
