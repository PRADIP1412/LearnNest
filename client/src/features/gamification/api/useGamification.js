import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export const gamificationKeys = {
  rules: ['gamification', 'rules'],
  me: ['gamification', 'me'],
  student: (studentId) => ['gamification', 'student', studentId],
  leaderboard: (batchId) => ['gamification', 'leaderboard', batchId],
  competitions: (params) => ['competitions', params || {}],
  competition: (id) => ['competitions', 'detail', id],
};

export function useGamificationRulesQuery() {
  return useQuery({
    queryKey: gamificationKeys.rules,
    queryFn: async () => (await apiClient.get('/gamification/rules')).data,
    staleTime: 1000 * 60 * 30,
  });
}

export function useMyGamificationQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: gamificationKeys.me,
    queryFn: async () => (await apiClient.get('/gamification/me')).data,
    enabled,
  });
}

export function useStudentGamificationQuery(studentId, { enabled = true } = {}) {
  return useQuery({
    queryKey: gamificationKeys.student(studentId),
    queryFn: async () => (await apiClient.get(`/gamification/students/${studentId}`)).data,
    enabled: Boolean(studentId) && enabled,
  });
}

export function useBatchXpLeaderboardQuery(batchId, { enabled = true } = {}) {
  return useQuery({
    queryKey: gamificationKeys.leaderboard(batchId),
    queryFn: async () => (await apiClient.get(`/gamification/batches/${batchId}/leaderboard`)).data,
    enabled: Boolean(batchId) && enabled,
  });
}

export function useCompetitionsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: gamificationKeys.competitions(params),
    queryFn: async () => {
      const res = await apiClient.get('/competitions', { params });
      return { items: res.data || [], meta: res.meta || null };
    },
    enabled,
  });
}

export function useCompetitionDetailQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: gamificationKeys.competition(id),
    queryFn: async () => (await apiClient.get(`/competitions/${id}`)).data,
    enabled: Boolean(id) && enabled,
  });
}

export function useCreateCompetitionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/competitions', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['competitions'] });
    },
  });
}

export function useFinaliseCompetitionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.post(`/competitions/${id}/finalise`)).data,
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['competitions'] });
      qc.invalidateQueries({ queryKey: gamificationKeys.competition(id) });
    },
  });
}

export function useCancelCompetitionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }) =>
      (await apiClient.post(`/competitions/${id}/cancel`, { reason })).data,
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: ['competitions'] });
      qc.invalidateQueries({ queryKey: gamificationKeys.competition(id) });
    },
  });
}
