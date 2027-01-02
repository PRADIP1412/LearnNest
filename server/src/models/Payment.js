import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PAYMENT_KINDS = ['payment', 'reversal'];
export const PAYMENT_METHODS = ['cash', 'upi', 'bank', 'razorpay'];
export const PAYMENT_STATUSES = ['created', 'success', 'failed'];
export const UNALLOCATED_STATUSES = ['none', 'pending_review', 'applied', 'refunded'];

const allocationSchema = new Schema(
  {
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
    },
    amount: {
      type: Number,
      default: 0,
      min: 0, // Principal portion in integer paise
    },
    fine: {
      type: Number,
      default: 0,
      min: 0, // Fine portion in integer paise
    },
  },
  { _id: false }
);

const paymentSchema = new Schema(
  {
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    allocations: {
      type: [allocationSchema],
      required: true,
    },
    kind: {
      type: String,
      enum: PAYMENT_KINDS,
      default: 'payment',
    },
    reversesPaymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      default: undefined,
    },
    amount: {
      type: Number,
      required: true,
      min: 1, // Total paise (sum of allocations.amount + allocations.fine)
    },
    method: {
      type: String,
      enum: PAYMENT_METHODS,
      required: true,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'created',
    },
    // Razorpay fields (Prompt 3.2)
    orderId: {
      type: String,
      trim: true,
      default: undefined,
    },
    paymentId: {
      type: String,
      trim: true,
      default: undefined,
    },
    targetInvoiceIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Invoice' }],
      default: [],
    },
    targetKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    failureReason: {
      type: String,
      trim: true,
      default: '',
    },
    // Unallocated excess when captured online money cannot be allocated to chosen invoices
    unallocatedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    unallocatedStatus: {
      type: String,
      enum: UNALLOCATED_STATUSES,
      default: 'none',
    },
    unallocatedResolutionNote: {
      type: String,
      trim: true,
      default: '',
    },
    unallocatedRefundRef: {
      type: String,
      trim: true,
      default: '',
    },
    unallocatedAppliedInvoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      default: null,
    },
    unallocatedAppliedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    unallocatedManualRefunded: {
      type: Number,
      default: 0,
      min: 0,
    },
    unallocatedResolvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    unallocatedResolvedAt: {
      type: Date,
      default: null,
    },
    // Razorpay gateway refund totals (Prompt 9.7 FE10).
    // Kept strictly SEPARATE from manual `unallocatedStatus: 'refunded'` so excess is never subtracted twice.
    refundedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    refundPendingAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    unallocatedGatewayRefunded: {
      type: Number,
      default: 0,
      min: 0,
    },
    unallocatedGatewayPending: {
      type: Number,
      default: 0,
      min: 0,
    },
    allocatedGatewayRefunded: {
      type: Number,
      default: 0,
      min: 0,
    },
    allocatedGatewayPending: {
      type: Number,
      default: 0,
      min: 0,
    },
    receiptNo: {
      type: String,
      trim: true,
      default: undefined,
    },
    // Idempotency protection (reusing key with different requestHash returns 409)
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
    },
    requestHash: {
      type: String,
      trim: true,
      default: undefined,
      select: false,
    },
    paidAt: {
      type: Date,
      required: true,
    },
    paidDate: {
      type: String,
      trim: true,
      required: true, // IST YYYY-MM-DD (used for backdating & FY receipt series)
    },
    recordedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    note: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

paymentSchema.index({ orderId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ paymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ receiptNo: 1 }, { unique: true, sparse: true });
paymentSchema.index({ reversesPaymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
paymentSchema.index({ 'allocations.invoiceId': 1 });
paymentSchema.index({ status: 1, paidAt: -1 });
paymentSchema.index({ studentId: 1, paidAt: -1 });
paymentSchema.index({ studentId: 1, status: 1, targetKey: 1 }, { sparse: true });
paymentSchema.index({ unallocatedStatus: 1 }, { sparse: true });

export const Payment =
  mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
