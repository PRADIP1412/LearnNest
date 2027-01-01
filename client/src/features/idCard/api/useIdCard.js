import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

export const idCardKeys = {
  me: ['id-cards', 'me'],
  student: (studentId) => ['id-cards', 'student', studentId],
  verify: (token) => ['id-cards', 'verify', token],
};

export function useMyIdCardQuery() {
  return useQuery({
    queryKey: idCardKeys.me,
    queryFn: async () => (await apiClient.get('/id-cards/me')).data,
  });
}

export function useAdminStudentIdCardQuery(studentId, { enabled = true } = {}) {
  return useQuery({
    queryKey: idCardKeys.student(studentId),
    queryFn: async () => (await apiClient.get(`/id-cards/students/${studentId}`)).data,
    enabled: Boolean(studentId) && enabled,
  });
}

export function useVerifyIdCardQuery(token) {
  return useQuery({
    queryKey: idCardKeys.verify(token),
    queryFn: async () => (await apiClient.get(`/id-cards/verify/${encodeURIComponent(token)}`)).data,
    enabled: Boolean(token),
    retry: false,
  });
}

export function useIssueIdCardMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (studentId) =>
      (await apiClient.post(`/id-cards/students/${studentId}/issue`)).data,
    onSuccess: (_data, studentId) => {
      qc.invalidateQueries({ queryKey: idCardKeys.student(studentId) });
    },
  });
}

export function useReissueIdCardMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ studentId, reason }) =>
      (await apiClient.post(`/id-cards/students/${studentId}/reissue`, { reason })).data,
    onSuccess: (_data, { studentId }) => {
      qc.invalidateQueries({ queryKey: idCardKeys.student(studentId) });
    },
  });
}

export function useRevokeIdCardMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ cardId, reason, studentId }) =>
      (await apiClient.post(`/id-cards/${cardId}/revoke`, { reason })).data,
    onSuccess: (_data, { studentId }) => {
      if (studentId) qc.invalidateQueries({ queryKey: idCardKeys.student(studentId) });
    },
  });
}

export async function downloadIdCardPdf(endpoint, filename = 'student-id-card.pdf') {
  const token = localStorage.getItem('learnnest-token');
  const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const res = await fetch(`${baseURL}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    let msg = 'Failed to download ID card PDF.';
    try {
      const json = await res.json();
      msg = json?.error?.message || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
