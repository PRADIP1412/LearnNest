import mongoose from 'mongoose';

const { Schema } = mongoose;

const fileSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    type: { type: String, default: '' },
    name: { type: String, default: '' },
    size: { type: Number, default: 0 },
  },
  { _id: false }
);

const reportEntrySchema = new Schema(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, required: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const messageSchema = new Schema(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
    },
    senderId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    text: { type: String, trim: true, default: '', maxlength: 1000 },
    file: { type: fileSchema, default: null },
    deleted: { type: Boolean, default: false },
    // Preserved strictly for admin moderation review (never sent to non-admins! Correction #4).
    deletedTextBackup: { type: String, default: '', select: false },
    deletedFileBackup: { type: fileSchema, default: null, select: false },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null },
    // Reporter identity visible ONLY to admin (Correction #5).
    reports: { type: [reportEntrySchema], default: [], select: false },
    reportStatus: {
      type: String,
      enum: ['none', 'open', 'dismissed', 'actioned'],
      default: 'none',
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

messageSchema.index({ conversationId: 1, createdAt: 1 });
messageSchema.index({ reportStatus: 1, createdAt: -1 }, { partialFilterExpression: { reportStatus: 'open' } });

export const Message =
  mongoose.models.Message || mongoose.model('Message', messageSchema);
