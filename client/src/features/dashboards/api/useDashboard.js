import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';

export const dashboardKeys = {
  all: ['dashboard'],
  byUserAndChild: (userId, childId) => ['dashboard', userId || 'anon', childId || 'default'],
  history: (viewerId, userId) => ['academic-history', viewerId || 'anon', userId || 'me'],
};

export function useDashboardQuery({ childId = '', enabled = true } = {}) {
  const { user } = useAuth();
  const userId = user?.id || user?._id || '';
  return useQuery({
    queryKey: dashboardKeys.byUserAndChild(userId, childId),
    queryFn: async () => {
      const params = childId ? { childId } : undefined;
      return (await apiClient.get('/dashboard', { params })).data;
    },
    enabled: Boolean(userId) && enabled,
    staleTime: 30 * 1000,
  });
}

export function useAcademicHistoryQuery(userId = 'me', { enabled = true } = {}) {
  const { user } = useAuth();
  const viewerId = user?.id || user?._id || '';
  return useQuery({
    queryKey: dashboardKeys.history(viewerId, userId),
    queryFn: async () => (await apiClient.get(`/users/${userId}/history`)).data,
    enabled: Boolean(viewerId) && Boolean(userId) && enabled,
    staleTime: 30 * 1000,
  });
}
