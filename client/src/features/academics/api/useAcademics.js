import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { activityLogsKeys, usersKeys } from '../../users/api/useUsers.js';

export const academicsKeys = {
  courses: ['courses'],
  courseList: (params) => ['courses', 'list', params],
  subjects: ['subjects'],
  subjectList: (params) => ['subjects', 'list', params],
  subjectDetail: (id) => ['subjects', 'detail', id],
  syllabusCompare: (id) => ['subjects', 'compare', id],
  batches: ['batches'],
  batchList: (params) => ['batches', 'list', params],
  batchDetail: (id) => ['batches', 'detail', id],
  enrollments: ['enrollments'],
  enrollmentList: (params) => ['enrollments', 'list', params],
};

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function formatCourseLabel(course) {
  if (!course) return '—';
  const parts = [course.name];
  if (course.stream) parts.push(course.stream);
  if (course.medium) parts.push(course.medium);
  return parts.join(' · ');
}

export function useCoursesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.courseList(params),
    queryFn: async () => {
      const res = await apiClient.get('/courses', { params: clean(params) });
      return { courses: res.data.courses, meta: res.meta };
    },
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useCreateCourseMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/courses', payload)).data.course,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.courses });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateCourseMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/courses/${id}`, payload)).data.course,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.courses });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useSubjectsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.subjectList(params),
    queryFn: async () => {
      const res = await apiClient.get('/subjects', { params: clean(params) });
      return { subjects: res.data.subjects, meta: res.meta };
    },
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useCreateSubjectMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/subjects', payload)).data.subject,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateSubjectMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/subjects/${id}`, payload)).data.subject,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useBatchesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.batchList(params),
    queryFn: async () => {
      const res = await apiClient.get('/batches', { params: clean(params) });
      return { batches: res.data.batches, meta: res.meta };
    },
    enabled,
    staleTime: 20 * 1000,
  });
}

export function useBatchQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.batchDetail(id),
    queryFn: async () => (await apiClient.get(`/batches/${id}`)).data.batch,
    enabled: Boolean(id) && enabled,
    staleTime: 15 * 1000,
  });
}

export function useCreateBatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/batches', payload)).data.batch,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateBatchMutation(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.patch(`/batches/${id}`, payload)).data.batch,
    onSuccess: (batch) => {
      qc.setQueryData(academicsKeys.batchDetail(id), batch);
      qc.invalidateQueries({ queryKey: ['batches', 'list'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useEnrollmentsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.enrollmentList(params),
    queryFn: async () => {
      const res = await apiClient.get('/enrollments', { params: clean(params) });
      return { enrollments: res.data.enrollments, meta: res.meta };
    },
    enabled,
    staleTime: 15 * 1000,
  });
}

export function useCreateEnrollmentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post('/enrollments', payload)).data.enrollment,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: academicsKeys.enrollments });
      qc.invalidateQueries({ queryKey: usersKeys.all });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useMoveEnrollmentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.post(`/enrollments/${id}/move`, payload)).data.enrollment,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: academicsKeys.enrollments });
      qc.invalidateQueries({ queryKey: usersKeys.all });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useCloseEnrollmentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.post(`/enrollments/${id}/close`, payload)).data.enrollment,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: academicsKeys.enrollments });
      qc.invalidateQueries({ queryKey: usersKeys.all });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useAddRemarkMutation(studentId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post(`/users/${studentId}/remarks`, payload)).data.remark,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: usersKeys.detail(studentId) });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useSubjectQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.subjectDetail(id),
    queryFn: async () => (await apiClient.get(`/subjects/${id}`)).data.subject,
    enabled: Boolean(id) && enabled,
    staleTime: 10 * 1000,
  });
}

export function useCompareSyllabusQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: academicsKeys.syllabusCompare(id),
    queryFn: async () => (await apiClient.get(`/subjects/${id}/syllabus/compare`)).data,
    enabled: Boolean(id) && enabled,
    staleTime: 0,
  });
}

export function useExtractSyllabusMutation(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post(`/subjects/${id}/syllabus/extract`, payload)).data,
    onSuccess: (data) => {
      qc.setQueryData(academicsKeys.subjectDetail(id), (prev) =>
        prev ? { ...prev, revision: data.revision, draft: data.draft, affectedBatches: data.affectedBatches ?? prev.affectedBatches } : prev
      );
      qc.setQueryData(academicsKeys.syllabusCompare(id), {
        revision: data.revision,
        diff: data.diff,
        affectedBatches: data.affectedBatches || [],
      });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useSaveSyllabusDraftMutation(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/subjects/${id}/syllabus/draft`, payload)).data,
    onSuccess: (data) => {
      qc.setQueryData(academicsKeys.subjectDetail(id), (prev) =>
        prev ? { ...prev, revision: data.revision, draft: data.draft, affectedBatches: data.affectedBatches ?? prev.affectedBatches } : prev
      );
      qc.setQueryData(academicsKeys.syllabusCompare(id), {
        revision: data.revision,
        diff: data.diff,
        affectedBatches: data.affectedBatches || [],
      });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
    },
  });
}

export function useConfirmSyllabusMutation(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post(`/subjects/${id}/syllabus/confirm`, payload)).data.subject,
    onSuccess: (subject) => {
      qc.setQueryData(academicsKeys.subjectDetail(id), subject);
      // Draft no longer exists after publish — remove cached compare query instead of refetching (avoids 404).
      qc.removeQueries({ queryKey: academicsKeys.syllabusCompare(id) });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: academicsKeys.batches });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useDiscardSyllabusDraftMutation(id) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      (await apiClient.delete(`/subjects/${id}/syllabus/draft`)).data,
    onSuccess: () => {
      qc.setQueryData(academicsKeys.subjectDetail(id), (prev) =>
        prev ? { ...prev, draft: null } : prev
      );
      qc.removeQueries({ queryKey: academicsKeys.syllabusCompare(id) });
      qc.invalidateQueries({ queryKey: academicsKeys.subjectDetail(id) });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export async function fetchUnitFileUrl(subjectId, unitId) {
  return (await apiClient.get(`/subjects/${subjectId}/units/${unitId}/file`)).data;
}

export async function fetchBookFileUrl(subjectId, bookId) {
  return (await apiClient.get(`/subjects/${subjectId}/books/${bookId}/file`)).data;
}

export function useAddSubjectBookMutation(subjectId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post(`/subjects/${subjectId}/books`, payload)).data.book,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.subjectDetail(subjectId) });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useDeleteSubjectBookMutation(subjectId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (bookId) =>
      (await apiClient.delete(`/subjects/${subjectId}/books/${bookId}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: academicsKeys.subjectDetail(subjectId) });
      qc.invalidateQueries({ queryKey: academicsKeys.subjects });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}
