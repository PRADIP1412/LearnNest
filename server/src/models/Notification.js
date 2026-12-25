import mongoose from 'mongoose';

const { Schema } = mongoose;

const NINETY_DAYS_SEC = 90 * 24 * 60 * 60;

const notificationSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      required: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    body: {
      type: String,
      trim: true,
    },
    link: {
      type: String,
      trim: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    emailedAt: {
      type: Date,
      default: null,
    },
    dedupeKey: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NINETY_DAYS_SEC });

export const Notification =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
