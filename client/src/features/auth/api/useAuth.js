import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export const authKeys = {
  me: ['auth', 'me'],
};

export function useMeQuery({ enabled = true } = {}) {
  return useQuery({
    queryKey: authKeys.me,
    queryFn: async () => {
      const res = await apiClient.get('/me');
      return res.data.user;
    },
    enabled,
    retry: false,
    staleTime: 60 * 1000,
  });
}

export function useLoginMutation() {
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post('/auth/login', payload);
      return res.data;
    },
  });
}

export function useForgotPasswordMutation() {
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post('/auth/forgot-password', payload);
      return res.data;
    },
  });
}

export function useResetPasswordMutation() {
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post('/auth/reset-password', payload);
      return res.data;
    },
  });
}

export function useChangePasswordMutation() {
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post('/auth/change-password', payload);
      return res.data;
    },
  });
}

export function useLogoutAllMutation() {
  return useMutation({
    mutationFn: async () => {
      const res = await apiClient.post('/auth/logout-all');
      return res.data;
    },
  });
}

export function useUpdateMeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.patch('/me', payload);
      return res.data.user;
    },
    onSuccess: (updatedUser) => {
      queryClient.setQueryData(authKeys.me, updatedUser);
    },
  });
}

/**
 * Requests a signed Cloudinary payload from the server, uploads the image directly
 * to Cloudinary, and returns { publicId, name } for PATCH /me verification.
 */
export async function uploadAvatarSigned(file) {
  const signRes = await apiClient.post('/uploads/sign', {
    purpose: 'avatar',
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
  formData.append('allowed_formats', sign.allowedFormats.join(','));

  const uploadRes = await fetch(sign.uploadUrl, {
    method: 'POST',
    body: formData,
  });

  if (!uploadRes.ok) {
    const errBody = await uploadRes.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || 'Failed to upload image.');
  }

  const uploaded = await uploadRes.json();
  return {
    publicId: uploaded.public_id,
    name: file.name || 'avatar',
  };
}
