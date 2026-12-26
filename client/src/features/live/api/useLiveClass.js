import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { scheduleKeys } from '../../schedule/api/useSchedule.js';
import { attendanceKeys } from '../../attendance/api/useAttendance.js';

export function useLiveState(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['live-state', lectureId],
    queryFn: async () => (await apiClient.get(`/lectures/${lectureId}/live`)).data,
    enabled: Boolean(lectureId) && enabled,
    refetchInterval: (q) => (q.state.data?.status === 'live' ? 15000 : false),
  });
}

export function useStartLiveClass() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lectureId) => (await apiClient.post(`/lectures/${lectureId}/start`)).data,
    onSuccess: (_data, lectureId) => {
      qc.invalidateQueries({ queryKey: ['live-state', lectureId] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
    },
  });
}

export function useEndLiveClass() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (lectureId) => (await apiClient.post(`/lectures/${lectureId}/end`)).data,
    onSuccess: (_data, lectureId) => {
      qc.invalidateQueries({ queryKey: ['live-state', lectureId] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: attendanceKeys.all });
    },
  });
}

export function useJoinLiveClass() {
  return useMutation({
    mutationFn: async (lectureId) => (await apiClient.post(`/lectures/${lectureId}/join`)).data,
  });
}

export function useRecordingLinks(lectureId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['recording-links', lectureId],
    queryFn: async () => (await apiClient.get(`/lectures/${lectureId}/recording-links`)).data,
    enabled: Boolean(lectureId) && enabled,
  });
}

export function useSaveRecordingLinks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lectureId, parts }) =>
      (await apiClient.put(`/lectures/${lectureId}/recording-links`, { parts })).data,
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['recording-links', vars.lectureId] });
      qc.invalidateQueries({ queryKey: ['live-state', vars.lectureId] });
      qc.invalidateQueries({ queryKey: scheduleKeys.lectures });
      qc.invalidateQueries({ queryKey: attendanceKeys.all });
    },
  });
}

export async function fetchConversationMessages(conversationId) {
  const res = await apiClient.get(`/conversations/${conversationId}/messages`, {
    params: { page: 1, limit: 100 },
  });
  return res.data || [];
}

export async function sendChatMessageRest(conversationId, text) {
  const res = await apiClient.post(`/conversations/${conversationId}/messages`, { text });
  return res.data.message;
}

export async function deleteChatMessageRest(conversationId, messageId) {
  const res = await apiClient.delete(`/conversations/${conversationId}/messages/${messageId}`);
  return res.data;
}

export async function setHandApi(lectureId, raised) {
  return (await apiClient.post(`/lectures/${lectureId}/hand`, { raised })).data;
}

export async function setParticipantMicApi(lectureId, userId, allow) {
  return (await apiClient.post(`/lectures/${lectureId}/participants/${userId}/mic`, { allow })).data;
}

export async function muteAllApi(lectureId) {
  return (await apiClient.post(`/lectures/${lectureId}/mute-all`)).data;
}

export async function removeParticipantApi(lectureId, userId) {
  return (await apiClient.post(`/lectures/${lectureId}/participants/${userId}/remove`)).data;
}

export async function toggleChatApi(lectureId, disabled) {
  return (await apiClient.post(`/lectures/${lectureId}/chat-toggle`, { disabled })).data;
}

export async function setRecordingStateApi(lectureId, { active, deviceId }) {
  return (
    await apiClient.post(`/lectures/${lectureId}/recording-state`, { active, deviceId })
  ).data;
}

export async function switchYouTubeApi(lectureId, url) {
  return (await apiClient.post(`/lectures/${lectureId}/youtube`, { url })).data;
}
