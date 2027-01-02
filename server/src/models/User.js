import mongoose from 'mongoose';

const { Schema } = mongoose;

export const USER_ROLES = ['admin', 'teacher', 'student', 'parent', 'accountant'];
export const USER_STATUSES = ['active', 'inactive'];

export const fileSubSchema = new Schema(
  {
    url: { type: String, required: true, trim: true },
    publicId: { type: String, required: true, trim: true },
    type: { type: String, trim: true },
    name: { type: String, trim: true },
    size: { type: Number, min: 0 },
  },
  { _id: false }
);

const studentDocumentSchema = new Schema(
  {
    label: { type: String, required: true, trim: true },
    file: { type: fileSubSchema, required: true },
  },
  { _id: false }
);

const guardianConsentSchema = new Schema(
  {
    byId: { type: Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date },
  },
  { _id: false }
);

const remarkSchema = new Schema(
  {
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true },
    visibleToParent: { type: Boolean, default: false },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const availabilitySchema = new Schema(
  {
    day: { type: Number, min: 1, max: 7, required: true },
    startMin: { type: Number, min: 0, max: 1439, required: true },
    endMin: { type: Number, min: 1, max: 1440, required: true },
  },
  { _id: false }
);

const studentProfileSchema = new Schema(
  {
    admissionNo: { type: String, trim: true },
    dob: { type: String, trim: true },
    gender: { type: String, trim: true },
    address: { type: String, trim: true },
    parentIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    documents: [studentDocumentSchema],
    guardianConsent: { type: guardianConsentSchema, default: undefined },
    remarks: [remarkSchema],
    leftOn: { type: String, trim: true },
    leftReason: { type: String, trim: true },
  },
  { _id: false }
);

const teacherProfileSchema = new Schema(
  {
    qualification: { type: String, trim: true },
    experience: { type: String, trim: true },
    joinDate: { type: String, trim: true },
    subjectIds: [{ type: Schema.Types.ObjectId, ref: 'Subject' }],
    availability: [availabilitySchema],
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    // Identity
    role: {
      type: String,
      enum: USER_ROLES,
      required: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // Email is intentionally NOT unique (siblings may share a parent's email).
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    avatar: {
      type: fileSubSchema,
      default: null,
    },
    status: {
      type: String,
      enum: USER_STATUSES,
      default: 'active',
    },

    // Security
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    mustChangePassword: {
      type: Boolean,
      default: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Serialized write target inside transactions booking teacher time (never logs user out).
    scheduleLockSeq: {
      type: Number,
      default: 0,
      select: false,
    },
    // Serialized write target inside transactions changing student fees/enrollments (never logs user out).
    feeLockSeq: {
      type: Number,
      default: 0,
      select: false,
    },
    resetTokenHash: {
      type: String,
      select: false,
    },
    resetExpiry: {
      type: Date,
      select: false,
    },
    ptmLockSeq: {
      type: Number,
      default: 0,
      select: false,
    },

    notificationPrefs: {
      email: { type: Boolean, default: true },
      inApp: { type: Boolean, default: true },
      categories: {
        announcements: { type: Boolean, default: true },
        classes: { type: Boolean, default: true },
        attendance: { type: Boolean, default: true },
        study: { type: Boolean, default: true },
        tests: { type: Boolean, default: true },
        fees: { type: Boolean, default: true },
        doubts: { type: Boolean, default: true },
        chat: { type: Boolean, default: true },
      },
    },

    studentProfile: {
      type: studentProfileSchema,
      default: undefined,
    },
    teacherProfile: {
      type: teacherProfileSchema,
      default: undefined,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Indexes per Database Design v2.2
userSchema.index({ username: 1 }, { unique: true });
userSchema.index({ 'studentProfile.admissionNo': 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, status: 1 });
userSchema.index({ 'studentProfile.parentIds': 1 });
userSchema.index({ name: 1 });

export const User = mongoose.models.User || mongoose.model('User', userSchema);
