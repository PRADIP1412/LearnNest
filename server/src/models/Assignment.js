import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ASSIGNMENT_STATUSES = ['active', 'archived'];

const fileSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    type: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const assignmentSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    topicId: { type: Schema.Types.ObjectId, default: null },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    instructions: { type: String, trim: true, default: '', maxlength: 4000 },
    files: { type: [fileSchema], default: [] },
    dueAt: { type: Date, required: true },
    maxMarks: { type: Number, required: true },
    status: { type: String, enum: ASSIGNMENT_STATUSES, default: 'active' },
    createdDate: { type: String, required: true, trim: true }, // IST YYYY-MM-DD (for late-joiner optional rule)
    reminderSentAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

assignmentSchema.index({ batchId: 1, dueAt: 1 });
assignmentSchema.index({ status: 1, dueAt: 1 });

export const Assignment =
  mongoose.models.Assignment || mongoose.model('Assignment', assignmentSchema);
