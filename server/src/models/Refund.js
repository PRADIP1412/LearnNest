import mongoose from 'mongoose';

const { Schema } = mongoose;

export const REFUND_SCOPES = ['unallocated_only', 'allocated', 'external'];
export const REFUND_STATUSES = ['pending', 'processed', 'failed'];
export const REFUND_ORIGINS = ['app', 'dashboard'];

const invoiceAdjustmentSchema = new Schema(
  {
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
    },
    instalmentNo: {
      type: Number,
      default: null,
    },
    principalAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    fineAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    closedAtPaidAmount: {
      type: Boolean,
      default: false,
    },
    statusAfter: {
      type: String,
      default: '',
    },
    accruedFineAfter: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  { _id: false }
);

const refundSchema = new Schema(
  {
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    origin: {
      type: String,
      enum: REFUND_ORIGINS,
      default: 'app',
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      required: true,
    },
    razorpayRefundId: {
      type: String,
      trim: true,
      default: undefined,
    },
    receiptTag: {
      type: String,
      trim: true,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 100, // integer paise (min ₹1.00)
    },
    scope: {
      type: String,
      enum: REFUND_SCOPES,
      required: true,
    },
    status: {
      type: String,
      enum: REFUND_STATUSES,
      default: 'pending',
    },
    reason: {
      type: String,
      trim: true,
      required: true,
      maxlength: 300,
    },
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
    // Snapshot written when refund reaches `processed`, computed from live invoice data.
    invoiceAdjustments: {
      type: [invoiceAdjustmentSchema],
      default: [],
    },
    needsManualReconcile: {
      type: Boolean,
      default: false,
    },
    reconcileNote: {
      type: String,
      trim: true,
      default: '',
    },
    recoveredFromFailed: {
      type: Boolean,
      default: false,
    },
    markedFailedManually: {
      type: Boolean,
      default: false,
    },
    uncertainTimeout: {
      type: Boolean,
      default: false,
    },
    requestedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    requestedAt: {
      type: Date,
      required: true,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    processedDate: {
      type: String,
      trim: true,
      default: null, // IST YYYY-MM-DD, used in fee reports so past days never change
    },
    failureReason: {
      type: String,
      trim: true,
      default: '',
    },
    webhookEventIds: {
      type: [String],
      default: [],
    },
    lastCheckedAt: {
      type: Date,
      default: null,
    },
    lastCheckFound: {
      type: Boolean,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

refundSchema.index({ razorpayRefundId: 1 }, { unique: true, sparse: true });
refundSchema.index({ receiptTag: 1 }, { unique: true });
refundSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
refundSchema.index({ paymentId: 1, createdAt: -1 });
refundSchema.index({ studentId: 1, createdAt: -1 });
refundSchema.index({ status: 1, createdAt: -1 });
refundSchema.index({ status: 1, processedDate: 1 });
refundSchema.index({ origin: 1, needsManualReconcile: 1 }, { sparse: true });

export const Refund =
  mongoose.models.Refund || mongoose.model('Refund', refundSchema);
