import mongoose from 'mongoose';
import { fileSubSchema } from './User.js';

const { Schema } = mongoose;

export const SYLLABUS_ITEM_STATUSES = ['active', 'retired'];

const topicSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    order: {
      type: Number,
      default: 0,
      min: 0,
    },
    estimatedClasses: {
      type: Number,
      default: 1,
      min: 1,
      max: 100,
    },
    status: {
      type: String,
      enum: SYLLABUS_ITEM_STATUSES,
      default: 'active',
    },
  },
  { _id: true }
);

const unitSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    order: {
      type: Number,
      default: 0,
      min: 0,
    },
    file: {
      type: fileSubSchema,
      default: null,
    },
    status: {
      type: String,
      enum: SYLLABUS_ITEM_STATUSES,
      default: 'active',
    },
    topics: {
      type: [topicSchema],
      default: [],
    },
  },
  { _id: true }
);

const subjectBookSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    file: { type: fileSubSchema, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const draftTopicSchema = new Schema(
  {
    _id: { type: Schema.Types.ObjectId, default: () => new mongoose.Types.ObjectId() },
    mappedFromId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, required: true, trim: true },
    order: { type: Number, default: 0, min: 0 },
    estimatedClasses: { type: Number, default: 1, min: 1, max: 100 },
    printedHours: { type: Number, min: 0, default: null },
    isSuggestion: { type: Boolean, default: false },
    status: { type: String, enum: SYLLABUS_ITEM_STATUSES, default: 'active' },
  },
  { _id: false }
);

const draftUnitSchema = new Schema(
  {
    _id: { type: Schema.Types.ObjectId, default: () => new mongoose.Types.ObjectId() },
    mappedFromId: { type: Schema.Types.ObjectId, default: null },
    title: { type: String, required: true, trim: true },
    order: { type: Number, default: 0, min: 0 },
    printedHours: { type: Number, min: 0, default: null },
    file: { type: fileSubSchema, default: null },
    status: { type: String, enum: SYLLABUS_ITEM_STATUSES, default: 'active' },
    topics: { type: [draftTopicSchema], default: [] },
  },
  { _id: false }
);

const syllabusMetaSchema = new Schema(
  {
    file: { type: fileSubSchema, default: null },
    version: { type: Number, default: 0, min: 0 },
    uploadedAt: { type: Date, default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false }
);

const extractionMetaSchema = new Schema(
  {
    matchStatus: {
      type: String,
      enum: ['found', 'missing_subject', 'multiple_subjects', 'scanned_or_unreadable', 'manual'],
      default: 'manual',
    },
    detectedSubjects: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    suggestedAt: { type: Date, default: null },
    model: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const syllabusDraftSchema = new Schema(
  {
    units: { type: [draftUnitSchema], default: [] },
    sourceFile: { type: fileSubSchema, default: null },
    extractionMeta: { type: extractionMetaSchema, default: () => ({}) },
    baseRevision: { type: Number, default: 0, min: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const subjectSchema = new Schema(
  {
    courseId: {
      type: Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    units: {
      type: [unitSchema],
      default: [],
    },
    books: {
      type: [subjectBookSchema],
      default: [],
    },
    syllabus: {
      type: syllabusMetaSchema,
      default: () => ({ version: 0, file: null, uploadedAt: null, uploadedBy: null }),
    },
    // Admin-only working draft; select:false prevents accidental leakage on non-admin reads.
    draft: {
      type: syllabusDraftSchema,
      default: null,
      select: false,
    },
    // Optimistic concurrency revision incremented on every syllabus draft/publish mutation.
    revision: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['active', 'archived'],
      default: 'active',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

subjectSchema.index(
  { courseId: 1, name: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } }
);

export const Subject =
  mongoose.models.Subject || mongoose.model('Subject', subjectSchema);
