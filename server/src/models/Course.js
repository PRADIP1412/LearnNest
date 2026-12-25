import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ARCHIVABLE_STATUSES = ['active', 'archived'];

const courseSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    stream: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: ARCHIVABLE_STATUSES,
      default: 'active',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

courseSchema.index(
  { name: 1, stream: 1 },
  { unique: true, collation: { locale: 'en', strength: 2 } }
);

export const Course = mongoose.models.Course || mongoose.model('Course', courseSchema);
