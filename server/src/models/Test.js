import mongoose from 'mongoose';

const { Schema } = mongoose;

export const TEST_KINDS = ['test', 'daily', 'dpp', 'revision', 'offline'];

const testItemSchema = new Schema(
  {
    questionId: { type: Schema.Types.ObjectId, ref: 'Question', required: true },
    marks: { type: Number, required: true, min: 0.01, max: 1000 },
    voided: { type: Boolean, default: false },
    voidReason: { type: String, trim: true, default: '', maxlength: 500 },
    correctedCorrect: { type: [Schema.Types.ObjectId], default: undefined },
    correctedAt: { type: Date, default: null },
    correctedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    correctionNote: { type: String, trim: true, default: '', maxlength: 500 },
  },
  { _id: false }
);

const testSchema = new Schema(
  {
    kind: { type: String, enum: TEST_KINDS, default: 'test' },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    batchIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Batch' }], required: true, default: [] },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    date: { type: String, trim: true, default: '' }, // IST YYYY-MM-DD (used by daily/offline in 5.3)
    studentId: { type: Schema.Types.ObjectId, ref: 'User', default: null }, // revision only (Section 6)
    items: { type: [testItemSchema], default: [] },
    maxMarks: { type: Number, required: true, min: 0, max: 100000 },
    originalMaxMarks: { type: Number, default: null },
    opensAt: { type: Date, required: true },
    closesAt: { type: Date, required: true },
    durationMin: { type: Number, required: true, min: 1, max: 600 },
    negativeMarks: { type: Number, default: 0, min: 0, max: 1000 },
    shuffle: { type: Boolean, default: false },
    published: { type: Boolean, default: false },
    editVersion: { type: Number, default: 0 },
    regradeVersion: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

testSchema.index({ batchIds: 1, kind: 1, opensAt: -1 });
testSchema.index(
  { batchIds: 1, date: 1 },
  { unique: true, partialFilterExpression: { kind: 'daily', date: { $type: 'string', $gt: '' } } }
);
testSchema.index({ studentId: 1, kind: 1 });
testSchema.index({ 'items.questionId': 1 });

export const Test = mongoose.models.Test || mongoose.model('Test', testSchema);
