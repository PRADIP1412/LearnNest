import mongoose from 'mongoose';

const { Schema } = mongoose;

const partProgressSchema = new Schema(
  {
    partId: { type: String, default: '' },
    youtubeId: { type: String, required: true, trim: true },
    positionSec: { type: Number, default: 0, min: 0 },
    // Duration can NEVER shrink across saves (prevents inflating completion percentage).
    durationSec: { type: Number, default: 0, min: 0 },
    // Merged non-overlapping [startSec, endSec] ranges actually played (anti-skip).
    watchedRanges: { type: [[Number]], default: [] },
    watchedSec: { type: Number, default: 0, min: 0 },
    completed: { type: Boolean, default: false },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const watchProgressSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lectureId: { type: Schema.Types.ObjectId, ref: 'Lecture', required: true },
    // Top-level summary fields kept for Database Design v2.2 compatibility
    positionSec: { type: Number, default: 0, min: 0 },
    completed: { type: Boolean, default: false },
    // Per-part progress keyed by youtubeId (safe across reordering; reset on replaced link)
    parts: { type: [partProgressSchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

watchProgressSchema.index({ studentId: 1, lectureId: 1 }, { unique: true });
watchProgressSchema.index({ lectureId: 1 });

export const WatchProgress =
  mongoose.models.WatchProgress || mongoose.model('WatchProgress', watchProgressSchema);
