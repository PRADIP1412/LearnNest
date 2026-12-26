import mongoose from 'mongoose';

const { Schema } = mongoose;

export const LECTURE_STATUSES = ['scheduled', 'live', 'completed', 'cancelled'];
export const LECTURE_KINDS = ['class', 'video'];
export const LECTURE_MODES = ['offline', 'livekit', 'youtube', 'upload'];
export const COVERAGE_STATUSES = ['completed', 'partial'];
export const NO_NEW_TOPIC_KINDS = ['revision', 'test', 'doubt', 'other'];
export const CANCEL_REQUEST_STATUSES = ['pending', 'approved', 'rejected'];

const coverageTopicSchema = new Schema(
  {
    topicId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: COVERAGE_STATUSES, required: true },
  },
  { _id: false }
);

const cancelRequestSchema = new Schema(
  {
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedAt: { type: Date, default: Date.now },
    reason: { type: String, required: true, trim: true },
    status: { type: String, enum: CANCEL_REQUEST_STATUSES, default: 'pending' },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
  },
  { _id: false }
);

const pollSchema = new Schema(
  {
    question: { type: String, required: true, trim: true },
    options: [{ type: String, required: true, trim: true }],
    isOpen: { type: Boolean, default: true },
    votes: [
      {
        studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        option: { type: String, required: true },
      },
    ],
  },
  { _id: true }
);

const lectureSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'Batch', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject', required: true },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    substituteTeacherId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    slotId: { type: Schema.Types.ObjectId, default: undefined },
    // Set on extra lectures created when rescheduling a slot-based class.
    rescheduledFromId: { type: Schema.Types.ObjectId, ref: 'Lecture', default: null },
    isExtra: { type: Boolean, default: false },
    title: { type: String, trim: true, default: '' },
    sharedBatchIds: [{ type: Schema.Types.ObjectId, ref: 'Batch' }],

    date: { type: String, required: true, trim: true }, // IST YYYY-MM-DD
    startMin: { type: Number, min: 0, max: 1439, required: true },
    endMin: { type: Number, min: 1, max: 1440, required: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    status: { type: String, enum: LECTURE_STATUSES, default: 'scheduled' },

    // Cancellation metadata
    cancelledByEventId: { type: Schema.Types.ObjectId, ref: 'Event', default: null },
    cancelledByLeaveId: { type: Schema.Types.ObjectId, ref: 'TeacherLeave', default: null },
    coverVersion: { type: Number, default: 0, min: 0 },
    cancelReason: { type: String, trim: true, default: '' },
    cancelRequest: { type: cancelRequestSchema, default: null },

    // Coverage logging (replaces legacy single topicId)
    coverageLogged: { type: Boolean, default: false },
    topics: { type: [coverageTopicSchema], default: [] },
    noNewTopic: { type: Boolean, default: false },
    noNewTopicKind: { type: String, enum: [...NO_NEW_TOPIC_KINDS, null], default: null },
    // Staff-only note — never serialized to students or parents.
    coverageNote: { type: String, trim: true, default: '' },
    loggedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    loggedAt: { type: Date, default: null },

    // Attendance state (Section 4.1)
    attendanceMarked: { type: Boolean, default: false },
    attendanceRevision: { type: Number, default: 0, min: 0 },
    attendanceMarkedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    attendanceMarkedAt: { type: Date, default: null },

    // Delivery fields (used in Section 4)
    kind: { type: String, enum: LECTURE_KINDS, default: 'class' },
    mode: { type: String, enum: LECTURE_MODES, default: 'offline' },
    roomName: { type: String, trim: true, default: '' },
    youtubeId: { type: String, trim: true, default: '' },
    durationSec: { type: Number, min: 0, default: 0 },
    polls: { type: [pollSchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

lectureSchema.index(
  { slotId: 1, date: 1 },
  { unique: true, partialFilterExpression: { slotId: { $type: 'objectId' } } }
);
lectureSchema.index({ batchId: 1, date: 1 });
lectureSchema.index({ teacherId: 1, date: 1 });
lectureSchema.index({ substituteTeacherId: 1, date: 1 });
lectureSchema.index({ 'topics.topicId': 1 });
lectureSchema.index({ cancelledByEventId: 1 }, { sparse: true });
lectureSchema.index({ cancelledByLeaveId: 1 }, { sparse: true });

export const Lecture =
  mongoose.models.Lecture || mongoose.model('Lecture', lectureSchema);
