import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ATTENDANCE_STATUSES = ['present', 'absent'];
export const ATTENDANCE_SOURCES = ['manual', 'live'];

const attendanceSchema = new Schema(
  {
    lectureId: {
      type: Schema.Types.ObjectId,
      ref: 'Lecture',
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    batchId: {
      type: Schema.Types.ObjectId,
      ref: 'Batch',
      required: true,
    },
    subjectId: {
      type: Schema.Types.ObjectId,
      ref: 'Subject',
      required: true,
    },
    date: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    status: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      required: true,
    },
    source: {
      type: String,
      enum: ATTENDANCE_SOURCES,
      default: 'manual',
    },
    confirmed: {
      type: Boolean,
      default: true,
    },
    joinedSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    markedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    editedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    editedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

attendanceSchema.index({ lectureId: 1, studentId: 1 }, { unique: true });
attendanceSchema.index({ studentId: 1, date: -1 });
attendanceSchema.index({ batchId: 1, date: -1 });

export const Attendance =
  mongoose.models.Attendance || mongoose.model('Attendance', attendanceSchema);
