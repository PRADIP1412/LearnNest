import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export const ptmKeys = {
  all: ['ptm'],
  slots: (params) => ['ptm', 'slots', params || {}],
  teachers: (childId) => ['ptm', 'teachers', childId || 'all'],
};

export function usePtmSlotsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: ptmKeys.slots(params),
    queryFn: async () => {
      const res = await apiClient.get('/ptm/slots', { params });
      return { items: res.data || [], meta: res.meta || null };
    },
    enabled,
  });
}

export function useParentPtmTeachersQuery(childId, { enabled = true } = {}) {
  return useQuery({
    queryKey: ptmKeys.teachers(childId),
    queryFn: async () => {
      const res = await apiClient.get('/ptm/teachers', {
        params: childId ? { childId } : undefined,
      });
      return res.data || [];
    },
    enabled,
  });
}

export function useCreatePtmSlotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/ptm/slots', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ptmKeys.all }),
  });
}

export function useBookPtmSlotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ slotId, studentId, note }) =>
      (await apiClient.post(`/ptm/slots/${slotId}/book`, { studentId, note })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ptmKeys.all }),
  });
}

export function useCancelPtmSlotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ slotId, reason }) =>
      (await apiClient.post(`/ptm/slots/${slotId}/cancel`, { reason })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ptmKeys.all }),
  });
}

export function useCompletePtmSlotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (slotId) =>
      (await apiClient.post(`/ptm/slots/${slotId}/complete`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ptmKeys.all }),
  });
}

export function useDeletePtmSlotMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (slotId) => (await apiClient.delete(`/ptm/slots/${slotId}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ptmKeys.all }),
  });
}
