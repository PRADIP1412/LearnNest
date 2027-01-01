import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ID_CARD_STATUSES = ['active', 'revoked'];

/**
 * Student ID Card with opaque random 256-bit QR token (FE12).
 * - Zero personal data inside the token or QR URL.
 * - Verification always requires admin or teacher login and checks live user status,
 *   active enrollment, and academicYear match (ID card #6).
 */
const studentIdCardSchema = new Schema(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    token: { type: String, required: true, trim: true },
    status: { type: String, enum: ID_CARD_STATUSES, default: 'active' },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', default: null },
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', default: null },
    academicYear: { type: String, trim: true, default: '' },
    issuedAt: { type: Date, required: true, default: Date.now },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revokeReason: { type: String, trim: true, default: '', maxlength: 300 },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

studentIdCardSchema.index({ token: 1 }, { unique: true });
studentIdCardSchema.index(
  { studentId: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } }
);
studentIdCardSchema.index({ studentId: 1, issuedAt: -1 });

export const StudentIdCard =
  mongoose.models.StudentIdCard || mongoose.model('StudentIdCard', studentIdCardSchema);
