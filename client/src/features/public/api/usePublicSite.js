import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export function usePublicSiteQuery() {
  return useQuery({
    queryKey: ['public', 'site'],
    queryFn: async () => (await apiClient.get('/public')).data,
    staleTime: 5 * 60 * 1000,
  });
}
