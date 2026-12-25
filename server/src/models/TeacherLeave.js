import mongoose from 'mongoose';

const { Schema } = mongoose;

export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];

const teacherLeaveSchema = new Schema(
  {
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    fromDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    toDate: {
      type: String,
      required: true,
      trim: true, // IST YYYY-MM-DD
    },
    // Visible to admin and this teacher ONLY.
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: LEAVE_STATUSES,
      default: 'pending',
    },
    decidedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    decidedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

teacherLeaveSchema.index({ teacherId: 1, fromDate: 1 });
teacherLeaveSchema.index({ status: 1, fromDate: 1, toDate: 1 });

export const TeacherLeave =
  mongoose.models.TeacherLeave ||
  mongoose.model('TeacherLeave', teacherLeaveSchema);
