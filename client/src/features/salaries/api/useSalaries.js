import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { getStoredToken } from '../../auth/api/authStorage.js';

export function useSalaryTeachersQuery(options = {}) {
  return useQuery({
    queryKey: ['salaries', 'teachers'],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/salaries/teachers');
      return res.data?.teachers || [];
    },
  });
}

export function useSalariesQuery(params = {}, options = {}) {
  return useQuery({
    queryKey: ['salaries', 'list', params],
    enabled: options.enabled ?? true,
    queryFn: async () => {
      const res = await apiClient.get('/salaries', { params });
      return { salaries: res.data?.salaries || [], meta: res.meta };
    },
  });
}

export function useCreateSalaryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => apiClient.post('/salaries', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['salaries'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useUpdateSalaryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }) => apiClient.patch(`/salaries/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['salaries'] }),
  });
}

export function useDeleteSalaryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.delete(`/salaries/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['salaries'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function usePaySalaryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body, idempotencyKey }) =>
      apiClient.post(`/salaries/${id}/pay`, body, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['salaries'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export function useReverseSalaryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }) => apiClient.post(`/salaries/${id}/reverse`, { reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['salaries'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
}

export async function downloadSalarySlipPdf(id, slipNoOrMonth = 'slip') {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const token = getStoredToken();
  const resp = await fetch(`${baseUrl}/salaries/${encodeURIComponent(id)}/slip`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  });
  if (!resp.ok) {
    let msg = 'Could not download salary slip.';
    try {
      const json = await resp.json();
      if (json?.error?.message) msg = json.error.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `salary-slip-${String(slipNoOrMonth).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadSalariesCsv(params = {}) {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const token = getStoredToken();
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  });
  const resp = await fetch(`${baseUrl}/salaries/export?${qs.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    cache: 'no-store',
  });
  if (!resp.ok) throw new Error('Could not export salaries CSV.');
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'learnnest-salaries.csv';
  a.click();
  URL.revokeObjectURL(url);
}
