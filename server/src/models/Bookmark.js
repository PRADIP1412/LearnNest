import mongoose from 'mongoose';

const { Schema } = mongoose;

export const BOOKMARK_KINDS = ['question', 'video'];

const bookmarkSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: BOOKMARK_KINDS, required: true },
    refId: { type: Schema.Types.ObjectId, required: true },
    // Stored by youtubeId (NOT partIndex) so reordering parts never breaks bookmarks.
    youtubeId: { type: String, trim: true, default: '' },
    positionSec: { type: Number, default: 0, min: 0 },
    note: { type: String, trim: true, default: '', maxlength: 500 },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

bookmarkSchema.index(
  { userId: 1, kind: 1, refId: 1, youtubeId: 1, positionSec: 1 },
  { unique: true }
);
bookmarkSchema.index({ userId: 1, kind: 1, refId: 1 });

export const Bookmark =
  mongoose.models.Bookmark || mongoose.model('Bookmark', bookmarkSchema);
