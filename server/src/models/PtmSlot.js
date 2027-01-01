import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PTM_MODES = ['in_person', 'phone', 'online'];
export const PTM_STATUSES = ['available', 'booked', 'completed', 'cancelled'];

const bookingSchema = new Schema(
  {
    parentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    note: { type: String, trim: true, default: '', maxlength: 500 },
    bookedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const conflictWarningSchema = new Schema(
  {
    kind: { type: String, enum: ['class', 'substitute', 'leave', 'timetable'], required: true },
    refId: { type: Schema.Types.ObjectId, default: null },
    message: { type: String, trim: true, required: true, maxlength: 300 },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ptmSlotSchema = new Schema(
  {
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
    startMin: { type: Number, required: true, min: 0, max: 1439 },
    endMin: { type: Number, required: true, min: 1, max: 1440 },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    mode: { type: String, enum: PTM_MODES, required: true },
    locationOrLink: { type: String, trim: true, default: '', maxlength: 300 },
    status: { type: String, enum: PTM_STATUSES, default: 'available' },
    // Kept intact even if later cancelled (Meetings #4: never overwrite a past booking).
    booking: { type: bookingSchema, default: null },
    conflictWarning: { type: conflictWarningSchema, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelReason: { type: String, trim: true, default: '', maxlength: 300 },
    cancelledByLeaveId: { type: Schema.Types.ObjectId, ref: 'TeacherLeave', default: null },
    completedAt: { type: Date, default: null },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

ptmSlotSchema.index({ teacherId: 1, date: 1, startMin: 1 });
ptmSlotSchema.index({ 'booking.parentId': 1, date: 1, startMin: 1 }, { sparse: true });
ptmSlotSchema.index({ 'booking.studentId': 1, date: 1, startMin: 1 }, { sparse: true });
ptmSlotSchema.index({ status: 1, startAt: 1 });

export const PtmSlot = mongoose.models.PtmSlot || mongoose.model('PtmSlot', ptmSlotSchema);
