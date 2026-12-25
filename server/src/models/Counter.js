import mongoose from 'mongoose';

const { Schema } = mongoose;

const counterSchema = new Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true,
    },
    value: {
      type: Number,
      required: true,
      default: 0,
    },
    // Optional TTL date (omitted for permanent sequences like student IDs).
    expiresAt: {
      type: Date,
      default: undefined,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

counterSchema.index({ key: 1 }, { unique: true });
counterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Counter = mongoose.models.Counter || mongoose.model('Counter', counterSchema);
