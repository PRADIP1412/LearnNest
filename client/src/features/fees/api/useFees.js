import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { academicsKeys } from '../../academics/api/useAcademics.js';
import { activityLogsKeys } from '../../users/api/useUsers.js';

export const feeKeys = {
  plans: ['fee-plans'],
  planList: (params) => ['fee-plans', 'list', params],
  invoices: ['invoices'],
  invoiceList: (params) => ['invoices', 'list', params],
  defaulters: (params) => ['invoices', 'defaulters', params],
  notBilled: (params) => ['invoices', 'not-billed', params],
  payments: ['payments'],
  paymentList: (params) => ['payments', 'list', params],
  feeImpact: (enrollmentId, date) => ['enrollments', 'fee-impact', enrollmentId, date || 'today'],
};

function clean(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null)
  );
}

export function useFeePlansQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.planList(params),
    queryFn: async () => {
      const res = await apiClient.get('/fee-plans', { params: clean(params) });
      return { feePlans: res.data.feePlans, meta: res.meta };
    },
    enabled,
    staleTime: 15 * 1000,
  });
}

export function useCreateFeePlanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/fee-plans', payload)).data.feePlan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.plans });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useUpdateFeePlanMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/fee-plans/${id}`, payload)).data.feePlan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.plans });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useGenerateInvoicesMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/invoices/generate', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: feeKeys.plans });
      qc.invalidateQueries({ queryKey: academicsKeys.enrollments });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useInvoicesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.invoiceList(params),
    queryFn: async () => {
      const res = await apiClient.get('/invoices', { params: clean(params) });
      return { invoices: res.data.invoices, summary: res.data.summary, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useDefaultersQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.defaulters(params),
    queryFn: async () => {
      const res = await apiClient.get('/invoices/defaulters', { params: clean(params) });
      return { defaulters: res.data.defaulters, summary: res.data.summary, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useNotBilledQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.notBilled(params),
    queryFn: async () => {
      const res = await apiClient.get('/invoices/not-billed', { params: clean(params) });
      return { notBilled: res.data.notBilled, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useUpdateInvoiceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.patch(`/invoices/${id}`, payload)).data.invoice,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function usePaymentsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.paymentList(params),
    queryFn: async () => {
      const res = await apiClient.get('/payments', { params: clean(params) });
      return { payments: res.data.payments, meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function usePreviewOfflinePaymentMutation() {
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post('/payments/offline/preview', payload)).data.preview,
  });
}

export function useRecordOfflinePaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ idempotencyKey, ...payload }) =>
      (
        await apiClient.post('/payments/offline', payload, {
          headers: { 'Idempotency-Key': idempotencyKey },
        })
      ).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useReversePaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }) =>
      (await apiClient.post(`/payments/${id}/reverse`, { reason })).data.reversal,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useEnrollmentFeeImpactQuery(enrollmentId, date, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.feeImpact(enrollmentId, date),
    queryFn: async () =>
      (await apiClient.get(`/enrollments/${enrollmentId}/fee-impact`, { params: clean({ date }) }))
        .data.impact,
    enabled: Boolean(enrollmentId) && enabled,
    staleTime: 5 * 1000,
  });
}
