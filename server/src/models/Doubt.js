import mongoose from 'mongoose';

const { Schema } = mongoose;

export const DOUBT_STATUSES = ['pending', 'assigned', 'answered', 'resolved'];
export const DOUBT_SOURCE_KINDS = ['missed_topic', 'recording', 'test_question'];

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

const replySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, trim: true, default: '', maxlength: 2000 },
    file: { type: fileSchema, default: null },
    helpful: { type: Boolean, default: false },
    at: { type: Date, default: Date.now },
  },
  { _id: true }
);

const sourceRefSchema = new Schema(
  {
    kind: { type: String, enum: DOUBT_SOURCE_KINDS, required: true },
    refId: { type: Schema.Types.ObjectId, required: true },
    label: { type: String, trim: true, default: '', maxlength: 200 },
  },
  { _id: false }
);

const doubtSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    topicId: { type: Schema.Types.ObjectId, default: null },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    text: { type: String, trim: true, default: '', maxlength: 4000 },
    images: { type: [fileSchema], default: [] }, // max 3 private JPG/PNG <= 5 MB
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: DOUBT_STATUSES, default: 'pending' },
    sourceRef: { type: sourceRefSchema, default: null },
    assignedAt: { type: Date, default: null },
    lastAnsweredAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    autoResolved: { type: Boolean, default: false },
    replies: { type: [replySchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

doubtSchema.index({ batchId: 1, status: 1 });
doubtSchema.index({ assignedTo: 1, status: 1, assignedAt: 1 });
doubtSchema.index({ studentId: 1, createdAt: -1 });
doubtSchema.index({ status: 1, lastAnsweredAt: 1 });

export const Doubt = mongoose.models.Doubt || mongoose.model('Doubt', doubtSchema);
