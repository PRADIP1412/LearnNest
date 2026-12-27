import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export function useAiStatusQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: ['ai', 'status'],
    enabled,
    staleTime: 30_000,
    queryFn: async () => (await apiClient.get('/ai/status')).data,
  });
}

export function useAiChatMutation() {
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/ai/chat', payload)).data,
  });
}

export function useGenerateAiQuestionsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/ai/questions', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['questions'] }),
  });
}

export function useApproveQuestionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.post(`/questions/${id}/approve`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['questions'] }),
  });
}

export function useRevisionQuery({ batchId = '', enabled = true } = {}) {
  return useQuery({
    queryKey: ['revision', { batchId }],
    enabled,
    queryFn: async () => {
      const params = batchId ? { batchId } : undefined;
      return (await apiClient.get('/revision', { params })).data;
    },
  });
}

export function useCreateRevisionQuizMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload = {}) => (await apiClient.post('/revision/quiz', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['revision'] }),
  });
}

export function useCreateDppFromWeakMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/revision/dpp', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['revision'] });
      qc.invalidateQueries({ queryKey: ['tests'] });
    },
  });
}
