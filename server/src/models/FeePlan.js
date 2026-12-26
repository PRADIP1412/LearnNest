import mongoose from 'mongoose';

const { Schema } = mongoose;

export const FEE_PLAN_STATUSES = ['active', 'archived'];

const feePlanInstalmentSchema = new Schema(
  {
    no: { type: Number, required: true, min: 1 },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    amount: { type: Number, required: true, min: 1 }, // Integer paise, strictly positive
    dueDate: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
  },
  { _id: false }
);

const feePlanSchema = new Schema(
  {
    batchId: {
      type: Schema.Types.ObjectId,
      ref: 'Batch',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    total: {
      type: Number,
      required: true,
      min: 1, // Integer paise
    },
    instalments: {
      type: [feePlanInstalmentSchema],
      required: true,
    },
    lateFinePerDay: {
      type: Number,
      default: 0,
      min: 0, // Integer paise per day after dueDate
    },
    // null or 0 means no cap on late fine
    maxFine: {
      type: Number,
      default: null,
      min: 0,
    },
    status: {
      type: String,
      enum: FEE_PLAN_STATUSES,
      default: 'active',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

feePlanSchema.index(
  { batchId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } }
);
feePlanSchema.index({ batchId: 1, status: 1 });

export const FeePlan =
  mongoose.models.FeePlan || mongoose.model('FeePlan', feePlanSchema);
