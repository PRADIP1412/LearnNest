import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SALARY_STATUSES = ['draft', 'paid', 'reversed'];
export const SALARY_METHODS = ['cash', 'upi', 'bank', 'cheque'];

const salaryLineItemSchema = new Schema(
  {
    label: { type: String, required: true, trim: true, maxlength: 120 },
    // Strictly positive integer paise
    amount: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Amount must be integer paise' },
    },
  },
  { _id: true }
);

const salarySchema = new Schema(
  {
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // YYYY-MM (IST calendar month; no future months)
    month: { type: String, required: true, trim: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    base: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'Base must be integer paise' },
    },
    additions: { type: [salaryLineItemSchema], default: [] },
    deductions: { type: [salaryLineItemSchema], default: [] },
    // Server-computed: base + sum(additions) - sum(deductions), strictly >= 0 integer paise
    net: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'Net must be integer paise' },
    },
    note: { type: String, trim: true, default: '', maxlength: 500 },
    status: { type: String, enum: SALARY_STATUSES, default: 'draft' },

    // Payment metadata (set atomically when status transitions draft -> paid)
    paidDate: { type: String, trim: true, default: null },
    paidAt: { type: Date, default: null },
    paidMethod: { type: String, enum: [...SALARY_METHODS, null], default: null },
    paymentReference: { type: String, trim: true, default: '', maxlength: 100 },
    paidBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    slipNo: { type: String, trim: true },
    payIdempotencyKey: { type: String, trim: true, select: false },

    // Reversal metadata (set atomically when status transitions paid -> reversed)
    reversesSalaryId: { type: Schema.Types.ObjectId, ref: 'Salary' },
    reversedAt: { type: Date, default: null },
    reversedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reversalReason: { type: String, trim: true, default: '', maxlength: 500 },

    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// At most ONE active (draft or paid) record per teacher per month; reversed records free the slot!
salarySchema.index(
  { teacherId: 1, month: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['draft', 'paid'] } } }
);
salarySchema.index({ status: 1, month: -1 });
salarySchema.index({ paidDate: -1 });
salarySchema.index({ slipNo: 1 }, { unique: true, sparse: true });
salarySchema.index({ payIdempotencyKey: 1 }, { unique: true, sparse: true });
salarySchema.index({ reversesSalaryId: 1 }, { unique: true, sparse: true });

export const Salary = mongoose.models.Salary || mongoose.model('Salary', salarySchema);
