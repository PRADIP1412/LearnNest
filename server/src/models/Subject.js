import mongoose from 'mongoose';

const { Schema } = mongoose;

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
    },
  },
  { _id: true }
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
    topics: {
      type: [topicSchema],
      default: [],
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

subjectSchema.index({ courseId: 1, name: 1 }, { unique: true });

export const Subject =
  mongoose.models.Subject || mongoose.model('Subject', subjectSchema);
