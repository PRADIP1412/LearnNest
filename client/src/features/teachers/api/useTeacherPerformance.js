import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export function useTeachersPerformanceQuery(params = {}, options = {}) {
  return useQuery({
    queryKey: ['teachers-performance', 'all', params],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/teachers/performance', { params });
      return {
        range: res.data?.range,
        teachers: res.data?.teachers || [],
        meta: res.meta,
      };
    },
  });
}

export function useTeacherPerformanceDetailQuery(teacherId, params = {}, options = {}) {
  return useQuery({
    queryKey: ['teachers-performance', teacherId, params],
    enabled: Boolean(teacherId) && (options.enabled ?? true),
    queryFn: async () => {
      const res = await apiClient.get(`/teachers/${teacherId}/performance`, { params });
      return res.data?.performance;
    },
  });
}
