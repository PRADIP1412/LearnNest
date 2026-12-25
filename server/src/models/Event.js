import mongoose from 'mongoose';

const { Schema } = mongoose;

export const EVENT_KINDS = ['holiday', 'exam', 'event'];

const eventSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    kind: {
      type: String,
      enum: EVENT_KINDS,
      required: true,
    },
    // Always true for holidays; optional for exams and events.
    blocksClasses: {
      type: Boolean,
      default: false,
    },
    fromDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    toDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    // Empty array means applies to all batches.
    batchIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Batch' }],
      default: [],
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

eventSchema.index({ fromDate: 1, toDate: 1 });
eventSchema.index({ blocksClasses: 1, fromDate: 1 });

export const Event = mongoose.models.Event || mongoose.model('Event', eventSchema);
