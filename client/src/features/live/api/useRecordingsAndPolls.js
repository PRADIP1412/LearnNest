import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { attendanceKeys } from '../../attendance/api/useAttendance.js';

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function useRecordedLectures(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['recorded-lectures', params],
    queryFn: async () => {
      const res = await apiClient.get('/lectures/recordings', { params: clean(params) });
      return { items: res.data || [], meta: res.meta || null };
    },
    enabled,
  });
}

export function useCreateUploadedVideo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/lectures/videos', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['recorded-lectures'] }),
  });
}

export function useUpdateUploadedVideo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/lectures/videos/${id}`, payload)).data,
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['recorded-lectures'] });
      qc.invalidateQueries({ queryKey: ['recording-links', vars.id] });
    },
  });
}

export function useDeleteUploadedVideo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.delete(`/lectures/videos/${id}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['recorded-lectures'] }),
  });
}

export function useWatchProgress(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['watch-progress', lectureId],
    queryFn: async () => (await apiClient.get(`/lectures/${lectureId}/progress`)).data,
    enabled: Boolean(lectureId) && enabled,
  });
}

export async function saveWatchProgressApi(lectureId, payload) {
  return (await apiClient.put(`/lectures/${lectureId}/progress`, payload)).data;
}

export async function reportBrokenRecordingApi(lectureId, payload) {
  return (await apiClient.post(`/lectures/${lectureId}/recording-report`, payload)).data;
}

export function useVideoBookmarks(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['bookmarks', 'video', lectureId],
    queryFn: async () =>
      (await apiClient.get('/bookmarks', { params: { kind: 'video', refId: lectureId } })).data || [],
    enabled: Boolean(lectureId) && enabled,
  });
}

export function useCreateBookmark(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/bookmarks', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bookmarks', 'video', lectureId] });
      qc.invalidateQueries({ queryKey: attendanceKeys.all });
    },
  });
}

export function useDeleteBookmark(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (bookmarkId) => (await apiClient.delete(`/bookmarks/${bookmarkId}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bookmarks', 'video', lectureId] }),
  });
}

// Section 9.1 (FE6): Video timestamp markers keyed by youtubeId
export function useVideoMarkers(lectureId, youtubeId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['video-markers', lectureId, youtubeId || 'all'],
    queryFn: async () =>
      (await apiClient.get(`/lectures/${lectureId}/markers`, { params: clean({ youtubeId }) })).data,
    enabled: Boolean(lectureId) && enabled,
  });
}

export function useAddVideoMarker(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post(`/lectures/${lectureId}/markers`, payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['video-markers', lectureId] }),
  });
}

export function useDeleteVideoMarker(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (markerId) => (await apiClient.delete(`/lectures/${lectureId}/markers/${markerId}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['video-markers', lectureId] }),
  });
}

export function useLecturePolls(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['lecture-polls', lectureId],
    queryFn: async () => (await apiClient.get(`/lectures/${lectureId}/polls`)).data || [],
    enabled: Boolean(lectureId) && enabled,
  });
}

export function useCreatePoll(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post(`/lectures/${lectureId}/polls`, payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lecture-polls', lectureId] }),
  });
}

export function useClosePoll(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (pollId) => (await apiClient.patch(`/lectures/${lectureId}/polls/${pollId}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lecture-polls', lectureId] }),
  });
}

export function useVotePoll(lectureId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ pollId, option }) =>
      (await apiClient.post(`/lectures/${lectureId}/polls/${pollId}/vote`, { option })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lecture-polls', lectureId] }),
  });
}
