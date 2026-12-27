import mongoose from 'mongoose';

const { Schema } = mongoose;

export const REVISION_LAST_RESULTS = ['pending', 'correct', 'wrong', 'mastered'];

const revisionItemSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    topicId: { type: Schema.Types.ObjectId, required: true },
    wrongCount: { type: Number, default: 0, min: 0 },
    doubtCount: { type: Number, default: 0, min: 0 },
    // 0 -> 2d, 1 -> 4d, 2 -> 7d, 3 -> 15d, then mastered=true
    level: { type: Number, default: 0, min: 0, max: 4 },
    mastered: { type: Boolean, default: false },
    lastResult: {
      type: String,
      enum: REVISION_LAST_RESULTS,
      default: 'pending',
    },
    lastReviewedAt: { type: Date, default: null },
    nextRevisionAt: { type: Date, default: null },
    // Track source signal hash so regrade/void recalc stays accurate without losing active progression
    signalVersion: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

revisionItemSchema.index({ studentId: 1, topicId: 1 }, { unique: true });
revisionItemSchema.index({ nextRevisionAt: 1 });
revisionItemSchema.index({ batchId: 1, topicId: 1 });

export const RevisionItem =
  mongoose.models.RevisionItem || mongoose.model('RevisionItem', revisionItemSchema);
