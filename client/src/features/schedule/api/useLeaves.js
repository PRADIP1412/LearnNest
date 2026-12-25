import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { scheduleKeys } from './useSchedule.js';
import { activityLogsKeys } from '../../users/api/useUsers.js';

export const leavesKeys = {
  all: ['leaves'],
  list: (params = {}) => ['leaves', 'list', params],
  detail: (id) => ['leaves', 'detail', id],
  needsCover: (params = {}) => ['lectures', 'needs-cover', params],
  workload: (teacherId, params = {}) => ['teachers', 'workload', teacherId, params],
};

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function useLeavesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: leavesKeys.list(params),
    queryFn: async () => {
      const res = await apiClient.get('/leaves', { params: clean(params) });
      return { leaves: res.data.leaves, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useLeaveDetailQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: leavesKeys.detail(id),
    queryFn: async () => (await apiClient.get(`/leaves/${id}`)).data,
    enabled: Boolean(id) && enabled,
    staleTime: 5 * 1000,
  });
}

export function useCreateLeaveMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/leaves', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: leavesKeys.all });
      qc.invalidateQueries({ queryKey: ['lectures', 'needs-cover'] });
      qc.invalidateQueries({ queryKey: ['teachers', 'workload'] });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useDecideLeaveMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action, restoreCancelledClasses = false }) =>
      (await apiClient.patch(`/leaves/${id}`, { action, restoreCancelledClasses })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: leavesKeys.all });
      qc.invalidateQueries({ queryKey: ['lectures', 'needs-cover'] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: ['teachers', 'workload'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useNeedsCoverQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: leavesKeys.needsCover(params),
    queryFn: async () =>
      (await apiClient.get('/lectures/needs-cover', { params: clean(params) })).data,
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useCoverActionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lectureId, ...payload }) =>
      (await apiClient.post(`/lectures/${lectureId}/cover`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lectures', 'needs-cover'] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: ['teachers', 'workload'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useBulkCoverMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (items) =>
      (await apiClient.post('/lectures/cover/bulk', { items })).data.results,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['lectures', 'needs-cover'] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: ['batches', 'progress'] });
      qc.invalidateQueries({ queryKey: ['teachers', 'workload'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useTeacherWorkloadQuery(teacherId, params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: leavesKeys.workload(teacherId, params),
    queryFn: async () =>
      (await apiClient.get(`/teachers/${teacherId}/workload`, { params: clean(params) })).data.workload,
    enabled: Boolean(teacherId) && enabled,
    staleTime: 20 * 1000,
  });
}
