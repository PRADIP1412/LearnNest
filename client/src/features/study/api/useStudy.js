import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

/**
 * Signed direct private Cloudinary upload with live progress callback.
 */
export async function uploadSignedStudyFile({ file, purpose, onProgress }) {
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
  if (sig.resourceType === 'image' && purpose === 'study_file') {
    form.append('allowed_formats', 'jpg,jpeg,png');
  } else if (sig.resourceType === 'image' && purpose === 'submission_file') {
    form.append('allowed_formats', 'jpg,jpeg,png');
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', sig.uploadUrl);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve({
            publicId: data.public_id || sig.fullPublicId,
            name: file.name,
            size: file.size,
            type: file.type,
          });
        } catch {
          reject(new Error('Upload succeeded but response was unreadable.'));
        }
      } else {
        let msg = 'Upload failed. Please try again.';
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {
          // ignore
        }
        reject(new Error(msg));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during upload.'));
    xhr.send(form);
  });
}

export async function openExpiringFile(endpointPath) {
  const res = await apiClient.get(endpointPath);
  const url = res.data?.url;
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
  return res.data;
}

// Materials
export function useMaterialsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['materials', params],
    queryFn: async () => {
      const res = await apiClient.get('/materials', { params: clean(params) });
      return { items: res.data || [], meta: res.meta || null };
    },
    enabled,
  });
}

export function useCreateMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/materials', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['materials'] }),
  });
}

export function useUpdateMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) => (await apiClient.patch(`/materials/${id}`, payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['materials'] }),
  });
}

export function useHideMaterial() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.delete(`/materials/${id}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['materials'] }),
  });
}

// Assignments
export function useAssignmentsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['assignments', params],
    queryFn: async () => {
      const res = await apiClient.get('/assignments', { params: clean(params) });
      return { items: res.data || [], meta: res.meta || null };
    },
    enabled,
  });
}

export function useAssignmentDetail(id, params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['assignment', id, params],
    queryFn: async () => (await apiClient.get(`/assignments/${id}`, { params: clean(params) })).data,
    enabled: Boolean(id) && enabled,
  });
}

export function useCreateAssignments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/assignments', payload)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assignments'] }),
  });
}

export function useUpdateAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) => (await apiClient.patch(`/assignments/${id}`, payload)).data,
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['assignments'] });
      qc.invalidateQueries({ queryKey: ['assignment', vars.id] });
      qc.invalidateQueries({ queryKey: ['assignment-submissions', vars.id] });
    },
  });
}

export function useDeleteAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id) => (await apiClient.delete(`/assignments/${id}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assignments'] }),
  });
}

export function useSubmitAssignment(assignmentId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (files) =>
      (await apiClient.put(`/assignments/${assignmentId}/submission`, { files })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assignments'] });
      qc.invalidateQueries({ queryKey: ['assignment', assignmentId] });
    },
  });
}

export function useAssignmentSubmissions(assignmentId, statusFilter = '', { enabled = true } = {}) {
  return useQuery({
    queryKey: ['assignment-submissions', assignmentId, statusFilter],
    queryFn: async () =>
      (
        await apiClient.get(`/assignments/${assignmentId}/submissions`, {
          params: statusFilter ? { status: statusFilter } : undefined,
        })
      ).data,
    enabled: Boolean(assignmentId) && enabled,
  });
}

export function useGradeSubmission(assignmentId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ submissionId, marks, feedback, expectedRevision }) =>
      (await apiClient.patch(`/submissions/${submissionId}`, { marks, feedback, expectedRevision })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assignment-submissions', assignmentId] });
      qc.invalidateQueries({ queryKey: ['assignments'] });
    },
  });
}

export function useReturnSubmission(assignmentId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ submissionId, note, expectedRevision }) =>
      (await apiClient.post(`/submissions/${submissionId}/return`, { note, expectedRevision })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assignment-submissions', assignmentId] });
      qc.invalidateQueries({ queryKey: ['assignments'] });
    },
  });
}
