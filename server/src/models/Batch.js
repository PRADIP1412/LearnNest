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

// Timetable slot endpoints are added in Prompt 2.2.
const slotSchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    startMin: { type: Number, min: 0, max: 1439, required: true },
    endMin: { type: Number, min: 1, max: 1440, required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
  },
  { _id: true }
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

export const Batch = mongoose.models.Batch || mongoose.model('Batch', batchSchema);
