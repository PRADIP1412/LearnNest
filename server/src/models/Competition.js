import mongoose from 'mongoose';

const { Schema } = mongoose;

export const COMPETITION_STATUSES = ['active', 'finalised', 'cancelled'];

const batchResultSnapshotSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    batchName: { type: String, required: true, trim: true },
    totalXp: { type: Number, required: true, min: 0 },
    eligibleStudents: { type: Number, required: true, min: 0 },
    averageXp: { type: Number, default: null }, // null when eligibleStudents === 0
    rank: { type: Number, default: null }, // standard competition ranking (1, 2, 2, 4); null when unranked
    isWinner: { type: Boolean, default: false },
  },
  { _id: false }
);

const snapshotSchema = new Schema(
  {
    batchResults: { type: [batchResultSnapshotSchema], default: [] },
    totalCompetitionDays: { type: Number, required: true, min: 1 },
    finalizedTestCount: { type: Number, default: 0, min: 0 },
    unmarkedClassesWarningCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const competitionSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    courseId: {
      type: Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    academicYear: {
      type: String,
      required: true,
      trim: true,
    },
    batchIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Batch' }],
      required: true,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length >= 2,
        message: 'A competition requires at least 2 distinct batches.',
      },
    },
    startDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    endDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    status: {
      type: String,
      enum: COMPETITION_STATUSES,
      default: 'active',
    },
    snapshot: {
      type: snapshotSchema,
      default: null,
    },
    finalisedAt: {
      type: Date,
      default: null,
    },
    finalisedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    cancelReason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

competitionSchema.index({ courseId: 1, status: 1, startDate: -1 });
competitionSchema.index({ batchIds: 1, status: 1, startDate: -1 });
competitionSchema.index({ status: 1, endDate: 1 });

export const Competition =
  mongoose.models.Competition || mongoose.model('Competition', competitionSchema);
