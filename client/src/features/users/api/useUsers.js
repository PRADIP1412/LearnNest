import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export const usersKeys = {
  all: ['users'],
  list: (params) => ['users', 'list', params],
  detail: (id) => ['users', 'detail', id],
};

export const activityLogsKeys = {
  all: ['activity-logs'],
  list: (params) => ['activity-logs', 'list', params],
};

export function useUsersQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: usersKeys.list(params),
    queryFn: async () => {
      const cleanParams = Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
      );
      const res = await apiClient.get('/users', { params: cleanParams });
      return { users: res.data.users, meta: res.meta };
    },
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useUserQuery(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: usersKeys.detail(id),
    queryFn: async () => {
      const res = await apiClient.get(`/users/${id}`);
      return res.data.user;
    },
    enabled: Boolean(id) && enabled,
    staleTime: 15 * 1000,
  });
}

export function useCreateUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post('/users', payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: usersKeys.all });
      queryClient.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateUserMutation(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.patch(`/users/${id}`, payload);
      return res.data.user;
    },
    onSuccess: (updatedUser) => {
      queryClient.setQueryData(usersKeys.detail(id), updatedUser);
      queryClient.invalidateQueries({ queryKey: ['users', 'list'] });
      queryClient.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useResetUserPasswordMutation(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await apiClient.post(`/users/${id}/reset-password`);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: usersKeys.detail(id) });
      queryClient.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useActivityLogsQuery(params = {}) {
  return useQuery({
    queryKey: activityLogsKeys.list(params),
    queryFn: async () => {
      const cleanParams = Object.fromEntries(
        Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
      );
      const res = await apiClient.get('/activity-logs', { params: cleanParams });
      return { logs: res.data.logs, meta: res.meta };
    },
    staleTime: 15 * 1000,
  });
}

/**
 * Uploads a private (authenticated) student document directly to Cloudinary
 * using server-signed parameters, returning { publicId, name } for verification.
 */
export async function uploadStudentDocumentSigned({ studentId, file }) {
  const signRes = await apiClient.post('/uploads/sign', {
    purpose: 'student_document',
    studentId,
    mimeType: file.type,
    size: file.size,
  });
  const sign = signRes.data;

  const formData = new FormData();
  formData.append('file', file);
  formData.append('api_key', sign.apiKey);
  formData.append('timestamp', String(sign.timestamp));
  formData.append('signature', sign.signature);
  formData.append('folder', sign.folder);
  formData.append('public_id', sign.publicId);
  formData.append('type', sign.type);
  if (sign.resourceType !== 'raw') {
    formData.append('allowed_formats', sign.allowedFormats.join(','));
  }

  const uploadRes = await fetch(sign.uploadUrl, {
    method: 'POST',
    body: formData,
  });

  if (!uploadRes.ok) {
    const errBody = await uploadRes.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || 'Document upload failed.');
  }

  const uploaded = await uploadRes.json();
  return {
    publicId: uploaded.public_id,
    name: file.name || 'document',
  };
}
