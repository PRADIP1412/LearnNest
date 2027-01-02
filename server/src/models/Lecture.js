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

const raisedHandSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    raisedAt: { type: Date, default: Date.now },
    micGranted: { type: Boolean, default: false },
  },
  { _id: false }
);

const livePresenceSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['teacher', 'student', 'admin'], required: true },
    // Interval [joinedAt, leftAt]; only populated/extended when LiveKit confirms participant presence.
    joinedAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    leftAt: { type: Date, default: null },
  },
  { _id: false }
);

const recordingPartSchema = new Schema(
  {
    title: { type: String, trim: true, default: '' },
    youtubeId: { type: String, required: true, trim: true },
    order: { type: Number, required: true, min: 0 },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const videoMarkerSchema = new Schema(
  {
    // Keyed by youtubeId (never partIndex) so reordering parts keeps markers intact
    // and replaced videos hide their old markers automatically.
    youtubeId: { type: String, required: true, trim: true },
    timeSec: { type: Number, required: true, min: 0, max: 43200 },
    label: { type: String, required: true, trim: true, maxlength: 120 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, default: Date.now },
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
    // Preserves first-logged timestamps when topics are edited later (FE4).
    coverageEditedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    coverageEditedAt: { type: Date, default: null },

    // Attendance state (Section 4.1)
    attendanceMarked: { type: Boolean, default: false },
    attendanceRevision: { type: Number, default: 0, min: 0 },
    attendanceMarkedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    attendanceMarkedAt: { type: Date, default: null },
    // Preserves first-marked timestamps when attendance is edited later (FE4).
    attendanceEditedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    attendanceEditedAt: { type: Date, default: null },

    // Delivery fields (Section 4.2)
    kind: { type: String, enum: LECTURE_KINDS, default: 'class' },
    mode: { type: String, enum: LECTURE_MODES, default: 'offline' },
    roomName: { type: String, trim: true, default: '' },
    roomEpoch: { type: Number, default: 0, min: 0 },
    youtubeId: { type: String, trim: true, default: '' }, // Live backup link ONLY (separate from recordingParts)
    durationSec: { type: Number, min: 0, default: 0 },
    liveStartedAt: { type: Date, default: null },
    liveEndedAt: { type: Date, default: null },
    liveLastTeacherSeenAt: { type: Date, default: null },
    liveEndedReason: { type: String, trim: true, default: '' },
    liveSuggestionsIncomplete: { type: Boolean, default: false },
    chatDisabled: { type: Boolean, default: false },
    isRecording: { type: Boolean, default: false },
    recordingOwnerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    recordingLockId: { type: String, trim: true, default: '' },
    recordingLockAt: { type: Date, default: null },
    blockedUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    raisedHands: { type: [raisedHandSchema], default: [] },
    // Server-confirmed presence intervals ONLY (never trust client heartbeats alone).
    livePresence: { type: [livePresenceSchema], default: [], select: false },
    // Ordered YouTube recording links (completely separate from live youtubeId backup).
    recordingParts: { type: [recordingPartSchema], default: [] },
    // Teacher/admin timestamp markers keyed by youtubeId (max 30 per youtubeId, unique timeSec).
    videoMarkers: { type: [videoMarkerSchema], default: [] },
    recordingNotifiedAt: { type: Date, default: null },
    recordingReminderSentAt: { type: Date, default: null },
    // Uploaded standalone video metadata (kind: 'video') — never affects timetable/attendance/syllabus/forecast.
    topicIds: [{ type: Schema.Types.ObjectId }],
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    hidden: { type: Boolean, default: false },
    hiddenAt: { type: Date, default: null },
    hiddenBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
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
lectureSchema.index({ status: 1, liveEndedAt: 1 });

export const Lecture =
  mongoose.models.Lecture || mongoose.model('Lecture', lectureSchema);
