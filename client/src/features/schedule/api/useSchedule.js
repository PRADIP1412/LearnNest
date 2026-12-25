import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { academicsKeys } from '../../academics/api/useAcademics.js';
import { activityLogsKeys } from '../../users/api/useUsers.js';

export const scheduleKeys = {
  events: ['events'],
  eventList: (params) => ['events', 'list', params],
  lectures: ['lectures'],
  lectureList: (params) => ['lectures', 'list', params],
  lectureDetail: (id) => ['lectures', 'detail', id],
  batchProgress: (batchId, params = {}) => ['batches', 'progress', batchId, params],
};

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function useBatchProgressQuery(batchId, params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: scheduleKeys.batchProgress(batchId, params),
    queryFn: async () =>
      (await apiClient.get(`/batches/${batchId}/progress`, { params: clean(params) })).data.progress,
    enabled: Boolean(batchId) && enabled,
    staleTime: 10 * 1000,
  });
}

export function useSaveBatchSlotsMutation(batchId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/batches/${batchId}/slots`, payload)).data,
    onSuccess: (data) => {
      qc.setQueryData(academicsKeys.batchDetail(batchId), data.batch);
      qc.invalidateQueries({ queryKey: ['batches', 'progress', batchId] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useSavePreviouslyCoveredMutation(batchId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/batches/${batchId}/previously-covered`, payload)).data.batch,
    onSuccess: (batch) => {
      qc.setQueryData(academicsKeys.batchDetail(batchId), batch);
      qc.invalidateQueries({ queryKey: ['batches', 'progress', batchId] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useSaveSubjectTargetsMutation(batchId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/batches/${batchId}/subject-targets`, payload)).data.batch,
    onSuccess: (batch) => {
      qc.setQueryData(academicsKeys.batchDetail(batchId), batch);
      qc.invalidateQueries({ queryKey: ['batches', 'progress', batchId] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useEventsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: scheduleKeys.eventList(params),
    queryFn: async () => {
      const res = await apiClient.get('/events', { params: clean(params) });
      return { events: res.data.events, meta: res.meta };
    },
    enabled,
    staleTime: 20 * 1000,
  });
}

export function useCreateEventMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/events', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.events });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateEventMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/events/${id}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.events });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useDeleteEventMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.delete(`/events/${id}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.events });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useLecturesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: scheduleKeys.lectureList(params),
    queryFn: async () => {
      const res = await apiClient.get('/lectures', { params: clean(params) });
      return { lectures: res.data.lectures, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useLectureQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: scheduleKeys.lectureDetail(id),
    queryFn: async () => (await apiClient.get(`/lectures/${id}`)).data.lecture,
    enabled: Boolean(id) && enabled,
    staleTime: 5 * 1000,
  });
}

export function useCreateExtraLectureMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/lectures', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateLectureMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/lectures/${id}`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useLogCoverageMutation(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/lectures/${lectureId}/coverage`, payload)).data.lecture,
    onSuccess: (lecture) => {
      qc.setQueryData(scheduleKeys.lectureDetail(lectureId), lecture);
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress', lecture.batchId] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useReportCancelledMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }) =>
      (await apiClient.post(`/lectures/${id}/report-cancelled`, { reason })).data.lecture,
    onSuccess: (updated) => {
      qc.setQueryData(scheduleKeys.lectureDetail(updated.id), updated);
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
    },
  });
}

export function useConfirmCancelRequestMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, decision }) =>
      (await apiClient.post(`/lectures/${id}/confirm-cancel-request`, { decision })).data.lecture,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}
