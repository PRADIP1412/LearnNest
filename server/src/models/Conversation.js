import mongoose from 'mongoose';

const { Schema } = mongoose;

export const CONVERSATION_KINDS = ['batch', 'direct', 'lecture'];

const readReceiptSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
    seq: { type: Number, default: 0 },
  },
  { _id: false }
);

const conversationSchema = new Schema(
  {
    kind: { type: String, enum: CONVERSATION_KINDS, required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', default: undefined },
    lectureId: { type: Schema.Types.ObjectId, ref: 'Lecture', default: undefined },
    memberIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    studentId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    directKey: { type: String, trim: true, default: undefined },
    teachersOnly: { type: Boolean, default: false },
    mutedStudentIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    lastMessageAt: { type: Date, default: null },
    reads: { type: [readReceiptSchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

conversationSchema.index({ directKey: 1 }, { unique: true, sparse: true });
conversationSchema.index(
  { batchId: 1 },
  { unique: true, partialFilterExpression: { kind: 'batch', batchId: { $type: 'objectId' } } }
);
conversationSchema.index(
  { lectureId: 1 },
  { unique: true, partialFilterExpression: { kind: 'lecture', lectureId: { $type: 'objectId' } } }
);
conversationSchema.index({ memberIds: 1 });

export const Conversation =
  mongoose.models.Conversation || mongoose.model('Conversation', conversationSchema);
