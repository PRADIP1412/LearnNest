import mongoose from 'mongoose';

const { Schema } = mongoose;

export const INVOICE_STATUSES = ['pending', 'partial', 'paid', 'cancelled'];

const invoiceSchema = new Schema(
  {
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    enrollmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Enrollment',
      required: true,
    },
    planId: {
      type: Schema.Types.ObjectId,
      ref: 'FeePlan',
      required: true,
    },
    instalmentNo: {
      type: Number,
      required: true,
      min: 1,
    },
    label: {
      type: String,
      trim: true,
      default: '',
    },
    amount: {
      type: Number,
      required: true,
      min: 1, // Gross instalment amount in integer paise
    },
    discount: {
      type: Number,
      default: 0,
      min: 0, // Total discount (concession + extra discount) in integer paise
    },
    discountReason: {
      type: String,
      trim: true,
      default: '',
    },
    // Snapshot of late fine rules from FeePlan at invoice creation (plans with invoices are locked).
    lateFinePerDay: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxFine: {
      type: Number,
      default: null,
      min: 0,
    },
    // Latest accrued/settled fine snapshot in integer paise (API always computes live state).
    fine: {
      type: Number,
      default: 0,
      min: 0,
    },
    finePaid: {
      type: Number,
      default: 0,
      min: 0,
    },
    fineWaived: {
      type: Number,
      default: 0,
      min: 0,
    },
    fineWaiveReason: {
      type: String,
      trim: true,
      default: '',
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: 0, // Principal paid in integer paise (excludes finePaid)
    },
    // IST YYYY-MM-DD when principal reached 0 (stops late fine accrual; cleared on reversal).
    principalClearedDate: {
      type: String,
      trim: true,
      default: null,
    },
    dueDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    status: {
      type: String,
      enum: INVOICE_STATUSES,
      default: 'pending',
    },
    cancelReason: {
      type: String,
      trim: true,
      default: '',
    },
    // True when a part-paid future invoice was closed at paidAmount on transfer/promote/withdraw.
    closedAtPaidAmount: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Partial unique index: cancelled invoices stay in history and NEVER block regeneration.
// Uses $in because MongoDB partialFilterExpression does not support $ne.
invoiceSchema.index(
  { enrollmentId: 1, planId: 1, instalmentNo: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'partial', 'paid'] } } }
);
invoiceSchema.index({ studentId: 1, dueDate: 1 });
invoiceSchema.index({ status: 1, dueDate: 1 });
invoiceSchema.index({ planId: 1 });

export const Invoice =
  mongoose.models.Invoice || mongoose.model('Invoice', invoiceSchema);
