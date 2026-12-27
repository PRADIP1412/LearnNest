import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient as api } from '../../../lib/axios.js';

export function useUnreadCountQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: ['notifications', 'unread-count'],
    enabled,
    queryFn: async () => {
      const res = await api.get('/notifications/unread-count');
      return res.data?.unreadCount ?? 0;
    },
    staleTime: 15_000,
  });
}

export function useNotificationsQuery({ page = 1, limit = 20, unreadOnly = false, enabled = true } = {}) {
  return useQuery({
    queryKey: ['notifications', 'list', { page, limit, unreadOnly }],
    enabled,
    queryFn: async () => {
      const params = { page, limit };
      if (unreadOnly) params.unreadOnly = 'true';
      const res = await api.get('/notifications', { params });
      return {
        items: res.data || [],
        meta: res.meta || { page, limit, total: 0, totalPages: 1, unreadCount: 0 },
      };
    },
  });
}

export function useMarkNotificationReadMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await api.post(`/notifications/${id}/read`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useMarkAllNotificationsReadMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids) => (await api.post('/notifications/read', ids ? { ids } : {})).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useAnnouncementsQuery({ page = 1, limit = 20, search = '', batchId = '' } = {}) {
  return useQuery({
    queryKey: ['announcements', { page, limit, search, batchId }],
    queryFn: async () => {
      const params = { page, limit };
      if (search) params.search = search;
      if (batchId) params.batchId = batchId;
      const res = await api.get('/announcements', { params });
      return {
        items: res.data || [],
        meta: res.meta || { page, limit, total: 0, totalPages: 1 },
      };
    },
  });
}

export function useAnnouncementDetailQuery(id) {
  return useQuery({
    queryKey: ['announcements', 'detail', id],
    enabled: Boolean(id),
    queryFn: async () => (await api.get(`/announcements/${id}`)).data,
  });
}

export function useCreateAnnouncementMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await api.post('/announcements', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['announcements'] }),
  });
}

export function useUpdateAnnouncementMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) => (await api.patch(`/announcements/${id}`, payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['announcements'] }),
  });
}

export function useDeleteAnnouncementMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await api.delete(`/announcements/${id}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['announcements'] }),
  });
}

export function usePublicCoursesQuery() {
  return useQuery({
    queryKey: ['public', 'courses'],
    queryFn: async () => (await api.get('/public/courses')).data || [],
  });
}

export function useSubmitPublicTicketMutation() {
  return useMutation({
    mutationFn: async (payload) => (await api.post('/tickets', payload)).data,
  });
}

export function useSubmitTicketMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await api.post('/tickets', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tickets'] }),
  });
}

export function useTicketsQuery({ page = 1, limit = 20, kind = '', status = '', search = '', duplicateOnly = false } = {}) {
  return useQuery({
    queryKey: ['tickets', { page, limit, kind, status, search, duplicateOnly }],
    queryFn: async () => {
      const params = { page, limit };
      if (kind) params.kind = kind;
      if (status) params.status = status;
      if (search) params.search = search;
      if (duplicateOnly) params.duplicateOnly = 'true';
      const res = await api.get('/tickets', { params });
      return {
        items: res.data || [],
        meta: res.meta || { page, limit, total: 0, totalPages: 1 },
      };
    },
  });
}

export function useReplyTicketMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, text }) => (await api.post(`/tickets/${id}/replies`, { text })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tickets'] }),
  });
}

export function useUpdateTicketStatusMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status, decisionReason }) =>
      (await api.patch(`/tickets/${id}`, { status, decisionReason })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tickets'] }),
  });
}

export function useApproveAdmissionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) => (await api.post(`/tickets/${id}/approve`, payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tickets'] });
      qc.invalidateQueries({ queryKey: ['users'] });
    },
  });
}

export function useRejectAdmissionMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }) => (await api.post(`/tickets/${id}/reject`, { reason })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tickets'] }),
  });
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => (await api.get('/settings')).data.settings,
  });
}

export function useUpdateSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await api.patch('/settings', payload)).data.settings,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}
