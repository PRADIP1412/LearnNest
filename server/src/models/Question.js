import mongoose from 'mongoose';

const { Schema } = mongoose;

export const QUESTION_TYPES = [
  'single',
  'multiple',
  'truefalse',
  'numerical',
  'fillblank',
  'descriptive',
];
export const QUESTION_DIFFICULTIES = ['easy', 'medium', 'hard'];
export const QUESTION_STATUSES = ['active', 'retired'];
export const QUESTION_SOURCES = ['manual', 'csv', 'ai'];

const fileSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    type: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { _id: false }
);

const optionSchema = new Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 500 },
  },
  { _id: true }
);

const questionSchema = new Schema(
  {
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    topicId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, enum: QUESTION_TYPES, required: true },
    text: { type: String, required: true, trim: true, maxlength: 4000 },
    normalizedText: { type: String, required: true, trim: true },
    image: { type: fileSchema, default: null },
    options: { type: [optionSchema], default: [] },
    correct: { type: [Schema.Types.ObjectId], default: [] },
    // Numerical (FE5): exact decimal string + non-negative tolerance (scaled BigInt math)
    numericalAnswer: { type: String, trim: true, default: null },
    numericalTolerance: { type: String, trim: true, default: '0' },
    // Fill-in-the-blank (FE5): 1 blank with accepted answers list (Unicode NFC safe)
    acceptedAnswers: { type: [String], default: [] },
    caseSensitive: { type: Boolean, default: false },
    // Descriptive (FE5): private model answer (NEVER exposed before close / to students during test)
    modelAnswer: { type: String, trim: true, default: '', maxlength: 4000, select: false },
    maxLength: { type: Number, default: 2000, min: 100, max: 5000 },
    status: { type: String, enum: QUESTION_STATUSES, default: 'active' },
    explanation: { type: String, trim: true, default: '', maxlength: 4000 },
    difficulty: { type: String, enum: QUESTION_DIFFICULTIES, default: 'medium' },
    source: { type: String, enum: QUESTION_SOURCES, default: 'manual' },
    approved: { type: Boolean, default: true },
    replacesQuestionId: { type: Schema.Types.ObjectId, ref: 'Question', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

questionSchema.index({ subjectId: 1, topicId: 1, approved: 1, status: 1 });
questionSchema.index({ subjectId: 1, topicId: 1, normalizedText: 1, status: 1 });
questionSchema.index({ 'image.publicId': 1 }, { sparse: true });

export const Question =
  mongoose.models.Question || mongoose.model('Question', questionSchema);
