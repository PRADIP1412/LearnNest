import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ANNOUNCEMENT_ROLES = ['admin', 'teacher', 'student', 'parent'];

const announcementSchema = new Schema(
  {
    authorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    // Empty means all batches (unless `roles` limits it). When both `roles` and `batchIds` are non-empty,
    // ONLY users matching BOTH (that role within those batches) receive/see the announcement.
    batchIds: [{ type: Schema.Types.ObjectId, ref: 'Batch' }],
    roles: [{ type: String, enum: ANNOUNCEMENT_ROLES }],
    pinned: {
      type: Boolean,
      default: false,
    },
    pinnedAt: {
      type: Date,
      default: null,
    },
    hidden: {
      type: Boolean,
      default: false,
    },
    hiddenAt: {
      type: Date,
      default: null,
    },
    hiddenBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

announcementSchema.index({ hidden: 1, pinned: -1, createdAt: -1 });
announcementSchema.index({ batchIds: 1, createdAt: -1 });
announcementSchema.index({ authorId: 1, createdAt: -1 });

export const Announcement =
  mongoose.models.Announcement || mongoose.model('Announcement', announcementSchema);
