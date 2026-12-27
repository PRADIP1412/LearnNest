import mongoose from 'mongoose';

const { Schema } = mongoose;

export const TICKET_KINDS = ['inquiry', 'admission', 'complaint', 'feedback'];
export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'rejected'];

const ticketReplySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, required: true, trim: true },
    authorRole: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    at: { type: Date, required: true },
  },
  { _id: true }
);

const admissionStudentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    dob: { type: String, trim: true },
    gender: { type: String, trim: true },
    phone: { type: String, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true },
    address: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false }
);

const admissionParentSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true },
    relation: { type: String, trim: true, maxlength: 40 },
  },
  { _id: false }
);

const admissionDataSchema = new Schema(
  {
    student: { type: admissionStudentSchema, required: true },
    parent: { type: admissionParentSchema, required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    consentGiven: { type: Boolean, required: true },
    consentAt: { type: Date, required: true },
  },
  { _id: false }
);

const ticketSchema = new Schema(
  {
    refNo: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },
    kind: {
      type: String,
      enum: TICKET_KINDS,
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 20,
    },
    subject: {
      type: String,
      trim: true,
      maxlength: 160,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 3000,
    },
    // Optional general category (never exposed to teachers)
    aboutCategory: {
      type: String,
      trim: true,
      maxlength: 40,
    },
    admissionData: {
      type: admissionDataSchema,
      default: undefined,
    },
    createdUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    createdParentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    createdEnrollmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Enrollment',
      default: null,
    },
    status: {
      type: String,
      enum: TICKET_STATUSES,
      default: 'open',
    },
    decisionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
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
    replies: [ticketReplySchema],
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

ticketSchema.index({ kind: 1, status: 1, createdAt: -1 });
ticketSchema.index({ userId: 1, createdAt: -1 });
ticketSchema.index({ 'admissionData.courseId': 1, status: 1 });

export const Ticket = mongoose.models.Ticket || mongoose.model('Ticket', ticketSchema);
