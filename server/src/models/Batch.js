import mongoose from 'mongoose';

const { Schema } = mongoose;

const teachingSchema = new Schema(
  {
    subjectId: {
      type: Schema.Types.ObjectId,
      ref: 'Subject',
      required: true,
    },
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { _id: false }
);

// Effective-dated weekly timetable slots. Changing or removing closes validTo and inserts a new slot.
const slotSchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true }, // 1=Mon..7=Sun
    startMin: { type: Number, min: 0, max: 1439, required: true },
    endMin: { type: Number, min: 1, max: 1440, required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    validFrom: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
    validTo: { type: String, default: null, trim: true }, // IST YYYY-MM-DD or null (open-ended)
  },
  { _id: true }
);

const previouslyCoveredSchema = new Schema(
  {
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    topicId: { type: Schema.Types.ObjectId, required: true },
    coveredBefore: { type: String, trim: true, default: '' },
    note: { type: String, trim: true, default: '' },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const subjectTargetSchema = new Schema(
  {
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    targetDate: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
  },
  { _id: false }
);

const autoDailyQuizSchema = new Schema(
  {
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    enabled: { type: Boolean, default: false },
    questionCount: { type: Number, default: 5, min: 1, max: 20 },
    avoidRepeatDays: { type: Number, default: 7, min: 0, max: 60 },
    difficulty: { type: String, enum: ['any', 'easy', 'medium', 'hard'], default: 'any' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const batchSchema = new Schema(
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
    academicYear: {
      type: String,
      required: true,
      trim: true,
    },
    capacity: {
      type: Number,
      required: true,
      min: 1,
    },
    activeCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    startDate: {
      type: String,
      trim: true,
    },
    endDate: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: ['active', 'archived'],
      default: 'active',
    },
    teaching: {
      type: [teachingSchema],
      default: [],
    },
    slots: {
      type: [slotSchema],
      default: [],
    },
    previouslyCovered: {
      type: [previouslyCoveredSchema],
      default: [],
    },
    subjectTargets: {
      type: [subjectTargetSchema],
      default: [],
    },
    autoDailyQuiz: {
      type: [autoDailyQuizSchema],
      default: [],
    },
    // Per-batch watermark for lazy lecture generation (IST YYYY-MM-DD).
    generatedThrough: {
      type: String,
      default: null,
      trim: true,
    },
    // Optimistic concurrency revision for timetable/config edits.
    revision: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

batchSchema.index(
  { courseId: 1, name: 1, academicYear: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } }
);
batchSchema.index({ 'teaching.teacherId': 1 });
batchSchema.index({ 'previouslyCovered.topicId': 1 });

export const Batch = mongoose.models.Batch || mongoose.model('Batch', batchSchema);
