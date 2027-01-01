import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { getStoredToken } from '../../auth/api/authStorage.js';

export function uploadQuestionImage({ file, onProgress }) {
  return new Promise(async (resolve, reject) => {
    try {
      const signRes = await apiClient.post('/uploads/sign', {
        purpose: 'question_image',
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
      form.append('allowed_formats', 'jpg,jpeg,png');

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
            resolve({
              publicId: json.public_id,
              name: file.name,
              type: file.type,
              size: file.size,
            });
          } else {
            reject(new Error(json?.error?.message || 'Image upload failed.'));
          }
        } catch {
          reject(new Error('Image upload failed.'));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during image upload.'));
      xhr.send(form);
    } catch (err) {
      reject(err);
    }
  });
}

export function useQuestions(params, options = {}) {
  return useQuery({
    queryKey: ['questions', params],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/questions', { params });
      return { items: res.data || [], meta: res.meta };
    },
  });
}

export function useCreateQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/questions', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['questions'] }),
  });
}

export function useUpdateQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.patch(`/questions/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['questions'] });
      qc.invalidateQueries({ queryKey: ['tests'] });
    },
  });
}

export function useRetireQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.delete(`/questions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['questions'] }),
  });
}

export function useImportQuestionsCsv() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/questions/import', body),
    onSuccess: (_data, vars) => {
      if (vars.mode === 'commit') qc.invalidateQueries({ queryKey: ['questions'] });
    },
  });
}

export async function downloadQuestionsCsvTemplate() {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const token = getStoredToken();
  const resp = await fetch(`${baseUrl}/questions/template`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) throw new Error('Could not download CSV template.');
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'questions-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function useTests(params) {
  return useQuery({
    queryKey: ['tests', params],
    queryFn: async () => {
      const res = await apiClient.get('/tests', { params });
      return { items: res.data || [], meta: res.meta };
    },
  });
}

export function useTest(id, options = {}) {
  return useQuery({
    queryKey: ['test', id],
    enabled: Boolean(id) && (options.enabled ?? true),
    queryFn: async () => {
      const res = await apiClient.get(`/tests/${id}`);
      return res.data.test;
    },
  });
}

export function useCreateTest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/tests', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tests'] }),
  });
}

export function useUpdateTest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.patch(`/tests/${id}`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['tests'] });
      qc.invalidateQueries({ queryKey: ['test', vars.id] });
    },
  });
}

export function usePublishTest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.post(`/tests/${id}/publish`),
    onSuccess: (_d, id) => {
      qc.invalidateQueries({ queryKey: ['tests'] });
      qc.invalidateQueries({ queryKey: ['test', id] });
    },
  });
}

export function useStartAttempt() {
  return useMutation({
    mutationFn: async (testId) => {
      const res = await apiClient.post(`/tests/${testId}/attempts`);
      return res.data.attempt;
    },
  });
}

export function useAttempt(attemptId, options = {}) {
  return useQuery({
    queryKey: ['attempt', attemptId],
    enabled: Boolean(attemptId) && (options.enabled ?? true),
    queryFn: async () => {
      const res = await apiClient.get(`/attempts/${attemptId}`);
      return res.data.attempt;
    },
  });
}

export function useSubmitAttempt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (attemptId) => {
      const res = await apiClient.post(`/attempts/${attemptId}/submit`);
      return res.data.attempt;
    },
    onSuccess: (att) => {
      qc.invalidateQueries({ queryKey: ['tests'] });
      qc.invalidateQueries({ queryKey: ['attempt', att?.id] });
    },
  });
}

export function useTestResults(testId) {
  return useQuery({
    queryKey: ['test-results', testId],
    enabled: Boolean(testId),
    queryFn: async () => {
      const res = await apiClient.get(`/tests/${testId}/results`);
      return res.data;
    },
  });
}

export function useRegradeTest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.post(`/tests/${id}/regrade`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['test-results', vars.id] });
      qc.invalidateQueries({ queryKey: ['manual-grading', vars.id] });
      qc.invalidateQueries({ queryKey: ['test', vars.id] });
      qc.invalidateQueries({ queryKey: ['tests'] });
    },
  });
}

export function useManualGradingQueue(testId, options = {}) {
  return useQuery({
    queryKey: ['manual-grading', testId],
    enabled: Boolean(testId) && (options.enabled ?? true),
    queryFn: async () => {
      const res = await apiClient.get(`/tests/${testId}/manual-grading`);
      return res.data;
    },
  });
}

export function useSubmitManualGrades() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ attemptId, expectedGradingRevision, grades }) =>
      apiClient.patch(`/attempts/${attemptId}/manual-grade`, {
        expectedGradingRevision,
        grades,
      }),
    onSuccess: (_d, vars) => {
      if (vars.testId) {
        qc.invalidateQueries({ queryKey: ['manual-grading', vars.testId] });
        qc.invalidateQueries({ queryKey: ['test-results', vars.testId] });
      } else {
        qc.invalidateQueries({ queryKey: ['manual-grading'] });
        qc.invalidateQueries({ queryKey: ['test-results'] });
      }
      qc.invalidateQueries({ queryKey: ['tests'] });
    },
  });
}

export function useSavedQuestions(options = {}) {
  return useQuery({
    queryKey: ['bookmarks', 'question'],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/bookmarks', { params: { kind: 'question' } });
      return res.data || [];
    },
  });
}

export function useSaveQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ questionId, note = '' }) =>
      apiClient.post('/bookmarks', { kind: 'question', refId: questionId, note }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bookmarks', 'question'] }),
  });
}

export function useRemoveSavedQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bookmarkId) => apiClient.delete(`/bookmarks/${bookmarkId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bookmarks', 'question'] }),
  });
}

export function useCreateManualDailyQuiz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/tests/daily', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tests'] }),
  });
}

export function useCreateDppFromToday() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/tests/dpp/from-today', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tests'] }),
  });
}

export function useCreateOfflineExam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/tests/offline', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tests'] }),
  });
}

export function useSaveOfflineResults() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.put(`/tests/${id}/results`, body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['test-results', vars.id] });
      qc.invalidateQueries({ queryKey: ['tests'] });
    },
  });
}

export function useSaveAutoDailyQuizConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ batchId, body }) =>
      apiClient.put(`/batches/${batchId}/auto-daily-quiz`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tests'] }),
  });
}

export function usePerformance(params = {}) {
  return useQuery({
    queryKey: ['performance', params],
    queryFn: async () => {
      const res = await apiClient.get('/performance', { params });
      return res.data;
    },
  });
}

export async function downloadReportCardPdf({ studentId } = {}) {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const token = getStoredToken();
  const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
  const resp = await fetch(`${baseUrl}/performance/report-card${qs}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    let msg = 'Could not download report card.';
    try {
      const j = await resp.json();
      if (j?.error?.message) msg = j.error.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'report-card.pdf';
  a.click();
  URL.revokeObjectURL(url);
}
