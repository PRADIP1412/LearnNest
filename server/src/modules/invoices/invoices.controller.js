import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/response.js';
import {
  generateInvoices,
  listDefaulters,
  listInvoices,
  listNotBilledEnrollments,
  updateInvoice,
} from './invoices.service.js';

export const generateInvoicesController = asyncHandler(async (req, res) => {
  const result = await generateInvoices({
    actorId: req.user._id,
    data: req.validated.body,
  });
  return sendSuccess(res, result, { statusCode: 201 });
});

export const listInvoicesController = asyncHandler(async (req, res) => {
  const { invoices, summary, meta } = await listInvoices({
    actor: req.user,
    query: req.validated.query,
  });
  return sendSuccess(res, { invoices, summary }, { meta });
});

export const listDefaultersController = asyncHandler(async (req, res) => {
  const { defaulters, summary, meta } = await listDefaulters(req.validated.query, {
    actor: req.user,
  });
  return sendSuccess(res, { defaulters, summary }, { meta });
});

export const listNotBilledController = asyncHandler(async (req, res) => {
  const { notBilled, meta } = await listNotBilledEnrollments(req.validated.query, {
    actor: req.user,
  });
  return sendSuccess(res, { notBilled }, { meta });
});

export const updateInvoiceController = asyncHandler(async (req, res) => {
  const invoice = await updateInvoice({
    actorId: req.user._id,
    invoiceId: req.validated.params.id,
    data: req.validated.body,
  });
  return sendSuccess(res, { invoice });
});
