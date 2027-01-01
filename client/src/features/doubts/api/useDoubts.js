import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export function uploadPrivateAsset({ purpose, file, onProgress }) {
  return new Promise(async (resolve, reject) => {
    try {
      const signRes = await apiClient.post('/uploads/sign', {
        purpose,
        mimeType: file.type,
        size: file.size,
      });
      const sig = signRes.data;
      const form = new FormData();
      form.append('file', file);
      form.append('api_key', sig.apiKey);
      form.append('timestamp', String(sig.timestamp));
      form.append('signature', sig.signature);
      form.append('folder', sig.folder);
      form.append('public_id', sig.publicId);
      form.append('type', sig.type);
      if (sig.resourceType === 'image') form.append('allowed_formats', 'jpg,jpeg,png');

      const xhr = new XMLHttpRequest();
      xhr.open('POST', sig.uploadUrl);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve({ publicId: json.public_id, name: file.name, type: file.type, size: file.size });
          } else {
            reject(new Error(json?.error?.message || 'Upload failed.'));
          }
        } catch {
          reject(new Error('Upload failed.'));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload.'));
      xhr.send(form);
    } catch (err) {
      reject(err);
    }
  });
}

export function useDoubts(params = {}) {
  return useQuery({
    queryKey: ['doubts', params],
    queryFn: async () => {
      const res = await apiClient.get('/doubts', { params });
      return { items: res.data || [], meta: res.meta };
    },
  });
}

export function useDoubt(id) {
  return useQuery({
    queryKey: ['doubt', id],
    enabled: Boolean(id),
    queryFn: async () => {
      const res = await apiClient.get(`/doubts/${id}`);
      return res.data.doubt;
    },
  });
}

export function useCreateDoubt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/doubts', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['doubts'] }),
  });
}

export function useUpdateDoubt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.patch(`/doubts/${id}`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['doubts'] });
      qc.invalidateQueries({ queryKey: ['doubt', vars.id] });
    },
  });
}

export function useAddDoubtReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.post(`/doubts/${id}/replies`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['doubts'] });
      qc.invalidateQueries({ queryKey: ['doubt', vars.id] });
    },
  });
}

export function useToggleHelpful() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, replyId, helpful }) =>
      apiClient.patch(`/doubts/${id}/replies/${replyId}`, { helpful }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['doubt', vars.id] });
    },
  });
}

export function useResolveDoubt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.post(`/doubts/${id}/resolve`),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ['doubts'] });
      qc.invalidateQueries({ queryKey: ['doubt', id] });
    },
  });
}

// Section 9.1 (FE7): Similar Solved Doubts & Response Times
export function useSimilarDoubts({ subjectId, topicId, title, text, excludeDoubtId, enabled = true }) {
  return useQuery({
    queryKey: ['doubts-similar', subjectId, topicId || '', title || '', text || '', excludeDoubtId || ''],
    enabled: Boolean(enabled && subjectId && (topicId || `${title || ''} ${text || ''}`.trim().length >= 3)),
    staleTime: 15_000,
    retry: false,
    queryFn: async () => {
      const res = await apiClient.post('/doubts/similar', {
        subjectId,
        topicId: topicId || null,
        title: title || '',
        text: text || '',
        ...(excludeDoubtId ? { excludeDoubtId } : {}),
      });
      return res.data || [];
    },
  });
}

export function useSharedDoubts(params = {}, options = {}) {
  return useQuery({
    queryKey: ['doubts-shared', params],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/doubts/shared', { params });
      return { items: res.data || [], meta: res.meta };
    },
  });
}

export function useShareDoubt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.post(`/doubts/${id}/share`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['doubt', vars.id] });
      qc.invalidateQueries({ queryKey: ['doubts-shared'] });
      qc.invalidateQueries({ queryKey: ['doubts-similar'] });
    },
  });
}

export function useUnshareDoubt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.delete(`/doubts/${id}/share`),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ['doubt', id] });
      qc.invalidateQueries({ queryKey: ['doubts-shared'] });
      qc.invalidateQueries({ queryKey: ['doubts-similar'] });
    },
  });
}

export function useUnshareSharedDoubtById() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sharedId) => apiClient.delete(`/doubts/shared/${sharedId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['doubts-shared'] });
      qc.invalidateQueries({ queryKey: ['doubts-similar'] });
      qc.invalidateQueries({ queryKey: ['doubt'] });
    },
  });
}

export function useDoubtResponseTimes(params = {}, options = {}) {
  return useQuery({
    queryKey: ['doubts-response-times', params],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/doubts/response-times', { params });
      return res.data;
    },
  });
}

export function useConversations() {
  return useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      const res = await apiClient.get('/conversations');
      return res.data || [];
    },
  });
}

export function useChatContacts(options = {}) {
  return useQuery({
    queryKey: ['chat-contacts'],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/conversations/contacts');
      return res.data || { batches: [], contacts: [] };
    },
  });
}

export function useOpenConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/conversations', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }),
  });
}

export function useReportedMessages(status = 'open', options = {}) {
  return useQuery({
    queryKey: ['chat-reports', status],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/conversations/reports', { params: { status } });
      return res.data || [];
    },
  });
}

export function useResolveChatReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, action }) =>
      apiClient.patch(`/conversations/reports/${messageId}`, { action }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['chat-reports'] }),
  });
}
