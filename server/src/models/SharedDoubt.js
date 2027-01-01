import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Separate cleaned copy of an answered/resolved doubt shared for similar-doubt lookup (FE7).
 * STRICT PRIVACY: never stores studentId, studentName, batchId, images, or reply files.
 */
const sharedDoubtSchema = new Schema(
  {
    sourceDoubtId: {
      type: Schema.Types.ObjectId,
      ref: 'Doubt',
      required: true,
    },
    subjectId: {
      type: Schema.Types.ObjectId,
      ref: 'Subject',
      required: true,
    },
    topicId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    questionText: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    answerText: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    tokens: {
      type: [String],
      default: [],
    },
    // Set when source doubt came from a test_question so open-test guard follows copy chain dynamically.
    sourceQuestionId: {
      type: Schema.Types.ObjectId,
      ref: 'Question',
      default: null,
    },
    sharedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    sharedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

sharedDoubtSchema.index({ sourceDoubtId: 1 }, { unique: true });
sharedDoubtSchema.index({ subjectId: 1, topicId: 1, sharedAt: -1 });
sharedDoubtSchema.index({ sourceQuestionId: 1 }, { sparse: true });

export const SharedDoubt =
  mongoose.models.SharedDoubt || mongoose.model('SharedDoubt', sharedDoubtSchema);
