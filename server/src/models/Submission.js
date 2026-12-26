import mongoose from 'mongoose';

const { Schema } = mongoose;

const fileSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    type: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const submissionSchema = new Schema(
  {
    assignmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Assignment',
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    files: { type: [fileSchema], default: [] },
    submittedAt: { type: Date, required: true },
    isLate: { type: Boolean, default: false },
    marks: { type: Number, default: null },
    feedback: { type: String, trim: true, default: '', maxlength: 2000 },
    gradedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    gradedAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },
    returnedNote: { type: String, trim: true, default: '', maxlength: 1000 },
    // Incremented on replace, grade, and return so concurrent grading/stale grades return 409!
    revision: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

submissionSchema.index({ assignmentId: 1, studentId: 1 }, { unique: true });
submissionSchema.index({ studentId: 1 });

export const Submission =
  mongoose.models.Submission || mongoose.model('Submission', submissionSchema);
