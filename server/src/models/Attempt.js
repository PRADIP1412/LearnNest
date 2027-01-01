import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ATTEMPT_STATUSES = ['in_progress', 'submitted', 'auto_submitted', 'absent'];

const optionOrderSchema = new Schema(
  {
    questionId: { type: Schema.Types.ObjectId, ref: 'Question', required: true },
    optionIds: { type: [Schema.Types.ObjectId], default: [] },
  },
  { _id: false }
);

const answerSchema = new Schema(
  {
    questionId: { type: Schema.Types.ObjectId, ref: 'Question', required: true },
    topicId: { type: Schema.Types.ObjectId, required: true },
    selected: { type: [Schema.Types.ObjectId], default: [] },
    // Numerical / fill-in-the-blank / descriptive plain-text inputs (FE5)
    numericAnswer: { type: String, default: '', maxlength: 20 },
    textAnswer: { type: String, default: '', maxlength: 5000 },
    markedForReview: { type: Boolean, default: false },
    clientSeq: { type: Number, default: 0, min: 0 },
    isCorrect: { type: Boolean, default: null }, // null = unanswered / ungraded / voided / partial-mid
    marks: { type: Number, default: null },
    needsManualGrading: { type: Boolean, default: false },
    manualFeedback: { type: String, trim: true, default: '', maxlength: 1000 },
    gradedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    gradedAt: { type: Date, default: null },
  },
  { _id: false }
);

const attemptSchema = new Schema(
  {
    testId: { type: Schema.Types.ObjectId, ref: 'Test', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    status: { type: String, enum: ATTEMPT_STATUSES, default: 'in_progress' },
    startedAt: { type: Date, default: null },
    deadlineAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    score: { type: Number, default: null },
    notScored: { type: Boolean, default: false },
    // FE5: 'pending' while any non-voided descriptive answer awaits manual marking;
    // missing on legacy attempts is always treated as 'complete' (zero migration!).
    gradingStatus: { type: String, enum: ['complete', 'pending'], default: 'complete' },
    gradingRevision: { type: Number, default: 0, min: 0 },
    questionOrder: { type: [Schema.Types.ObjectId], default: [] },
    optionOrders: { type: [optionOrderSchema], default: [] },
    answers: { type: [answerSchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

attemptSchema.index({ testId: 1, studentId: 1 }, { unique: true });
attemptSchema.index({ studentId: 1, submittedAt: -1 });
attemptSchema.index({ testId: 1, batchId: 1, score: -1 });
attemptSchema.index({ status: 1, deadlineAt: 1 });
attemptSchema.index({ 'answers.questionId': 1 });

export const Attempt = mongoose.models.Attempt || mongoose.model('Attempt', attemptSchema);
