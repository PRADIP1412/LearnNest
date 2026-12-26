import mongoose from 'mongoose';

const { Schema } = mongoose;

export const QUESTION_TYPES = ['single', 'multiple', 'truefalse'];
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
    options: { type: [optionSchema], required: true, default: [] },
    correct: { type: [Schema.Types.ObjectId], required: true, default: [] },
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
