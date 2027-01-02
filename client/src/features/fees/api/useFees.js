import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { getStoredToken } from '../../auth/api/authStorage.js';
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
  feeReport: (params) => ['reports', 'fees', params],
  feeImpact: (enrollmentId, date) => ['enrollments', 'fee-impact', enrollmentId, date || 'today'],
  feeBatches: (params) => ['fees', 'batches', params],
  feeStudents: (params) => ['fees', 'students', params],
  refunds: ['refunds'],
  refundList: (params) => ['refunds', 'list', params],
  paymentRefunds: (paymentId) => ['payments', 'refunds', paymentId],
};

export function useFeeBatchesQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.feeBatches(params),
    queryFn: async () => {
      const res = await apiClient.get('/fees/batches', { params: clean(params) });
      return { batches: res.data?.batches || [] };
    },
    enabled,
    staleTime: 30 * 1000,
  });
}

export function useFeeStudentsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.feeStudents(params),
    queryFn: async () => {
      const res = await apiClient.get('/fees/students', { params: clean(params) });
      return { students: res.data?.students || [], meta: res.meta };
    },
    enabled,
    staleTime: 15 * 1000,
  });
}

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

export function useCreateRazorpayOrderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/payments/order', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.payments });
    },
  });
}

export function useVerifyRazorpayPaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post('/payments/verify', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useCheckOrderStatusMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (orderId) =>
      (await apiClient.post(`/payments/orders/${encodeURIComponent(orderId)}/check-status`)).data,
    onSuccess: (data) => {
      if (data?.updated || data?.payment?.status === 'success' || data?.payment?.status === 'failed') {
        qc.invalidateQueries({ queryKey: feeKeys.invoices });
        qc.invalidateQueries({ queryKey: feeKeys.payments });
      }
    },
  });
}

export function useResolveUnallocatedMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }) =>
      (await apiClient.post(`/payments/${id}/resolve-unallocated`, payload)).data.payment,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

// Prompt 9.7 FE10: Razorpay refund hooks (admin only)
export function usePaymentRefundsQuery(paymentId, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.paymentRefunds(paymentId),
    queryFn: async () => (await apiClient.get(`/payments/${paymentId}/refunds`)).data,
    enabled: Boolean(paymentId) && enabled,
    staleTime: 5 * 1000,
  });
}

export function usePreviewRefundMutation() {
  return useMutation({
    mutationFn: async ({ id, amount, scope }) =>
      (await apiClient.post(`/payments/${id}/refund/preview`, { amount, scope })).data.preview,
  });
}

export function useInitiateRefundMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, idempotencyKey, ...payload }) =>
      (
        await apiClient.post(`/payments/${id}/refund`, payload, {
          headers: { 'Idempotency-Key': idempotencyKey },
        })
      ).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.refunds });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: ['reports', 'fees'] });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useRefundsQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.refundList(params),
    queryFn: async () => {
      const res = await apiClient.get('/refunds', { params: clean(params) });
      return { refunds: res.data?.refunds || [], meta: res.meta };
    },
    enabled,
    staleTime: 10 * 1000,
  });
}

export function useCheckRefundStatusMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (refundId) =>
      (await apiClient.post(`/refunds/${refundId}/check-status`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.refunds });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: ['reports', 'fees'] });
    },
  });
}

export function useMarkRefundFailedMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, confirm, reason }) =>
      (await apiClient.post(`/refunds/${id}/mark-failed`, { confirm, reason })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: feeKeys.refunds });
      qc.invalidateQueries({ queryKey: feeKeys.payments });
      qc.invalidateQueries({ queryKey: feeKeys.invoices });
      qc.invalidateQueries({ queryKey: activityLogsKeys.all });
    },
  });
}

export function useRunFeeRemindersMutation() {
  return useMutation({
    mutationFn: async (payload = {}) =>
      (await apiClient.post('/fees/reminders', payload)).data.report,
  });
}

export function useFeeReportQuery(params = {}, { enabled = true } = {}) {
  return useQuery({
    queryKey: feeKeys.feeReport(params),
    queryFn: async () =>
      (await apiClient.get('/reports/fees', { params: clean(params) })).data.report,
    enabled,
    staleTime: 10 * 1000,
  });
}

export async function downloadReceiptPdf(paymentId, receiptNo = 'receipt') {
  const token = getStoredToken();
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const res = await fetch(`${baseUrl}/payments/${paymentId}/receipt`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error('Could not download receipt PDF');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${receiptNo || 'receipt'}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadFeeReportCsv(params = {}) {
  const token = getStoredToken();
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1';
  const query = new URLSearchParams({ ...clean(params), format: 'csv' }).toString();
  const res = await fetch(`${baseUrl}/reports/fees?${query}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error('Could not export CSV report');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `learnnest-fees-${params.view || 'report'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
