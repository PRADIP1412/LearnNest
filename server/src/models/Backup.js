import mongoose from 'mongoose';

const { Schema } = mongoose;

export const BACKUP_STATUSES = ['running', 'success', 'failed', 'pruned'];
export const BACKUP_TRIGGERS = ['scheduled', 'catchup', 'manual'];

const backupChunkSchema = new Schema(
  {
    partIndex: { type: Number, required: true, min: 1 },
    publicId: { type: String, required: true, trim: true },
    bytes: { type: Number, required: true, min: 1 },
    sha256: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const backupSchema = new Schema(
  {
    backupId: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    dbName: {
      type: String,
      required: true,
      trim: true,
    },
    trigger: {
      type: String,
      enum: BACKUP_TRIGGERS,
      required: true,
    },
    status: {
      type: String,
      enum: BACKUP_STATUSES,
      default: 'running',
    },
    dayIST: {
      type: String,
      required: true,
      trim: true,
    },
    startedAt: {
      type: Date,
      required: true,
    },
    finishedAt: {
      type: Date,
      default: null,
    },
    durationMs: {
      type: Number,
      default: 0,
      min: 0,
    },
    snapshotMode: {
      type: String,
      enum: ['snapshot', 'sequential_fallback'],
      default: 'sequential_fallback',
    },
    snapshotNote: {
      type: String,
      trim: true,
      default: '',
    },
    collectionCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    documentCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    rawBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    compressedBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    encryptedBytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    chunks: {
      type: [backupChunkSchema],
      default: [],
    },
    manifestPublicId: {
      type: String,
      trim: true,
      default: '',
    },
    manifestSha256: {
      type: String,
      trim: true,
      default: '',
    },
    keyFingerprint: {
      type: String,
      trim: true,
      default: '',
    },
    error: {
      type: String,
      trim: true,
      default: '',
    },
    prunedAt: {
      type: Date,
      default: null,
    },
    triggeredBy: {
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

backupSchema.index({ status: 1, startedAt: -1 });
backupSchema.index({ dayIST: 1, startedAt: -1 });

export const Backup =
  mongoose.models.Backup || mongoose.model('Backup', backupSchema);
