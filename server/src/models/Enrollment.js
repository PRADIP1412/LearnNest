import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ENROLLMENT_STATUSES = ['active', 'transferred', 'promoted', 'left'];

const enrollmentSchema = new Schema(
  {
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    batchId: {
      type: Schema.Types.ObjectId,
      ref: 'Batch',
      required: true,
    },
    academicYear: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ENROLLMENT_STATUSES,
      default: 'active',
    },
    from: {
      type: String,
      required: true,
      trim: true,
    },
    to: {
      type: String,
      trim: true,
    },
    reason: {
      type: String,
      trim: true,
    },
    concessionPercent: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    // Empty array means student is enrolled in all subjects of the batch's course.
    subjectIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Subject' }],
      default: [],
    },
    // Used starting in Section 3 (Fees).
    feePlanId: {
      type: Schema.Types.ObjectId,
      ref: 'FeePlan',
      default: undefined,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

enrollmentSchema.index(
  { studentId: 1, academicYear: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);
enrollmentSchema.index({ batchId: 1, status: 1 });

export const Enrollment =
  mongoose.models.Enrollment || mongoose.model('Enrollment', enrollmentSchema);
