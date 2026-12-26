import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { scheduleKeys } from '../../schedule/api/useSchedule.js';
import { activityLogsKeys } from '../../users/api/useUsers.js';

export const attendanceKeys = {
  all: ['attendance'],
  lecture: (lectureId) => ['attendance', 'lecture', lectureId],
  report: (params) => ['attendance', 'report', params],
  missed: (params) => ['attendance', 'missed', params],
  settings: ['settings'],
};

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function useLectureAttendanceQuery(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: attendanceKeys.lecture(lectureId),
    queryFn: async () => (await apiClient.get(`/lectures/${lectureId}/attendance`)).data,
    enabled: Boolean(lectureId) && enabled,
    staleTime: 5 * 1000,
  });
}

export function useSaveLectureAttendanceMutation(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.put(`/lectures/${lectureId}/attendance`, payload)).data,
    onSuccess: (data) => {
      qc.setQueryData(attendanceKeys.lecture(lectureId), data);
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectureDetail(lectureId) });
      qc.invalidateQueries({ queryKey: attendanceKeys.all });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useAttendanceReportQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: attendanceKeys.report(params),
    queryFn: async () => (await apiClient.get('/attendance', { params: clean(params) })).data,
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useMissedTopicsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: attendanceKeys.missed(params),
    queryFn: async () =>
      (await apiClient.get('/attendance/missed-topics', { params: clean(params) })).data,
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useSettingsQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: attendanceKeys.settings,
    queryFn: async () => (await apiClient.get('/settings')).data.settings,
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.patch('/settings', payload)).data.settings,
    onSuccess: (settings) => {
      qc.setQueryData(attendanceKeys.settings, settings);
      qc.invalidateQueries({ queryKey: attendanceKeys.all });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}
